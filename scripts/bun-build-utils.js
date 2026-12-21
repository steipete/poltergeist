import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const projectRoot = join(import.meta.dir, "..");
export const distDir = join(projectRoot, "dist-bun");
export const targets = [
  "bun-darwin-x64",
  "bun-darwin-arm64",
  "bun-linux-x64",
  "bun-linux-arm64",
  "bun-windows-x64",
];

export function buildArgs(entry, outputPath, target) {
  mkdirSync(distDir, { recursive: true });
  const args = ["build", join(projectRoot, entry), "--compile", "--outfile", outputPath, "--minify"];
  if (target) args.push("--target", target);
  return args;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1048576).toFixed(1)}MB`;
}
