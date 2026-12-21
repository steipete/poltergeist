import { randomBytes } from "node:crypto";
import { mkdirSync, promises as fs, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export interface AtomicWriteOptions {
  encoding?: BufferEncoding;
  mode?: number;
  tmpfileCreated?: (tmpfile: string) => void;
}

const retryDelayMs = 100;
const maxAttempts = 10;

// Windows may briefly hold the destination open after a read.
function shouldRetry(error: unknown, attempt: number): boolean {
  if (attempt >= maxAttempts || typeof error !== "object" || !error || !("code" in error))
    return false;
  return error.code === "EBUSY" || error.code === "ENOTEMPTY" || error.code === "EPERM";
}

// The rename has to stay on the same filesystem.
function temporaryFile(destination: string): string {
  const suffix = randomBytes(8).toString("hex");
  return join(dirname(destination), `.${basename(destination)}.${process.pid}.${suffix}.tmp`);
}

export async function writeFileAtomic(
  filePath: string,
  data: string | Buffer,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const { encoding = "utf8", mode, tmpfileCreated } = options;
  const destination = resolve(filePath);
  await fs.mkdir(dirname(destination), { recursive: true });
  const tmpfile = temporaryFile(destination);
  tmpfileCreated?.(tmpfile);
  try {
    await fs.writeFile(tmpfile, data, { encoding, mode });
    for (let attempt = 1; ; attempt++) {
      try {
        await fs.rename(tmpfile, destination);
        return;
      } catch (error) {
        if (!shouldRetry(error, attempt)) throw error;
        await sleep(retryDelayMs);
      }
    }
  } catch (error) {
    // Preserve the original write or rename error if cleanup also fails.
    await fs.unlink(tmpfile).catch(() => undefined);
    throw error;
  }
}

export function writeFileAtomicSync(
  filePath: string,
  data: string | Buffer,
  options: Omit<AtomicWriteOptions, "tmpfileCreated"> = {},
): void {
  const { encoding = "utf8", mode } = options;
  const destination = resolve(filePath);
  mkdirSync(dirname(destination), { recursive: true });
  const tmpfile = temporaryFile(destination);
  try {
    writeFileSync(tmpfile, data, { encoding, mode });
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(tmpfile, destination);
        return;
      } catch (error) {
        if (!shouldRetry(error, attempt)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelayMs);
      }
    }
  } catch (error) {
    try {
      unlinkSync(tmpfile);
    } catch {
      // Preserve the original error, including when the temporary file was never created.
    }
    throw error;
  }
}

export default writeFileAtomic;
