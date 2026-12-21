import { promises as fsPromises } from "node:fs";
import { mkdtempSync, readFileSync, rmSync, statSync } from "fs";
import { readdir, readFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import writeFileAtomic, { writeFileAtomicSync } from "../../src/utils/atomic-write.js";

describe("atomic write utilities", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), "atomic-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("writes data atomically and reports temp file", async () => {
    const filePath = path.join(tempDir, "output.txt");
    const tmpFiles: string[] = [];

    await writeFileAtomic(filePath, "hello world", {
      tmpfileCreated: (tmpfile) => tmpFiles.push(tmpfile),
    });

    const contents = await readFile(filePath, "utf8");
    expect(contents).toBe("hello world");
    expect(tmpFiles).toHaveLength(1);
    expect(tmpFiles[0]).toContain(tempDir);
    const remaining = await readdir(tempDir);
    expect(remaining).toContain("output.txt");
    expect(remaining.some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("retries rename when encountering transient Windows errors", async () => {
    const filePath = path.join(tempDir, "retry.txt");
    const busyError = Object.assign(new Error("busy"), { code: "EBUSY" });
    const originalRename = fsPromises.rename.bind(fsPromises);
    const renameSpy = vi
      .spyOn(fsPromises, "rename")
      .mockImplementationOnce(async () => {
        throw busyError;
      })
      .mockImplementation(originalRename);

    await writeFileAtomic(filePath, "with retries");

    expect(renameSpy).toHaveBeenCalledTimes(2);
    const contents = await readFile(filePath, "utf8");
    expect(contents).toBe("with retries");
  });

  it("writes synchronously with buffer data", () => {
    const filePath = path.join(tempDir, "sync.bin");

    writeFileAtomicSync(filePath, Buffer.from([1, 2, 3]), { mode: 0o600 });

    const contents = readFileSync(filePath);
    expect([...contents]).toEqual([1, 2, 3]);
    const stats = statSync(filePath);
    expect((stats.mode & 0o777).toString(8)).toBe("600");
  });

  it("propagates unrecoverable rename errors and cleans up temp files", async () => {
    const filePath = path.join(tempDir, "no-permission.txt");
    const error = Object.assign(new Error("permission"), { code: "EACCES" });
    const renameSpy = vi.spyOn(fsPromises, "rename").mockRejectedValueOnce(error);

    await expect(writeFileAtomic(filePath, "data")).rejects.toThrow("permission");
    expect(renameSpy).toHaveBeenCalledTimes(1);
    expect(await readdir(tempDir)).toEqual([]);
  });

  it("gives up after ten attempts and removes the temporary file", async () => {
    const error = Object.assign(new Error("locked"), { code: "EPERM" });
    const rename = vi.spyOn(fsPromises, "rename").mockRejectedValue(error);
    await expect(writeFileAtomic(path.join(tempDir, "locked"), "data")).rejects.toBe(error);
    expect(rename).toHaveBeenCalledTimes(10);
    expect(await readdir(tempDir)).toEqual([]);
  });

  it("cleans up temp file when write fails", async () => {
    const filePath = path.join(tempDir, "fail.txt");
    const writeSpy = vi.spyOn(fsPromises, "writeFile").mockRejectedValue(new Error("disk full"));
    const tmpFiles: string[] = [];

    await expect(
      writeFileAtomic(filePath, "data", {
        tmpfileCreated: (tmpfile) => tmpFiles.push(tmpfile),
      }),
    ).rejects.toThrow("disk full");

    expect(tmpFiles).toHaveLength(1);
    await expect(readFile(tmpFiles[0], "utf8")).rejects.toThrow();
    expect(writeSpy).toHaveBeenCalled();
  });
});
