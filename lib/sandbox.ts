import { execFile as execFileCb, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import type {
  CodingTestCase,
  CodingTestCaseResult,
  CodingVerdict,
  LanguageId,
} from "./types";

const execFileAsync = promisify(execFileCb);

export const SOCKET_PATH = "/tmp/sandbox.sock";
export const WORKSPACES_ROOT = "/tmp/workspaces";
export const DAEMON_SRC = path.join(process.cwd(), "sandbox", "daemon.c");
export const DAEMON_BIN = path.join(process.cwd(), "sandbox", "daemon");

/** HackerRank-style per-test-case execution time limits (ms) by language. */
export const LANGUAGE_TIME_LIMIT_MS: Record<LanguageId, number> = {
  c: 2000,
  cpp: 2000,
  java: 2500,
  python: 3000,
};

const COMPILE_TIMEOUT_MS = 12000;
const MAX_CONCURRENT_JOBS = 16;

export interface SandboxRunResponse {
  status: "success" | "error";
  output: string;
  execution_time_ms: number;
  run_id: string;
  error: string | null;
  timed_out?: boolean;
}

export interface SubmissionEvaluationResponse {
  status: CodingVerdict;
  score: number;
  maxScore: number;
  passedCount: number;
  totalCount: number;
  executionTimeMs: number;
  runId: string;
  compileError?: string;
  testCaseResults: CodingTestCaseResult[];
}

function normalizeOutput(s: string): string {
  return s
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/g, ""))
    .join("\n")
    .trim();
}

class AsyncSemaphore {
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

const jobSemaphore = new AsyncSemaphore(MAX_CONCURRENT_JOBS);

interface PingResult {
  reachable: boolean;
  v2Protocol: boolean;
  info: string;
}

function pingDaemonSocket(socketPath: string): Promise<PingResult> {
  return new Promise((resolve) => {
    const client = net.createConnection({ path: socketPath });
    const chunks: Buffer[] = [];
    let settled = false;

    const done = (res: PingResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const timer = setTimeout(() => {
      client.destroy();
      done({ reachable: false, v2Protocol: false, info: "" });
    }, 600);

    client.on("connect", () => {
      client.end("PING\n", "utf-8");
    });

    client.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });

    client.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      if (raw.startsWith("SANDBOX_V2|OK|")) {
        const nl = raw.indexOf("\n");
        const body = nl >= 0 ? raw.slice(nl + 1).trim() : "";
        done({ reachable: true, v2Protocol: true, info: body });
      } else {
        done({ reachable: true, v2Protocol: false, info: raw.trim() });
      }
    });

    client.on("error", () => {
      done({ reachable: false, v2Protocol: false, info: "" });
    });
  });
}

let bootPromise: Promise<boolean> | null = null;

export class SandboxedExecutor {
  public readonly socketPath: string;
  public readonly workspacesRoot: string;

  constructor(socketPath = SOCKET_PATH, workspacesRoot = WORKSPACES_ROOT) {
    this.socketPath = socketPath;
    this.workspacesRoot = workspacesRoot;
  }

  async ensureDaemonRunning(): Promise<boolean> {
    const ping = await pingDaemonSocket(this.socketPath);
    if (ping.reachable && ping.v2Protocol) {
      return true;
    }

    if (bootPromise) {
      return bootPromise;
    }

    bootPromise = (async () => {
      try {
        await fs.mkdir(this.workspacesRoot, { recursive: true, mode: 0o700 });

        // Recompile if binary is missing, older than daemon.c, or running legacy v1 protocol
        let needsBuild = !ping.v2Protocol;
        try {
          const [srcStat, binStat] = await Promise.all([
            fs.stat(DAEMON_SRC),
            fs.stat(DAEMON_BIN),
          ]);
          if (srcStat.mtimeMs > binStat.mtimeMs) {
            needsBuild = true;
          }
        } catch {
          needsBuild = true;
        }

        if (needsBuild) {
          await execFileAsync(
            "gcc",
            ["-Wall", "-Wextra", "-O2", DAEMON_SRC, "-o", DAEMON_BIN],
            { timeout: 15000 }
          );
        }

        const child = spawn(DAEMON_BIN, [], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();

        for (let i = 0; i < 25; i++) {
          await new Promise((r) => setTimeout(r, 50));
          const p = await pingDaemonSocket(this.socketPath);
          if (p.reachable && p.v2Protocol) {
            return true;
          }
        }
        return false;
      } catch {
        return false;
      } finally {
        bootPromise = null;
      }
    })();

    return bootPromise;
  }

  async checkHealth(): Promise<{
    socketActive: boolean;
    socketPath: string;
    workspacesRoot: string;
    daemonBinaryExists: boolean;
    isolationInfo: string;
  }> {
    const socketActive = await this.ensureDaemonRunning();
    const ping = socketActive
      ? await pingDaemonSocket(this.socketPath)
      : { reachable: false, v2Protocol: false, info: "" };
    let daemonBinaryExists = false;
    try {
      await fs.access(DAEMON_BIN);
      daemonBinaryExists = true;
    } catch {
      daemonBinaryExists = false;
    }
    return {
      socketActive: socketActive && ping.v2Protocol,
      socketPath: this.socketPath,
      workspacesRoot: this.workspacesRoot,
      daemonBinaryExists,
      isolationInfo: ping.info,
    };
  }

  private async prepareWorkspace(
    language: LanguageId,
    sourceCode: string,
    runId: string,
    workspaceDir: string
  ): Promise<{ ok: true; execCmd: string[] } | { ok: false; error: string }> {
    await fs.mkdir(workspaceDir, { recursive: true, mode: 0o700 });

    if (language === "python") {
      await fs.writeFile(path.join(workspaceDir, "script.py"), sourceCode, {
        encoding: "utf-8",
        mode: 0o600,
      });
      return { ok: true, execCmd: ["/usr/bin/python3", "-I", "script.py"] };
    }

    if (language === "c") {
      await fs.writeFile(path.join(workspaceDir, "main.c"), sourceCode, {
        encoding: "utf-8",
        mode: 0o600,
      });
      const comp = await this.executeSocket(
        "COMPILE",
        runId,
        ["/usr/bin/gcc", "-O2", "main.c", "-o", "a.out"],
        "",
        COMPILE_TIMEOUT_MS
      );
      if (!comp.ok) {
        return {
          ok: false,
          error: (comp.output || comp.error || "C compilation failed").trim(),
        };
      }
      return { ok: true, execCmd: ["./a.out"] };
    }

    if (language === "cpp") {
      await fs.writeFile(path.join(workspaceDir, "main.cpp"), sourceCode, {
        encoding: "utf-8",
        mode: 0o600,
      });
      const comp = await this.executeSocket(
        "COMPILE",
        runId,
        ["/usr/bin/g++", "-O2", "main.cpp", "-o", "a.out"],
        "",
        COMPILE_TIMEOUT_MS
      );
      if (!comp.ok) {
        return {
          ok: false,
          error: (comp.output || comp.error || "C++ compilation failed").trim(),
        };
      }
      return { ok: true, execCmd: ["./a.out"] };
    }

    if (language === "java") {
      await fs.writeFile(path.join(workspaceDir, "Main.java"), sourceCode, {
        encoding: "utf-8",
        mode: 0o600,
      });
      const comp = await this.executeSocket(
        "COMPILE",
        runId,
        [
          "/usr/bin/javac",
          "-J-Xmx512m",
          "-J-XX:ActiveProcessorCount=2",
          "-J-XX:-UsePerfData",
          "Main.java",
        ],
        "",
        COMPILE_TIMEOUT_MS
      );
      if (!comp.ok) {
        return {
          ok: false,
          error: (comp.output || comp.error || "Java compilation failed").trim(),
        };
      }
      return {
        ok: true,
        execCmd: [
          "/usr/bin/java",
          "-Xmx256m",
          "-Xms32m",
          "-XX:ActiveProcessorCount=2",
          "-XX:-UsePerfData",
          "-cp",
          ".",
          "Main",
        ],
      };
    }

    return { ok: false, error: `Unsupported language: ${language}` };
  }

  async executeSocket(
    mode: "COMPILE" | "RUN",
    runId: string,
    execCmd: string[],
    inputData: string,
    timeoutMs = 2500
  ): Promise<{
    ok: boolean;
    output: string;
    executionTimeMs: number;
    timedOut: boolean;
    runtimeError: boolean;
    error?: string;
  }> {
    return jobSemaphore.run(() => {
      const start = performance.now();

      return new Promise((resolve) => {
        const client = net.createConnection({ path: this.socketPath });
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const MAX_WIRE_BYTES = 1024 * 1024 + 512;
        let settled = false;

        const finish = (socketOk: boolean, socketTimedOut = false, socketErr?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;
          const rawBuf = Buffer.concat(chunks);

          if (!socketOk) {
            resolve({
              ok: false,
              output: "",
              executionTimeMs,
              timedOut: socketTimedOut,
              runtimeError: !socketTimedOut,
              error: socketErr || "Sandbox socket error",
            });
            return;
          }

          // Parse framed out-of-band header: SANDBOX_V2|<STATUS>|<EXIT>|<SIG>|<BYTES>\n<PAYLOAD>
          const nlIdx = rawBuf.indexOf(0x0a);
          if (nlIdx === -1) {
            resolve({
              ok: false,
              output: rawBuf.toString("utf-8"),
              executionTimeMs,
              timedOut: false,
              runtimeError: true,
              error: "Malformed response from sandbox daemon",
            });
            return;
          }

          const headerLine = rawBuf.subarray(0, nlIdx).toString("utf-8");
          const bodyBuf = rawBuf.subarray(nlIdx + 1);
          const parts = headerLine.split("|");

          if (parts[0] !== "SANDBOX_V2" || parts.length < 5) {
            resolve({
              ok: false,
              output: rawBuf.toString("utf-8"),
              executionTimeMs,
              timedOut: false,
              runtimeError: true,
              error: "Unexpected sandbox protocol version",
            });
            return;
          }

          const verdict = parts[1];
          const exitCode = Number(parts[2]) || 0;
          const termSig = Number(parts[3]) || 0;
          const output = bodyBuf.toString("utf-8");

          if (verdict === "TLE" || (mode === "RUN" && executionTimeMs >= timeoutMs + 150)) {
            resolve({
              ok: false,
              output,
              executionTimeMs,
              timedOut: true,
              runtimeError: false,
              error: "Time Limit Exceeded",
            });
            return;
          }

          if (verdict === "SIGNAL") {
            resolve({
              ok: false,
              output,
              executionTimeMs,
              timedOut: false,
              runtimeError: true,
              error: `Runtime Error (terminated by signal ${termSig})`,
            });
            return;
          }

          if (verdict === "NONZERO") {
            resolve({
              ok: false,
              output,
              executionTimeMs,
              timedOut: false,
              runtimeError: true,
              error:
                mode === "COMPILE"
                  ? "Compilation Error"
                  : `Runtime Error (exit code ${exitCode})`,
            });
            return;
          }

          if (verdict !== "OK") {
            resolve({
              ok: false,
              output,
              executionTimeMs,
              timedOut: false,
              runtimeError: true,
              error: output || "Sandbox execution rejected",
            });
            return;
          }

          resolve({
            ok: true,
            output,
            executionTimeMs,
            timedOut: false,
            runtimeError: false,
          });
        };

        // Hard outer socket watchdog slightly above daemon wall-clock limit
        const timer = setTimeout(() => {
          client.destroy();
          finish(false, true, "Time Limit Exceeded");
        }, timeoutMs + 1000);

        client.on("connect", () => {
          const safeArgs = execCmd.map((arg) => arg.replace(/[|\n\r]/g, ""));
          const header = [mode, runId, String(timeoutMs), ...safeArgs].join("|");
          client.write(`${header}\n`, "utf-8");
          if (inputData) {
            client.end(inputData, "utf-8");
          } else {
            client.end();
          }
        });

        client.on("data", (chunk: Buffer) => {
          if (totalBytes < MAX_WIRE_BYTES) {
            const remaining = MAX_WIRE_BYTES - totalBytes;
            chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
            totalBytes += chunk.length;
          }
        });

        client.on("end", () => {
          finish(true);
        });

        client.on("close", () => {
          finish(true);
        });

        client.on("error", (err) => {
          finish(false, false, err.message);
        });
      });
    });
  }

  async runCode(
    language: LanguageId,
    sourceCode: string,
    inputData = ""
  ): Promise<SandboxRunResponse> {
    const runId = crypto.randomUUID();
    const workspaceDir = path.join(this.workspacesRoot, runId);
    const totalStart = performance.now();

    const daemonReady = await this.ensureDaemonRunning();
    if (!daemonReady) {
      return {
        status: "error",
        output: "Sandbox C Fork-Server daemon is not reachable on /tmp/sandbox.sock",
        execution_time_ms: 0,
        run_id: runId,
        error: "Sandbox daemon unavailable",
      };
    }

    try {
      const prepared = await this.prepareWorkspace(language, sourceCode, runId, workspaceDir);
      if (!prepared.ok) {
        return {
          status: "error",
          output: prepared.error,
          execution_time_ms: Math.round((performance.now() - totalStart) * 100) / 100,
          run_id: runId,
          error: prepared.error,
        };
      }

      const timeLimitMs = LANGUAGE_TIME_LIMIT_MS[language] ?? 2500;
      const execRes = await this.executeSocket(
        "RUN",
        runId,
        prepared.execCmd,
        inputData,
        timeLimitMs
      );
      if (execRes.timedOut) {
        return {
          status: "error",
          output: execRes.output || "Time Limit Exceeded",
          execution_time_ms: execRes.executionTimeMs,
          run_id: runId,
          error: execRes.error || "Time Limit Exceeded",
          timed_out: true,
        };
      }

      if (!execRes.ok) {
        return {
          status: "error",
          output: execRes.output || execRes.error || "Execution failed",
          execution_time_ms: execRes.executionTimeMs,
          run_id: runId,
          error: execRes.error || "Execution failed",
        };
      }

      return {
        status: "success",
        output: execRes.output,
        execution_time_ms: execRes.executionTimeMs,
        run_id: runId,
        error: null,
      };
    } finally {
      await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async evaluateSubmission(
    language: LanguageId,
    fullSourceCode: string,
    testCases: CodingTestCase[]
  ): Promise<SubmissionEvaluationResponse> {
    const runId = crypto.randomUUID();
    const workspaceDir = path.join(this.workspacesRoot, runId);
    const maxScore = testCases.reduce((acc, tc) => acc + tc.points, 0);

    const daemonReady = await this.ensureDaemonRunning();
    if (!daemonReady) {
      return {
        status: "Runtime Error",
        score: 0,
        maxScore,
        passedCount: 0,
        totalCount: testCases.length,
        executionTimeMs: 0,
        runId,
        compileError: "Sandbox C Fork-Server daemon is not reachable on /tmp/sandbox.sock",
        testCaseResults: [],
      };
    }

    try {
      const prepared = await this.prepareWorkspace(
        language,
        fullSourceCode,
        runId,
        workspaceDir
      );
      if (!prepared.ok) {
        return {
          status: "Compilation Error",
          score: 0,
          maxScore,
          passedCount: 0,
          totalCount: testCases.length,
          executionTimeMs: 0,
          runId,
          compileError: prepared.error,
          testCaseResults: testCases.map((tc) => ({
            testCaseId: tc.id,
            isSample: tc.isSample,
            passed: false,
            status: "Compilation Error",
            executionTimeMs: 0,
          })),
        };
      }

      const timeLimitMs = LANGUAGE_TIME_LIMIT_MS[language] ?? 2500;
      const results = await Promise.all(
        testCases.map(async (tc): Promise<CodingTestCaseResult & { _points: number }> => {
          const res = await this.executeSocket(
            "RUN",
            runId,
            prepared.execCmd,
            tc.input,
            timeLimitMs
          );
          const actualNorm = normalizeOutput(res.output);
          const expectedNorm = normalizeOutput(tc.expectedOutput);

          let tcStatus: CodingTestCaseResult["status"] = "Wrong Answer";
          let passed = false;

          if (res.timedOut) {
            tcStatus = "Time Limit Exceeded";
          } else if (res.runtimeError || !res.ok) {
            tcStatus = "Runtime Error";
          } else if (actualNorm === expectedNorm) {
            passed = true;
            tcStatus = "Passed";
          }

          return {
            testCaseId: tc.id,
            isSample: tc.isSample,
            passed,
            status: tcStatus,
            executionTimeMs: res.executionTimeMs,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            actualOutput: res.output,
            _points: passed ? tc.points : 0,
          };
        })
      );

      let score = 0;
      let passedCount = 0;
      let totalTime = 0;
      let hasTle = false;
      let hasRuntimeErr = false;

      const testCaseResults: CodingTestCaseResult[] = results.map(({ _points, ...rest }) => {
        score += _points;
        if (rest.passed) passedCount++;
        totalTime += rest.executionTimeMs;
        if (rest.status === "Time Limit Exceeded") hasTle = true;
        if (rest.status === "Runtime Error") hasRuntimeErr = true;
        return rest;
      });

      let status: CodingVerdict;
      if (passedCount === testCases.length && testCases.length > 0) {
        status = "Accepted";
      } else if (hasTle) {
        status = "Time Limit Exceeded";
      } else if (hasRuntimeErr) {
        status = "Runtime Error";
      } else if (passedCount > 0) {
        status = "Partial";
      } else {
        status = "Wrong Answer";
      }

      return {
        status,
        score,
        maxScore,
        passedCount,
        totalCount: testCases.length,
        executionTimeMs: Math.round(totalTime * 100) / 100,
        runId,
        testCaseResults,
      };
    } finally {
      await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export const sandboxExecutor = new SandboxedExecutor();
