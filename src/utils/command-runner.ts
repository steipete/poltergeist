import { spawn } from "child_process";
import { constants } from "node:os";

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  allowNonZeroExit?: boolean;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CommandRunner {
  run(command: string, args?: string[], options?: RunOptions): Promise<RunResult>;
}

// Node leaves code null for signal exits. Preserve the shell convention.
export function childExitStatus(code: number | null, signal: NodeJS.Signals | null): number {
  return code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1);
}

export class ChildProcessRunner implements CommandRunner {
  async run(command: string, args: string[] = [], options: RunOptions = {}): Promise<RunResult> {
    const { cwd, env, allowNonZeroExit = false } = options;
    return new Promise<RunResult>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        env,
        shell: false,
      });

      let stdout = "";
      let stderr = "";

      child.stdout?.on("data", (data) => {
        stdout += data.toString();
      });

      child.stderr?.on("data", (data) => {
        stderr += data.toString();
      });

      child.on("close", (code, signal) => {
        const exitCode = childExitStatus(code, signal);
        if (exitCode !== 0 && !allowNonZeroExit) {
          reject(
            new Error(
              `Command failed${signal ? ` (${signal})` : ""}: ${command} ${args.join(" ")}\n${stderr}`,
            ),
          );
          return;
        }
        resolve({ stdout, stderr, exitCode });
      });

      child.on("error", (error) => {
        reject(error);
      });
    });
  }
}
