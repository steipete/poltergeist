import type { Logger } from "../logger.js";

interface BunRuntime {
  file(path: string): unknown;
  spawn(
    argv: string[],
    options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      stdio: unknown[];
      ipc(message: { type: "started" | "error"; pid?: number; error?: string }): void;
    },
  ): { pid: number; unref(): void };
}

export function bunRuntime(): BunRuntime | undefined {
  return (globalThis as { Bun?: BunRuntime }).Bun;
}

export async function spawnBunDaemon(
  execPath: string,
  argsFile: string,
  projectRoot: string,
  logFile: string | undefined,
  logger: Logger,
): Promise<number> {
  const runtime = bunRuntime();
  if (!runtime) throw new Error("Bun is unavailable");

  let daemonStarted = false;

  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      if (!daemonStarted) {
        reject(new Error("Daemon startup timeout after 10 seconds"));
      }
    }, 10000);

    try {
      const proc = runtime.spawn([execPath, "--daemon-mode", argsFile], {
        cwd: projectRoot,
        env: process.env,
        stdio: [
          "ignore",
          logFile ? runtime.file(logFile) : "pipe",
          logFile ? runtime.file(logFile) : "pipe",
        ],
        ipc: (message) => {
          logger.debug("Received IPC message from daemon:", message);
          if (message.type === "started" && message.pid) {
            daemonStarted = true;
            clearTimeout(timeoutId);
            resolve(message.pid);
          } else if (message.type === "error") {
            clearTimeout(timeoutId);
            reject(new Error(message.error || "Daemon startup failed"));
          }
        },
      });

      const pid = proc.pid;
      if (!pid) {
        clearTimeout(timeoutId);
        reject(new Error("Failed to start daemon process - no PID returned"));
        return;
      }

      proc.unref();

      // Older Bun builds can return a PID without delivering a startup message.
      setTimeout(() => {
        if (!daemonStarted) {
          daemonStarted = true;
          clearTimeout(timeoutId);
          resolve(pid);
        }
      }, 2000);
    } catch (error) {
      clearTimeout(timeoutId);
      reject(error);
    }
  });
}
