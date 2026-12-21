import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const polter = fileURLToPath(new URL("../../dist/polter.js", import.meta.url));

export async function runPolter(cwd: string, args: string[], onWaiting?: () => void) {
  const child = spawn(process.execPath, [polter, ...args], {
    cwd,
    env: {
      ...process.env,
      NO_COLOR: "1",
      POLTERGEIST_STATE_DIR: join(cwd, "state"),
      POLTERGEIST_NO_AUTO_REBUILD: "1",
    },
    timeout: 10000,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    if (onWaiting && stdout.includes("Build in progress, waiting")) {
      onWaiting();
      onWaiting = undefined;
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  await once(child, "close");
  if (child.signalCode) throw new Error(`polter terminated by ${child.signalCode}: ${stderr}`);
  return {
    exitCode: child.exitCode,
    stdout: stripVTControlCharacters(stdout),
    stderr: stripVTControlCharacters(stderr),
  };
}
