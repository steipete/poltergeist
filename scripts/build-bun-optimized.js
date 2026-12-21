#!/usr/bin/env bun
import { $ } from "bun";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildArgs, distDir, formatBytes, projectRoot, targets } from "./bun-build-utils.js";

async function buildOptimizedBinary(platform = null) {
  const outputName = platform ? `poltergeist-${platform}` : "poltergeist";
  const outputPath = join(distDir, outputName);

  console.log(`🚀 Building highly optimized ${outputName}...`);

  const buildCommand = ["bun", ...buildArgs("src/cli.ts", outputPath, platform || "bun-darwin-arm64")];
  const env = {
    ...process.env,
    BUN_JSC_forceRAMSize: "2147483648", // 2GB for better performance
    BUN_JSC_useJIT: "1",
    BUN_JSC_useBBQJIT: "1",
    BUN_JSC_useDFGJIT: "1",
    BUN_JSC_useFTLJIT: "1",
    BUN_JSC_useOMGJIT: "1",
    BUN_JSC_useConcurrentJIT: "1",
    BUN_JSC_jitPolicyScale: "0.0", // Most aggressive JIT compilation

    BUN_DISABLE_TRANSPILER_CACHE: "0",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(projectRoot, ".bun-cache"),
  };

  try {
    await $`${buildCommand}`.env(env);
    const bytes = statSync(outputPath).size;
    const size = formatBytes(bytes);

    if (!platform?.includes("windows")) {
      try {
        await $`strip -S ${outputPath}`;
        const strippedSize = formatBytes(statSync(outputPath).size);
        console.log(`📦 Stripped debug symbols: ${size} → ${strippedSize}`);
      } catch {
        /* Stripping is optional when the host lacks the target toolchain. */
      }

      await $`chmod +x ${outputPath}`;
    }

    const version = await $`${outputPath} --version`.text();
    console.log(`✅ Built ${outputName} (${size}) - v${version.trim()}`);

    return outputPath;
  } catch (error) {
    console.error(`❌ Failed to build ${outputName}:`, error.message);
    throw error;
  }
}

async function runBenchmark(binaryPath) {
  console.log("\n📊 Running startup benchmark...");

  const iterations = 10;
  const times = [];

  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await $`${binaryPath} --version`.quiet();
    const end = performance.now();
    times.push(end - start);
  }

  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const min = Math.min(...times);
  const max = Math.max(...times);

  console.log(`  Average: ${avg.toFixed(2)}ms`);
  console.log(`  Min: ${min.toFixed(2)}ms`);
  console.log(`  Max: ${max.toFixed(2)}ms`);
}

async function buildAll() {
  console.log("🔨 Poltergeist Ultra-Optimized Bun Builder");
  console.log("==========================================\n");

  const nativeBinary = await buildOptimizedBinary();

  if (process.argv.includes("--benchmark")) {
    await runBenchmark(nativeBinary);
  }

  if (process.argv.includes("--all")) {
    for (const platform of targets) {
      if (platform.includes(process.platform)) continue; // Skip current platform
      try {
        await buildOptimizedBinary(platform);
      } catch (error) {
        console.warn(`⚠️ Skipping ${platform}: ${error.message}`);
      }
    }
  }

  console.log("\n✨ Build complete!");
  console.log(`📁 Optimized binaries: ${distDir}`);

  console.log("\n📖 Usage:");
  console.log(`   ${distDir}/poltergeist [options]`);
  console.log("\n🏃 Run directly:");
  console.log(`   ${nativeBinary} --help`);
}

buildAll().catch((error) => {
  console.error("Build failed:", error);
  process.exit(1);
});
