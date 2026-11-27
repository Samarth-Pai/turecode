import { connection, NextResponse } from "next/server";
import { sandboxExecutor } from "@/lib/sandbox";

export async function GET() {
  await connection();
  const health = await sandboxExecutor.checkHealth();
  const nsActive = health.isolationInfo.includes("user+pid+net+mnt+ipc+uts");

  return NextResponse.json({
    status: health.socketActive ? "healthy" : "degraded",
    daemon_socket: health.socketPath,
    socket_active: health.socketActive,
    daemon_binary_exists: health.daemonBinaryExists,
    workspaces_root: health.workspacesRoot,
    engine:
      "Hardened Rootless C Fork-Server (Namespaces + pivot_root + Landlock + seccomp-bpf)",
    supported_languages: ["c", "cpp", "java", "python"],
    security: {
      rootless: true,
      filesystem_isolation: nsActive
        ? "Mount NS + pivot_root + Per-Job Landlock LSM (Compile & Run isolated)"
        : "Per-Job Landlock LSM + /proc/self Isolation (Compile & Run isolated)",
      privilege_escalation: nsActive
        ? "User/PID/Net/IPC/UTS NS + CapDrop + PR_SET_NO_NEW_PRIVS + seccomp-bpf"
        : "PR_SET_NO_NEW_PRIVS + seccomp-bpf (Network & Fork-Bomb Blocked)",
      cpu_limit: "Monotonic wall-clock watchdog + RLIMIT_CPU + Process-Group SIGKILL",
      ram_limit: "512 MB AS (4 GB virtual / 256 MB heap for OpenJDK) + 16 MB RLIMIT_FSIZE",
    },
  });
}
