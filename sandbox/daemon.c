#define _POSIX_C_SOURCE 200809L
#define _GNU_SOURCE
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/capability.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <poll.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/mount.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define SOCKET_PATH "/tmp/sandbox.sock"
#define WORKSPACES_PATH "/tmp/workspaces"
#define NEWROOT_MOUNT_PATH "/tmp/.sandbox_root"
#define BACKLOG 512
#define MAX_CMD_LEN 4096
#define MAX_ARGS 64
#define MAX_STDIN_BYTES (16 * 1024 * 1024)
#define MAX_STDOUT_BYTES (1024 * 1024)

#ifndef SYS_landlock_create_ruleset
#define SYS_landlock_create_ruleset 444
#endif
#ifndef SYS_landlock_add_rule
#define SYS_landlock_add_rule 445
#endif
#ifndef SYS_landlock_restrict_self
#define SYS_landlock_restrict_self 446
#endif
#ifndef SYS_close_range
#define SYS_close_range 436
#endif

static volatile sig_atomic_t g_running = 1;

static void sigchld_handler(int sig) {
    (void)sig;
    int saved_errno = errno;
    while (waitpid(-1, NULL, WNOHANG) > 0) {
    }
    errno = saved_errno;
}

static void sigterm_handler(int sig) {
    (void)sig;
    g_running = 0;
}

static uint64_t monotonic_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000ULL);
}

static int write_all(int fd, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = write(fd, p + sent, len - sent);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        sent += (size_t)n;
    }
    return 0;
}

static void send_framed_response(
    int client_fd,
    const char *status,
    int exit_code,
    int term_sig,
    const char *payload,
    size_t payload_len
) {
    char header[256];
    int hlen = snprintf(
        header,
        sizeof(header),
        "SANDBOX_V2|%s|%d|%d|%zu\n",
        status,
        exit_code,
        term_sig,
        payload_len
    );
    if (hlen > 0) {
        (void)write_all(client_fd, header, (size_t)hlen);
    }
    if (payload && payload_len > 0) {
        (void)write_all(client_fd, payload, payload_len);
    }
}

static ssize_t read_command_line(int fd, char *buf, size_t max_len) {
    size_t idx = 0;
    while (idx < max_len - 1) {
        char ch;
        ssize_t n = read(fd, &ch, 1);
        if (n == 1) {
            if (ch == '\n') break;
            buf[idx++] = ch;
        } else if (n == 0) {
            break;
        } else {
            if (errno == EINTR) continue;
            return -1;
        }
    }
    buf[idx] = '\0';
    return (ssize_t)idx;
}

static int is_valid_run_id(const char *s) {
    if (!s || !s[0]) return 0;
    size_t len = strlen(s);
    if (len == 0 || len > 64) return 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)s[i];
        if (!(isalnum(c) || c == '-' || c == '_')) return 0;
    }
    return 1;
}

static int is_allowed_binary(int is_compile, const char *bin) {
    if (!bin) return 0;
    if (is_compile) {
        return strcmp(bin, "/usr/bin/gcc") == 0 ||
               strcmp(bin, "/usr/bin/g++") == 0 ||
               strcmp(bin, "/usr/bin/javac") == 0;
    }
    return strcmp(bin, "./a.out") == 0 ||
           strcmp(bin, "/usr/bin/python3") == 0 ||
           strcmp(bin, "/usr/bin/java") == 0;
}

static int write_proc_file(const char *path, const char *content) {
    int fd = open(path, O_WRONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    size_t len = strlen(content);
    ssize_t n = write(fd, content, len);
    close(fd);
    return (n == (ssize_t)len) ? 0 : -1;
}

// Enter unprivileged user + PID + network + IPC + UTS + mount namespaces.
// Returns 1 if isolated namespaces are active, 0 if unavailable on this host kernel.
static int enter_unprivileged_namespaces(uid_t orig_uid, gid_t orig_gid) {
    int flags = CLONE_NEWUSER | CLONE_NEWPID | CLONE_NEWNET |
                CLONE_NEWIPC | CLONE_NEWUTS | CLONE_NEWNS;
    if (unshare(flags) == -1) {
        return 0;
    }

    char map_buf[64];
    (void)write_proc_file("/proc/self/setgroups", "deny");

    snprintf(map_buf, sizeof(map_buf), "%u %u 1\n", (unsigned)orig_uid, (unsigned)orig_uid);
    if (write_proc_file("/proc/self/uid_map", map_buf) == -1) {
        return 0;
    }

    snprintf(map_buf, sizeof(map_buf), "%u %u 1\n", (unsigned)orig_gid, (unsigned)orig_gid);
    if (write_proc_file("/proc/self/gid_map", map_buf) == -1) {
        return 0;
    }

    return 1;
}

// Mirror a host runtime path into newroot: copy symlinks verbatim, bind-mount dirs/files.
static int mirror_ro_entry(const char *src, const char *dst) {
    struct stat st;
    if (lstat(src, &st) == -1) {
        return 0; // Optional host path doesn't exist on this distro
    }

    if (S_ISLNK(st.st_mode)) {
        char link_target[PATH_MAX];
        ssize_t r = readlink(src, link_target, sizeof(link_target) - 1);
        if (r < 0) return -1;
        link_target[r] = '\0';
        (void)unlink(dst);
        return symlink(link_target, dst);
    }

    if (S_ISDIR(st.st_mode)) {
        (void)mkdir(dst, 0755);
        if (mount(src, dst, NULL, MS_BIND | MS_REC, NULL) == -1) {
            return -1;
        }
        return 0;
    }

    // Regular file or character device (/dev/null, /etc/ld.so.cache, etc.)
    int fd = open(dst, O_CREAT | O_WRONLY | O_CLOEXEC, 0644);
    if (fd >= 0) close(fd);
    if (mount(src, dst, NULL, MS_BIND, NULL) == -1) {
        return -1;
    }
    return 0;
}

// Construct a minimal isolated rootfs via tmpfs + bind-mounts + fresh procfs + pivot_root.
// Host secrets (/var/www, /home, /etc/passwd, sibling /tmp/workspaces/*) do not exist inside.
static int setup_pivot_rootfs(const char *host_workspace_dir) {
    if (mount(NULL, "/", NULL, MS_REC | MS_PRIVATE, NULL) == -1) {
        return -1;
    }

    if (mount(
            "tmpfs",
            NEWROOT_MOUNT_PATH,
            "tmpfs",
            MS_NOSUID | MS_NODEV,
            "size=48m,mode=0755"
        ) == -1) {
        return -1;
    }

    const char *runtime_roots[] = {"/usr", "/bin", "/lib", "/lib64"};
    for (size_t i = 0; i < sizeof(runtime_roots) / sizeof(runtime_roots[0]); i++) {
        char dst[PATH_MAX];
        snprintf(dst, sizeof(dst), "%s%s", NEWROOT_MOUNT_PATH, runtime_roots[i]);
        if (mirror_ro_entry(runtime_roots[i], dst) == -1) {
            return -1;
        }
    }

    // Minimal /etc (dynamic linker cache, timezone, Debian alternatives & OpenJDK configs only)
    char etc_dir[PATH_MAX];
    snprintf(etc_dir, sizeof(etc_dir), "%s/etc", NEWROOT_MOUNT_PATH);
    (void)mkdir(etc_dir, 0755);

    const char *etc_entries[] = {
        "/etc/ld.so.cache",
        "/etc/ld.so.conf",
        "/etc/ld.so.conf.d",
        "/etc/localtime",
        "/etc/alternatives",
    };
    for (size_t i = 0; i < sizeof(etc_entries) / sizeof(etc_entries[0]); i++) {
        char dst[PATH_MAX];
        snprintf(dst, sizeof(dst), "%s%s", NEWROOT_MOUNT_PATH, etc_entries[i]);
        (void)mirror_ro_entry(etc_entries[i], dst);
    }

    DIR *host_etc = opendir("/etc");
    if (host_etc) {
        struct dirent *de;
        while ((de = readdir(host_etc)) != NULL) {
            if (strncmp(de->d_name, "java-", 5) == 0 || strcmp(de->d_name, "openjdk") == 0) {
                char src[PATH_MAX];
                char dst[PATH_MAX];
                snprintf(src, sizeof(src), "/etc/%s", de->d_name);
                snprintf(dst, sizeof(dst), "%s/etc/%s", NEWROOT_MOUNT_PATH, de->d_name);
                (void)mirror_ro_entry(src, dst);
            }
        }
        closedir(host_etc);
    }

    // Minimal /dev
    char dev_dir[PATH_MAX];
    snprintf(dev_dir, sizeof(dev_dir), "%s/dev", NEWROOT_MOUNT_PATH);
    (void)mkdir(dev_dir, 0755);

    const char *dev_nodes[] = {"/dev/null", "/dev/zero", "/dev/random", "/dev/urandom"};
    for (size_t i = 0; i < sizeof(dev_nodes) / sizeof(dev_nodes[0]); i++) {
        char dst[PATH_MAX];
        snprintf(dst, sizeof(dst), "%s%s", NEWROOT_MOUNT_PATH, dev_nodes[i]);
        if (mirror_ro_entry(dev_nodes[i], dst) == -1) {
            return -1;
        }
    }
    char link_path[PATH_MAX];
    snprintf(link_path, sizeof(link_path), "%s/dev/fd", NEWROOT_MOUNT_PATH);
    (void)symlink("/proc/self/fd", link_path);
    snprintf(link_path, sizeof(link_path), "%s/dev/stdin", NEWROOT_MOUNT_PATH);
    (void)symlink("/proc/self/fd/0", link_path);
    snprintf(link_path, sizeof(link_path), "%s/dev/stdout", NEWROOT_MOUNT_PATH);
    (void)symlink("/proc/self/fd/1", link_path);
    snprintf(link_path, sizeof(link_path), "%s/dev/stderr", NEWROOT_MOUNT_PATH);
    (void)symlink("/proc/self/fd/2", link_path);

    // Fresh isolated /proc showing ONLY processes in this child PID namespace
    char proc_dir[PATH_MAX];
    snprintf(proc_dir, sizeof(proc_dir), "%s/proc", NEWROOT_MOUNT_PATH);
    (void)mkdir(proc_dir, 0555);
    if (mount("proc", proc_dir, "proc", MS_NOSUID | MS_NOEXEC | MS_NODEV, NULL) == -1) {
        return -1;
    }

    // Isolated scratch /tmp (on the 48 MB tmpfs, non-executable)
    char tmp_dir[PATH_MAX];
    snprintf(tmp_dir, sizeof(tmp_dir), "%s/tmp", NEWROOT_MOUNT_PATH);
    (void)mkdir(tmp_dir, 01777);

    // Bind-mount ONLY this single job's workspace at /workspace
    char ws_dir[PATH_MAX];
    snprintf(ws_dir, sizeof(ws_dir), "%s/workspace", NEWROOT_MOUNT_PATH);
    (void)mkdir(ws_dir, 0700);
    if (mount(host_workspace_dir, ws_dir, NULL, MS_BIND | MS_NOSUID | MS_NODEV, NULL) == -1) {
        return -1;
    }

    char old_root[PATH_MAX];
    snprintf(old_root, sizeof(old_root), "%s/.oldroot", NEWROOT_MOUNT_PATH);
    (void)mkdir(old_root, 0700);

    if (syscall(SYS_pivot_root, NEWROOT_MOUNT_PATH, old_root) == -1) {
        return -1;
    }

    if (chdir("/workspace") == -1) {
        return -1;
    }

    if (umount2("/.oldroot", MNT_DETACH) == -1) {
        return -1;
    }
    (void)rmdir("/.oldroot");

    (void)sethostname("sandbox", 7);
    return 0;
}

static void drop_all_capabilities(void) {
    struct __user_cap_header_struct hdr = {
        .version = _LINUX_CAPABILITY_VERSION_3,
        .pid = 0,
    };
    struct __user_cap_data_struct data[2];
    memset(data, 0, sizeof(data));
    (void)syscall(SYS_capset, &hdr, data);
}

static int add_landlock_path(int ruleset_fd, const char *path, uint64_t access) {
    int fd = open(path, O_PATH | O_CLOEXEC);
    if (fd < 0) {
        return 0;
    }
    struct landlock_path_beneath_attr path_beneath = {
        .allowed_access = access,
        .parent_fd = fd,
    };
    int ret = syscall(SYS_landlock_add_rule, ruleset_fd, LANDLOCK_RULE_PATH_BENEATH, &path_beneath, 0);
    close(fd);
    return ret;
}

// Per-job Landlock LSM policy: scopes RW strictly to the single job's workspace
// (and never the shared /tmp/workspaces parent or sibling jobs).
static int setup_landlock(const char *active_workspace_path, int pivoted, int is_compile) {
    struct landlock_ruleset_attr ruleset_attr = {
        .handled_access_fs =
            LANDLOCK_ACCESS_FS_EXECUTE |
            LANDLOCK_ACCESS_FS_WRITE_FILE |
            LANDLOCK_ACCESS_FS_READ_FILE |
            LANDLOCK_ACCESS_FS_READ_DIR |
            LANDLOCK_ACCESS_FS_REMOVE_DIR |
            LANDLOCK_ACCESS_FS_REMOVE_FILE |
            LANDLOCK_ACCESS_FS_MAKE_CHAR |
            LANDLOCK_ACCESS_FS_MAKE_DIR |
            LANDLOCK_ACCESS_FS_MAKE_REG |
            LANDLOCK_ACCESS_FS_MAKE_SOCK |
            LANDLOCK_ACCESS_FS_MAKE_FIFO |
            LANDLOCK_ACCESS_FS_MAKE_BLOCK |
            LANDLOCK_ACCESS_FS_MAKE_SYM |
            LANDLOCK_ACCESS_FS_REFER |
            LANDLOCK_ACCESS_FS_TRUNCATE,
    };

    int ruleset_fd = syscall(SYS_landlock_create_ruleset, &ruleset_attr, sizeof(ruleset_attr), 0);
    if (ruleset_fd < 0) {
        return -1;
    }

    uint64_t ro_exec =
        LANDLOCK_ACCESS_FS_EXECUTE |
        LANDLOCK_ACCESS_FS_READ_FILE |
        LANDLOCK_ACCESS_FS_READ_DIR;
    uint64_t ro_data =
        LANDLOCK_ACCESS_FS_READ_FILE |
        LANDLOCK_ACCESS_FS_READ_DIR;
    uint64_t rw_noexec =
        ro_data |
        LANDLOCK_ACCESS_FS_WRITE_FILE |
        LANDLOCK_ACCESS_FS_REMOVE_DIR |
        LANDLOCK_ACCESS_FS_REMOVE_FILE |
        LANDLOCK_ACCESS_FS_MAKE_DIR |
        LANDLOCK_ACCESS_FS_MAKE_REG |
        LANDLOCK_ACCESS_FS_MAKE_SYM |
        LANDLOCK_ACCESS_FS_REFER |
        LANDLOCK_ACCESS_FS_TRUNCATE;
    uint64_t rw_workspace = rw_noexec | LANDLOCK_ACCESS_FS_EXECUTE;

    add_landlock_path(ruleset_fd, "/usr", ro_exec);
    add_landlock_path(ruleset_fd, "/lib", ro_exec);
    add_landlock_path(ruleset_fd, "/lib64", ro_exec);
    add_landlock_path(ruleset_fd, "/bin", ro_exec);

    if (pivoted) {
        // Inside pivot_root, /etc, /dev, and /proc already contain ONLY minimal isolated entries
        add_landlock_path(ruleset_fd, "/etc", ro_data);
        add_landlock_path(ruleset_fd, "/dev", ro_data | LANDLOCK_ACCESS_FS_WRITE_FILE);
        add_landlock_path(ruleset_fd, "/proc", ro_data);
        add_landlock_path(ruleset_fd, "/tmp", rw_noexec);
    } else {
        // Fallback mode (if host blocks user namespaces): never expose /etc/passwd or /proc/<other_pid>!
        add_landlock_path(ruleset_fd, "/etc/ld.so.cache", LANDLOCK_ACCESS_FS_READ_FILE);
        add_landlock_path(ruleset_fd, "/etc/ld.so.conf", LANDLOCK_ACCESS_FS_READ_FILE);
        add_landlock_path(ruleset_fd, "/etc/ld.so.conf.d", ro_data);
        add_landlock_path(ruleset_fd, "/etc/localtime", LANDLOCK_ACCESS_FS_READ_FILE);
        add_landlock_path(ruleset_fd, "/etc/alternatives", ro_data);
        add_landlock_path(ruleset_fd, "/dev/null", LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_WRITE_FILE);
        add_landlock_path(ruleset_fd, "/dev/zero", LANDLOCK_ACCESS_FS_READ_FILE);
        add_landlock_path(ruleset_fd, "/dev/random", LANDLOCK_ACCESS_FS_READ_FILE);
        add_landlock_path(ruleset_fd, "/dev/urandom", LANDLOCK_ACCESS_FS_READ_FILE);

        if (is_compile) {
            // Compiler drivers spawn cc1/as/ld children that read /proc/self
            add_landlock_path(ruleset_fd, "/proc/self", ro_data);
            add_landlock_path(ruleset_fd, "/proc/meminfo", LANDLOCK_ACCESS_FS_READ_FILE);
            add_landlock_path(ruleset_fd, "/proc/cpuinfo", LANDLOCK_ACCESS_FS_READ_FILE);
            add_landlock_path(ruleset_fd, "/proc/stat", LANDLOCK_ACCESS_FS_READ_FILE);
        } else {
            // Opening /proc/self without O_NOFOLLOW resolves strictly to /proc/<worker_pid>,
            // denying access to /proc/<nextjs_pid> or directory listing of /proc!
            add_landlock_path(ruleset_fd, "/proc/self", ro_data);
            add_landlock_path(ruleset_fd, "/proc/meminfo", LANDLOCK_ACCESS_FS_READ_FILE);
            add_landlock_path(ruleset_fd, "/proc/cpuinfo", LANDLOCK_ACCESS_FS_READ_FILE);
            add_landlock_path(ruleset_fd, "/proc/stat", LANDLOCK_ACCESS_FS_READ_FILE);
            add_landlock_path(ruleset_fd, "/proc/sys/vm", ro_data);
        }
    }

    if (add_landlock_path(ruleset_fd, active_workspace_path, rw_workspace) < 0) {
        close(ruleset_fd);
        return -1;
    }

    return ruleset_fd;
}

// Install seccomp-bpf filter blocking network syscalls, cross-process inspection/signaling,
// kernel surface syscalls (io_uring, bpf, ptrace, mount, kexec), and fork bombs in RUN mode.
static int setup_seccomp(int is_compile, int ns_active) {
#if defined(__x86_64__)
#define EXPECTED_AUDIT_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define EXPECTED_AUDIT_ARCH AUDIT_ARCH_AARCH64
#else
    (void)is_compile;
    (void)ns_active;
    return 0;
#endif

#ifdef EXPECTED_AUDIT_ARCH
    struct sock_filter filter[256];
    size_t n = 0;

#define EMIT(...) \
    do { \
        struct sock_filter _sf = __VA_ARGS__; \
        filter[n++] = _sf; \
    } while (0)
#define DENY_SYSCALL_ERRNO(sys_nr, err_code) \
    do { \
        EMIT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (sys_nr), 0, 1)); \
        EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ((err_code) & SECCOMP_RET_DATA))); \
    } while (0)

    // 1. Verify syscall architecture (prevents x86 int 0x80 / compat ABI seccomp bypass)
    EMIT(BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, arch)));
    EMIT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, EXPECTED_AUDIT_ARCH, 1, 0));
    EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS));

    // Load syscall number
    EMIT(BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, nr)));

#if defined(__x86_64__)
    // Block x32 ABI syscalls (__X32_SYSCALL_BIT = 0x40000000)
    EMIT(BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000U, 0, 1));
    EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS));
#endif

    // 2. Block all network socket creation & connections
#ifdef __NR_socket
    DENY_SYSCALL_ERRNO(__NR_socket, EPERM);
#endif
#ifdef __NR_connect
    DENY_SYSCALL_ERRNO(__NR_connect, EPERM);
#endif
#ifdef __NR_bind
    DENY_SYSCALL_ERRNO(__NR_bind, EPERM);
#endif
#ifdef __NR_listen
    DENY_SYSCALL_ERRNO(__NR_listen, EPERM);
#endif
#ifdef __NR_accept
    DENY_SYSCALL_ERRNO(__NR_accept, EPERM);
#endif
#ifdef __NR_accept4
    DENY_SYSCALL_ERRNO(__NR_accept4, EPERM);
#endif

    // 3. Block cross-process debugging, memory access, pidfd, and dangerous kernel syscalls
#ifdef __NR_ptrace
    DENY_SYSCALL_ERRNO(__NR_ptrace, EPERM);
#endif
#ifdef __NR_process_vm_readv
    DENY_SYSCALL_ERRNO(__NR_process_vm_readv, EPERM);
#endif
#ifdef __NR_process_vm_writev
    DENY_SYSCALL_ERRNO(__NR_process_vm_writev, EPERM);
#endif
#ifdef __NR_pidfd_open
    DENY_SYSCALL_ERRNO(__NR_pidfd_open, EPERM);
#endif
#ifdef __NR_pidfd_getfd
    DENY_SYSCALL_ERRNO(__NR_pidfd_getfd, EPERM);
#endif
#ifdef __NR_pidfd_send_signal
    DENY_SYSCALL_ERRNO(__NR_pidfd_send_signal, EPERM);
#endif
#ifdef __NR_kcmp
    DENY_SYSCALL_ERRNO(__NR_kcmp, EPERM);
#endif
#ifdef __NR_mount
    DENY_SYSCALL_ERRNO(__NR_mount, EPERM);
#endif
#ifdef __NR_umount2
    DENY_SYSCALL_ERRNO(__NR_umount2, EPERM);
#endif
#ifdef __NR_pivot_root
    DENY_SYSCALL_ERRNO(__NR_pivot_root, EPERM);
#endif
#ifdef __NR_chroot
    DENY_SYSCALL_ERRNO(__NR_chroot, EPERM);
#endif
#ifdef __NR_unshare
    DENY_SYSCALL_ERRNO(__NR_unshare, EPERM);
#endif
#ifdef __NR_setns
    DENY_SYSCALL_ERRNO(__NR_setns, EPERM);
#endif
#ifdef __NR_bpf
    DENY_SYSCALL_ERRNO(__NR_bpf, EPERM);
#endif
#ifdef __NR_perf_event_open
    DENY_SYSCALL_ERRNO(__NR_perf_event_open, EPERM);
#endif
#ifdef __NR_userfaultfd
    DENY_SYSCALL_ERRNO(__NR_userfaultfd, EPERM);
#endif
#ifdef __NR_io_uring_setup
    DENY_SYSCALL_ERRNO(__NR_io_uring_setup, ENOSYS);
#endif
#ifdef __NR_io_uring_enter
    DENY_SYSCALL_ERRNO(__NR_io_uring_enter, ENOSYS);
#endif
#ifdef __NR_io_uring_register
    DENY_SYSCALL_ERRNO(__NR_io_uring_register, ENOSYS);
#endif
#ifdef __NR_add_key
    DENY_SYSCALL_ERRNO(__NR_add_key, EPERM);
#endif
#ifdef __NR_request_key
    DENY_SYSCALL_ERRNO(__NR_request_key, EPERM);
#endif
#ifdef __NR_keyctl
    DENY_SYSCALL_ERRNO(__NR_keyctl, EPERM);
#endif
#ifdef __NR_kexec_load
    DENY_SYSCALL_ERRNO(__NR_kexec_load, EPERM);
#endif
#ifdef __NR_kexec_file_load
    DENY_SYSCALL_ERRNO(__NR_kexec_file_load, EPERM);
#endif
#ifdef __NR_init_module
    DENY_SYSCALL_ERRNO(__NR_init_module, EPERM);
#endif
#ifdef __NR_finit_module
    DENY_SYSCALL_ERRNO(__NR_finit_module, EPERM);
#endif
#ifdef __NR_delete_module
    DENY_SYSCALL_ERRNO(__NR_delete_module, EPERM);
#endif
#ifdef __NR_reboot
    DENY_SYSCALL_ERRNO(__NR_reboot, EPERM);
#endif
#ifdef __NR_swapon
    DENY_SYSCALL_ERRNO(__NR_swapon, EPERM);
#endif
#ifdef __NR_swapoff
    DENY_SYSCALL_ERRNO(__NR_swapoff, EPERM);
#endif
#ifdef __NR_open_by_handle_at
    DENY_SYSCALL_ERRNO(__NR_open_by_handle_at, EPERM);
#endif

    // 4. In RUN mode: prevent process fork-bombs & external process signaling
    if (!is_compile) {
#ifdef __NR_fork
        DENY_SYSCALL_ERRNO(__NR_fork, EPERM);
#endif
#ifdef __NR_vfork
        DENY_SYSCALL_ERRNO(__NR_vfork, EPERM);
#endif
#ifdef __NR_clone3
        // Returning ENOSYS causes glibc pthread_create to cleanly fall back to clone(),
        // where we enforce CLONE_THREAD below (allowing JVM/Python threads, blocking process forks).
        DENY_SYSCALL_ERRNO(__NR_clone3, ENOSYS);
#endif
#ifdef __NR_clone
        // On both x86_64 and aarch64 Linux, clone() arg0 is clone_flags.
        // Require CLONE_THREAD (0x00010000) so threads work while process fork-bombs get EPERM.
        EMIT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_clone, 0, 4));
        EMIT(BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, args[0])));
        EMIT(BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, CLONE_THREAD, 1, 0));
        EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | (EPERM & SECCOMP_RET_DATA)));
        EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
#endif
    }

    // 5. Block kill(pid, sig) with pid <= 0 (e.g. kill(-1, SIGKILL) wiping all same-UID processes),
    // and when PID namespaces are unavailable, block kill() entirely in RUN mode.
#ifdef __NR_kill
    if (!ns_active && !is_compile) {
        DENY_SYSCALL_ERRNO(__NR_kill, EPERM);
    } else {
        EMIT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_kill, 0, 5));
        EMIT(BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, args[0])));
        EMIT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
        EMIT(BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x80000000U, 0, 1));
        EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | (EPERM & SECCOMP_RET_DATA)));
        EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    }
#endif

    // Default: allow standard compute/memory/file syscalls (gated by Landlock + namespaces + rlimits)
    EMIT(BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));

    struct sock_fprog prog = {
        .len = (unsigned short)n,
        .filter = filter,
    };

    if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &prog) == -1) {
        return -1;
    }
#undef EMIT
#undef DENY_SYSCALL_ERRNO
#undef EXPECTED_AUDIT_ARCH
#endif
    return 0;
}

static int probe_namespace_support(void) {
    pid_t pid = fork();
    if (pid < 0) return 0;
    if (pid == 0) {
        uid_t u = getuid();
        gid_t g = getgid();
        int ok = enter_unprivileged_namespaces(u, g);
        _exit(ok ? 0 : 1);
    }
    int status = 0;
    while (waitpid(pid, &status, 0) == -1) {
        if (errno != EINTR) return 0;
    }
    return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

static void handle_client_connection(int client_fd) {
    char cmd_line[MAX_CMD_LEN];
    ssize_t len = read_command_line(client_fd, cmd_line, sizeof(cmd_line));
    if (len <= 0) {
        close(client_fd);
        _exit(EXIT_SUCCESS);
    }

    if (strcmp(cmd_line, "PING") == 0) {
        int ns_ok = probe_namespace_support();
        char info[128];
        int ilen = snprintf(
            info,
            sizeof(info),
            "namespaces=%s;pivot_root=%s;landlock=enforced;seccomp=enforced",
            ns_ok ? "user+pid+net+mnt+ipc+uts" : "fallback",
            ns_ok ? "enforced" : "fallback_chdir"
        );
        send_framed_response(client_fd, "OK", 0, 0, info, ilen > 0 ? (size_t)ilen : 0);
        close(client_fd);
        _exit(EXIT_SUCCESS);
    }

    // Protocol: MODE|RUN_ID|TIMEOUT_MS|BINARY|ARG1|ARG2...
    char *tokens[MAX_ARGS + 3];
    int ntok = 0;
    char *saveptr = NULL;
    char *tok = strtok_r(cmd_line, "|", &saveptr);
    while (tok != NULL && ntok < MAX_ARGS + 3) {
        tokens[ntok++] = tok;
        tok = strtok_r(NULL, "|", &saveptr);
    }

    if (ntok < 4) {
        const char *msg = "Invalid sandbox request header";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    const char *mode_str = tokens[0];
    const char *run_id = tokens[1];
    long timeout_ms = strtol(tokens[2], NULL, 10);

    int is_compile = 0;
    if (strcmp(mode_str, "COMPILE") == 0) {
        is_compile = 1;
    } else if (strcmp(mode_str, "RUN") == 0) {
        is_compile = 0;
    } else {
        const char *msg = "Unsupported sandbox mode";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    if (!is_valid_run_id(run_id)) {
        const char *msg = "Invalid sandbox run_id";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    long max_timeout = is_compile ? 20000 : 5000;
    if (timeout_ms < 200) timeout_ms = 200;
    if (timeout_ms > max_timeout) timeout_ms = max_timeout;

    char *argv[MAX_ARGS];
    int argc = 0;
    for (int i = 3; i < ntok && argc < MAX_ARGS - 1; i++) {
        argv[argc++] = tokens[i];
    }
    argv[argc] = NULL;

    if (!is_allowed_binary(is_compile, argv[0])) {
        const char *msg = "Disallowed executable in sandbox request";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    char host_workspace_dir[PATH_MAX];
    snprintf(host_workspace_dir, sizeof(host_workspace_dir), "%s/%s", WORKSPACES_PATH, run_id);

    struct stat ws_st;
    if (stat(host_workspace_dir, &ws_st) == -1 || !S_ISDIR(ws_st.st_mode)) {
        const char *msg = "Sandbox workspace directory does not exist";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    // Drain STDIN from client socket into an isolated anonymous memfd so the worker
    // never holds a file descriptor to the Unix domain socket.
    int stdin_fd = memfd_create("sandbox_stdin", MFD_CLOEXEC);
    if (stdin_fd < 0) {
        const char *msg = "Failed to allocate sandbox stdin buffer";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    uint8_t io_buf[16384];
    size_t stdin_total = 0;
    for (;;) {
        ssize_t r = read(client_fd, io_buf, sizeof(io_buf));
        if (r == 0) break;
        if (r < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (stdin_total < MAX_STDIN_BYTES) {
            size_t rem = MAX_STDIN_BYTES - stdin_total;
            size_t to_write = (size_t)r > rem ? rem : (size_t)r;
            if (write_all(stdin_fd, io_buf, to_write) == -1) break;
            stdin_total += to_write;
        }
    }
    (void)lseek(stdin_fd, 0, SEEK_SET);

    int stdout_pipe[2];
    if (pipe2(stdout_pipe, O_CLOEXEC) == -1) {
        close(stdin_fd);
        const char *msg = "Failed to create sandbox output pipe";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    uid_t orig_uid = getuid();
    gid_t orig_gid = getgid();
    int ns_active = enter_unprivileged_namespaces(orig_uid, orig_gid);

    pid_t worker_pid = fork();
    if (worker_pid < 0) {
        close(stdin_fd);
        close(stdout_pipe[0]);
        close(stdout_pipe[1]);
        const char *msg = "Failed to fork sandbox worker";
        send_framed_response(client_fd, "ERROR", 1, 0, msg, strlen(msg));
        close(client_fd);
        _exit(EXIT_FAILURE);
    }

    if (worker_pid == 0) {
        // --- Sandboxed Worker (PID 1 inside new PID namespace when ns_active == 1) ---
        (void)setpgid(0, 0);
        close(client_fd);
        close(stdout_pipe[0]);

        if (dup2(stdin_fd, STDIN_FILENO) == -1 ||
            dup2(stdout_pipe[1], STDOUT_FILENO) == -1 ||
            dup2(stdout_pipe[1], STDERR_FILENO) == -1) {
            _exit(126);
        }
        close(stdin_fd);
        close(stdout_pipe[1]);

        int pivoted = 0;
        const char *active_ws = host_workspace_dir;
        const char *tmp_env = "TMPDIR=/tmp";
        char fallback_tmp_dir[PATH_MAX + 16];
        char fallback_tmp_env[PATH_MAX + 32];
        char home_env[PATH_MAX + 32];

        if (ns_active && setup_pivot_rootfs(host_workspace_dir) == 0) {
            pivoted = 1;
            active_ws = "/workspace";
            snprintf(home_env, sizeof(home_env), "HOME=/workspace");
        } else {
            snprintf(fallback_tmp_dir, sizeof(fallback_tmp_dir), "%s/.tmp", host_workspace_dir);
            (void)mkdir(fallback_tmp_dir, 0700);
            if (chdir(host_workspace_dir) == -1) {
                _exit(126);
            }
            snprintf(fallback_tmp_env, sizeof(fallback_tmp_env), "TMPDIR=%s", fallback_tmp_dir);
            tmp_env = fallback_tmp_env;
            snprintf(home_env, sizeof(home_env), "HOME=%s", host_workspace_dir);
        }

        if (ns_active) {
            drop_all_capabilities();
        }

        int ruleset_fd = setup_landlock(active_ws, pivoted, is_compile);
        if (ruleset_fd < 0) {
            perror("setup_landlock");
            _exit(126);
        }

        if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) == -1) {
            close(ruleset_fd);
            _exit(126);
        }

        if (syscall(SYS_landlock_restrict_self, ruleset_fd, 0) == -1) {
            perror("landlock_restrict_self");
            close(ruleset_fd);
            _exit(126);
        }
        close(ruleset_fd);

        // Close every file descriptor >= 3 before execve
        (void)syscall(SYS_close_range, 3U, ~0U, 0U);

        // Resource limits
        struct rlimit rl_core = {0, 0};
        (void)setrlimit(RLIMIT_CORE, &rl_core);

        rlim_t cpu_soft = (rlim_t)((timeout_ms + 999) / 1000);
        if (cpu_soft < 1) cpu_soft = 1;
        struct rlimit rl_cpu = {.rlim_cur = cpu_soft + 1, .rlim_max = cpu_soft + 2};
        if (setrlimit(RLIMIT_CPU, &rl_cpu) == -1) _exit(126);

        rlim_t fsize_bytes = is_compile ? (64ULL * 1024 * 1024) : (16ULL * 1024 * 1024);
        struct rlimit rl_fsize = {.rlim_cur = fsize_bytes, .rlim_max = fsize_bytes};
        if (setrlimit(RLIMIT_FSIZE, &rl_fsize) == -1) _exit(126);

        rlim_t nofile = is_compile ? 256 : 64;
        struct rlimit rl_nofile = {.rlim_cur = nofile, .rlim_max = nofile};
        if (setrlimit(RLIMIT_NOFILE, &rl_nofile) == -1) _exit(126);

        // Cap total threads/processes per real UID to stop thread/fork exhaustion while allowing JVM/Node coexistence
        struct rlimit rl_nproc = {.rlim_cur = 512, .rlim_max = 512};
        (void)setrlimit(RLIMIT_NPROC, &rl_nproc);

        int is_jvm = (strstr(argv[0], "java") != NULL);
        rlim_t as_bytes = is_jvm
                              ? (4096ULL * 1024 * 1024)
                              : (is_compile ? (1024ULL * 1024 * 1024) : (512ULL * 1024 * 1024));
        struct rlimit rl_as = {.rlim_cur = as_bytes, .rlim_max = as_bytes};
        if (setrlimit(RLIMIT_AS, &rl_as) == -1) _exit(126);

        if (setup_seccomp(is_compile, ns_active) == -1) {
            perror("setup_seccomp");
            _exit(126);
        }

        char *clean_env[] = {
            "PATH=/usr/bin:/bin",
            home_env,
            (char *)tmp_env,
            "LANG=C.UTF-8",
            "PYTHONDONTWRITEBYTECODE=1",
            NULL,
        };

        execve(argv[0], argv, clean_env);
        perror("execve");
        _exit(127);
    }

    // --- Supervisor Process ---
    (void)setpgid(worker_pid, worker_pid);
    close(stdin_fd);
    close(stdout_pipe[1]);

    char *out_buf = (char *)malloc(MAX_STDOUT_BYTES);
    size_t out_len = 0;
    int timed_out = 0;
    uint64_t deadline_ms = monotonic_ms() + (uint64_t)timeout_ms;

    struct pollfd pfd = {
        .fd = stdout_pipe[0],
        .events = POLLIN,
    };

    for (;;) {
        uint64_t now = monotonic_ms();
        if (now >= deadline_ms) {
            timed_out = 1;
            break;
        }
        int wait_ms = (int)(deadline_ms - now);
        int pr = poll(&pfd, 1, wait_ms);
        if (pr < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (pr == 0) {
            timed_out = 1;
            break;
        }
        if (pfd.revents & (POLLIN | POLLHUP)) {
            ssize_t r = read(stdout_pipe[0], io_buf, sizeof(io_buf));
            if (r == 0) break;
            if (r < 0) {
                if (errno == EINTR) continue;
                break;
            }
            if (out_len && out_buf && out_len < MAX_STDOUT_BYTES) {
                size_t rem = MAX_STDOUT_BYTES - out_len;
                size_t copy_n = (size_t)r > rem ? rem : (size_t)r;
                memcpy(out_buf + out_len, io_buf, copy_n);
                out_len += copy_n;
            } else if (out_len == 0 && out_buf) {
                size_t copy_n = (size_t)r > MAX_STDOUT_BYTES ? MAX_STDOUT_BYTES : (size_t)r;
                memcpy(out_buf, io_buf, copy_n);
                out_len += copy_n;
            }
        }
    }

    if (timed_out) {
        (void)kill(-worker_pid, SIGKILL);
        (void)kill(worker_pid, SIGKILL);
    }
    close(stdout_pipe[0]);

    int status = 0;
    for (;;) {
        uint64_t now = monotonic_ms();
        int flags = (!timed_out && now < deadline_ms) ? WNOHANG : 0;
        pid_t w = waitpid(worker_pid, &status, flags);
        if (w == worker_pid) break;
        if (w == 0) {
            if (monotonic_ms() >= deadline_ms) {
                timed_out = 1;
                (void)kill(-worker_pid, SIGKILL);
                (void)kill(worker_pid, SIGKILL);
            } else {
                struct timespec nap = {.tv_sec = 0, .tv_nsec = 5 * 1000 * 1000};
                nanosleep(&nap, NULL);
            }
            continue;
        }
        if (errno != EINTR) break;
    }

    // Ensure every remaining descendant in the worker process group is terminated
    (void)kill(-worker_pid, SIGKILL);

    if (timed_out) {
        send_framed_response(client_fd, "TLE", 0, SIGKILL, out_buf, out_len);
    } else if (WIFSIGNALED(status)) {
        int sig = WTERMSIG(status);
        if (sig == SIGXCPU || sig == SIGALRM) {
            send_framed_response(client_fd, "TLE", 0, sig, out_buf, out_len);
        } else {
            send_framed_response(client_fd, "SIGNAL", 0, sig, out_buf, out_len);
        }
    } else if (WIFEXITED(status)) {
        int code = WEXITSTATUS(status);
        send_framed_response(client_fd, code == 0 ? "OK" : "NONZERO", code, 0, out_buf, out_len);
    } else {
        send_framed_response(client_fd, "ERROR", 1, 0, out_buf, out_len);
    }

    free(out_buf);
    close(client_fd);
    _exit(EXIT_SUCCESS);
}

int main(void) {
    umask(0077);

    (void)mkdir(WORKSPACES_PATH, 0700);
    (void)chmod(WORKSPACES_PATH, 0700);
    (void)mkdir(NEWROOT_MOUNT_PATH, 0700);
    (void)chmod(NEWROOT_MOUNT_PATH, 0700);

    struct sigaction sa_chld;
    memset(&sa_chld, 0, sizeof(sa_chld));
    sa_chld.sa_handler = sigchld_handler;
    sigemptyset(&sa_chld.sa_mask);
    sa_chld.sa_flags = SA_RESTART | SA_NOCLDSTOP;
    if (sigaction(SIGCHLD, &sa_chld, NULL) == -1) {
        perror("sigaction(SIGCHLD)");
        exit(EXIT_FAILURE);
    }

    struct sigaction sa_term;
    memset(&sa_term, 0, sizeof(sa_term));
    sa_term.sa_handler = sigterm_handler;
    sigemptyset(&sa_term.sa_mask);
    sigaction(SIGINT, &sa_term, NULL);
    sigaction(SIGTERM, &sa_term, NULL);
    signal(SIGPIPE, SIG_IGN);

    int server_fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (server_fd == -1) {
        perror("socket");
        exit(EXIT_FAILURE);
    }

    unlink(SOCKET_PATH);

    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, SOCKET_PATH, sizeof(addr.sun_path) - 1);

    if (bind(server_fd, (struct sockaddr *)&addr, sizeof(addr)) == -1) {
        perror("bind");
        close(server_fd);
        exit(EXIT_FAILURE);
    }

    if (chmod(SOCKET_PATH, 0600) == -1) {
        perror("chmod(socket)");
        close(server_fd);
        unlink(SOCKET_PATH);
        exit(EXIT_FAILURE);
    }

    if (listen(server_fd, BACKLOG) == -1) {
        perror("listen");
        close(server_fd);
        unlink(SOCKET_PATH);
        exit(EXIT_FAILURE);
    }

    int ns_supported = probe_namespace_support();
    printf(
        "[Daemon] Hardened fork-server listening on %s (PID: %d, Namespaces: %s)\n",
        SOCKET_PATH,
        getpid(),
        ns_supported ? "ACTIVE (user+pid+net+mnt+ipc+uts + pivot_root)" : "FALLBACK (Landlock + seccomp)"
    );
    fflush(stdout);

    while (g_running) {
        int client_fd = accept(server_fd, NULL, NULL);
        if (client_fd == -1) {
            if (errno == EINTR) continue;
            perror("accept");
            break;
        }

        pid_t pid = fork();
        if (pid < 0) {
            perror("fork");
            close(client_fd);
            continue;
        }

        if (pid == 0) {
            close(server_fd);
            signal(SIGCHLD, SIG_DFL);
            handle_client_connection(client_fd);
        }

        close(client_fd);
    }

    close(server_fd);
    unlink(SOCKET_PATH);
    printf("[Daemon] Shutdown cleanly.\n");
    return 0;
}
