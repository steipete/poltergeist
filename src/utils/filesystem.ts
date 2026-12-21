import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, posix, win32 } from "path";
import { DEFAULT_LOG_CHANNEL, sanitizeLogChannel } from "./log-channels.js";

export class FileSystemUtils {
  /**
   * Get the default state directory path (cross-platform)
   */
  public static getStateDirectory(): string {
    const windowsTemp =
      process.env.TEMP ?? process.env.TMP ?? (process.platform === "win32" ? tmpdir() : undefined);
    const dir =
      process.env.POLTERGEIST_STATE_DIR ||
      // Explicit per-OS default to avoid per-process TMPDIR splits on macOS/Linux.
      (process.platform === "win32"
        ? join(windowsTemp ?? tmpdir(), "Poltergeist", "state")
        : "/tmp/poltergeist");
    if (!existsSync(dir)) {
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        // Best-effort: if creation fails (permissions), fall back to returning the path.
      }
    }
    return dir;
  }

  /**
   * Generate unique state filename using project name + path hash + target
   * Format: {projectName}-{pathHash}-{targetName}.state
   * Path hash prevents collisions between projects with same name
   */
  public static generateStateFileName(projectRoot: string, targetName: string): string {
    return `${FileSystemUtils.targetFileStem(projectRoot, targetName)}.state`;
  }

  // State and logs use eight hash digits. Pause files have a separate six-digit contract.
  private static targetFileStem(projectRoot: string, targetName: string): string {
    const projectName = projectRoot.split(/[/\\]/).pop() || "unknown";
    const projectHash = createHash("sha256").update(projectRoot).digest("hex").substring(0, 8);
    return `${projectName}-${projectHash}-${targetName}`;
  }

  /**
   * Get full path to state file for a target
   */
  public static getStateFilePath(projectRoot: string, targetName: string): string {
    const fileName = FileSystemUtils.generateStateFileName(projectRoot, targetName);
    return join(FileSystemUtils.getStateDirectory(), fileName);
  }

  /**
   * Generate build log file name with project context
   * Uses same naming convention as state files for consistency
   */
  public static generateLogFileName(
    projectRoot: string,
    targetName: string,
    channel: string = DEFAULT_LOG_CHANNEL,
  ): string {
    const stem = FileSystemUtils.targetFileStem(projectRoot, targetName);
    const name = sanitizeLogChannel(channel);
    return name === DEFAULT_LOG_CHANNEL ? `${stem}.log` : `${stem}-${name}.log`;
  }

  /**
   * Get full path to build log file for a target
   */
  public static getLogFilePath(
    projectRoot: string,
    targetName: string,
    channel: string = DEFAULT_LOG_CHANNEL,
  ): string {
    const fileName = FileSystemUtils.generateLogFileName(projectRoot, targetName, channel);
    return join(FileSystemUtils.getStateDirectory(), fileName);
  }

  /**
   * Pause flag lives alongside state/log files so panel/daemon/CLI can flip it quickly.
   */
  public static getPauseFilePath(projectRoot: string): string {
    const fileName = `${projectRoot.split(/[/\\]/).pop() || "project"}-${FileSystemUtils.projectHash(
      projectRoot,
    )}.paused`;
    return join(FileSystemUtils.getStateDirectory(), fileName);
  }

  public static readPauseFlag(projectRoot: string): boolean {
    const pauseFile = FileSystemUtils.getPauseFilePath(projectRoot);
    return existsSync(pauseFile);
  }

  public static writePauseFlag(projectRoot: string, paused: boolean): void {
    const pauseFile = FileSystemUtils.getPauseFilePath(projectRoot);
    if (paused) {
      writeFileSync(pauseFile, "paused", "utf-8");
    } else {
      try {
        unlinkSync(pauseFile);
      } catch {
        // ignore if missing
      }
    }
  }

  public static projectHash(projectRoot: string): string {
    return createHash("sha256").update(projectRoot).digest("hex").substring(0, 6);
  }

  /**
   * Safely read a JSON file with error handling
   */
  public static readJsonFile<T>(filePath: string): T | null {
    try {
      return FileSystemUtils.readJsonFileStrict<T>(filePath);
    } catch {
      return null;
    }
  }

  /**
   * Read a JSON file and throw on parse errors (for distinguishing corruption from missing files)
   */
  public static readJsonFileStrict<T>(filePath: string): T | null {
    if (!existsSync(filePath)) {
      return null;
    }
    const content = readFileSync(filePath, "utf-8");
    return JSON.parse(content) as T;
  }

  /**
   * Write JSON and report whether the write succeeded.
   */
  public static writeJsonFile<T>(filePath: string, data: T): boolean {
    try {
      const content = JSON.stringify(data, null, 2);
      writeFileSync(filePath, content, "utf-8");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Find a file by walking up the directory tree.
   * The filesystem root is not searched. UNC and `\\?\` walks stop when
   * the parent path does not change.
   * @param fileName File name to search for
   * @param startDir Starting directory (defaults to the current working directory)
   * @returns Full path to the file, or null when it is not found
   */
  public static findFileUpTree(fileName: string, startDir: string = process.cwd()): string | null {
    const pathApi = process.platform === "win32" ? win32 : posix;
    return FileSystemUtils.walkForFile(fileName, startDir, pathApi, existsSync);
  }

  // Config-walk tests call this with path.win32. The public method stays two arguments.
  private static walkForFile(
    fileName: string,
    startDir: string,
    pathApi: typeof win32,
    exists: (candidate: string) => boolean,
  ): string | null {
    let currentDir = pathApi.resolve(startDir);
    const root =
      pathApi.sep === "\\"
        ? pathApi.resolve(currentDir.split(pathApi.sep)[0] + pathApi.sep)
        : pathApi.resolve("/");

    while (currentDir !== root) {
      const filePath = pathApi.resolve(currentDir, fileName);
      if (exists(filePath)) {
        return filePath;
      }

      const parent = pathApi.dirname(currentDir);
      // UNC and \\?\ paths repeat dirname before the drive root comparison matches.
      if (parent === currentDir) {
        return null;
      }
      currentDir = parent;
    }

    return null;
  }

  /**
   * Get project root directory containing the configuration file
   */
  public static findProjectRoot(startDir: string = process.cwd()): string | null {
    const configPath = FileSystemUtils.findFileUpTree("poltergeist.config.json", startDir);
    return configPath ? dirname(configPath) : null;
  }
}
