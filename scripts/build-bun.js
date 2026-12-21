#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildArgs, distDir, formatBytes, targets } from "./bun-build-utils.js";

function buildBinary(entry, outputName, target) {
  const outputPath = join(distDir, outputName);
  console.log(`🔨 Building ${outputName}...`);
  try {
    const result = spawnSync("bun", buildArgs(entry, outputPath, target), { stdio: "inherit" });
    if (result.status !== 0) {
      throw new Error(`Build failed with exit code ${result.status}`);
    }

    try {
      console.log(`✅ Built ${outputName} (${formatBytes(statSync(outputPath).size)})`);
    } catch {
      console.log(`✅ Built ${outputName}`);
    }
    if (!target?.includes("windows")) {
      spawnSync("chmod", ["+x", outputPath], { stdio: "inherit" });
    }

    return outputPath;
  } catch (error) {
    console.error(`❌ Failed to build ${outputName}:`, error.message);
    throw error;
  }
}

function buildAll() {
  console.log("🚀 Poltergeist Bun Binary Builder");
  console.log("==================================\n");

  console.log("📦 Building native optimized binaries...");
  console.log("⚠️  Skipping bytecode compilation due to compatibility issues");
  const nativeBinary = buildBinary("src/cli.ts", "poltergeist");

  console.log("\n📦 Building polter wrapper binary...");
  const polterBinary = buildBinary("scripts/polter-bun.ts", "polter");

  if (process.argv.includes("--all-platforms")) {
    console.log("\n📦 Building cross-platform binaries...");

    for (const target of targets) {
      try {
        buildBinary("src/cli.ts", `poltergeist-${target}`, target);
      } catch (error) {
        console.warn(`⚠️ Skipping ${target}: ${error.message}`);
      }
    }
  }

  if (process.argv.includes("--debug")) {
    console.log("\n🐛 Building debug binary without bytecode...");
    buildBinary("src/cli.ts", "poltergeist-debug");
  }

  console.log("\n✨ Build complete!");
  console.log(`📁 Binaries location: ${distDir}`);

  if (process.argv.includes("--test")) {
    console.log("\n🧪 Testing native binaries...");
    for (const [name, binary] of [["poltergeist", nativeBinary], ["polter", polterBinary]]) {
      const result = spawnSync(binary, ["--version"], { encoding: "utf8" });
      if (result.status !== 0 || !result.stdout.trim()) {
        throw new Error(`${name} smoke test failed`);
      }
      console.log(`${name} version output: ${result.stdout.trim()}`);
    }
  }
}

process.env.BUN_JSC_forceRAMSize = "1073741824"; // 1GB RAM for JSC
process.env.BUN_JSC_useJIT = "1";
process.env.BUN_JSC_useBBQJIT = "1";
process.env.BUN_JSC_useDFGJIT = "1";
process.env.BUN_JSC_useFTLJIT = "1";

try {
  buildAll();
} catch (error) {
  console.error("Build failed:", error);
  process.exit(1);
}
