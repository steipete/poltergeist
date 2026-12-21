import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..');
const cliPath = path.join(repoRoot, 'dist', 'cli.js');

type ExampleResult = {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
};

type Example = {
  name: string;
  directory: string;
  source: string;
  marker: string;
  output: string;
  target: string;
};

const examples: Example[] = [
  {
    name: 'C Hello',
    directory: 'c-hello',
    source: 'main.c',
    marker: 'Hello from C!',
    output: 'hello',
    target: 'hello',
  },
  {
    name: 'Node TypeScript',
    directory: 'node-typescript',
    source: 'src/index.ts',
    marker: 'Hello from TypeScript!',
    output: 'dist/index.js',
    target: 'dev',
  },
  {
    name: 'Python Simple',
    directory: 'python-simple',
    source: 'tests/test_calculator.py',
    marker: 'test_add',
    output: 'test-results.txt',
    target: 'tests',
  },
  {
    name: 'Go CLI',
    directory: 'go-cli',
    source: 'internal/messages/messages.go',
    marker: 'Hello from Go!',
    output: 'dist/bin/greeter',
    target: 'greeter',
  },
  {
    name: 'CMake Library',
    directory: 'cmake-library',
    source: 'test/test_math.c',
    marker: 'Testing MathLib',
    output: 'build/test_mathlib',
    target: 'test_mathlib',
  },
];

async function verifyRebuild(example: Example, cwd: string, log: (message: string) => void) {
  const child = spawn(process.execPath, [cliPath, 'haunt', '--foreground'], {
    cwd,
    env: { ...process.env, POLTERGEIST_DEBUG_CLEAN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let failure: Error | undefined;
  child.on('error', (error) => { failure = error; });
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (text: string) => {
      output = (output + text).slice(-65536);
      process.stdout.write(text);
    });
  }
  async function waitFor(message: string) {
    const deadline = Date.now() + 90_000;
    while (!output.includes(message)) {
      if (failure) throw failure;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Daemon exited before "${message}"`);
      }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for "${message}"`);
      await sleep(100);
    }
  }

  let verified = false;
  try {
    log('Waiting for initial build to settle');
    await waitFor('is now watching for changes');
    const source = path.join(cwd, example.source);
    const original = await readFile(source, 'utf8');
    if (!original.includes(example.marker)) throw new Error(`Missing fixture marker in ${source}`);

    log('Triggering rebuild');
    // A fresh marker also distinguishes a successful rebuild from a stale initial artifact.
    const expected = `${example.marker}_rebuilt_${Date.now()}`;
    output = '';
    const cmake = example.directory === 'cmake-library';
    if (cmake) {
      const library = path.join(cwd, 'src/math_ops.c');
      const contents = await readFile(library, 'utf8');
      await writeFile(library, contents.replace('return a + b;', 'return a + b + 1;'));
      await waitFor('Build completed for mathlib: success');
      output = '';
    }
    await writeFile(source, original.replace(example.marker, expected));
    await waitFor(`Build completed for ${example.target}: success`);


    log('Verifying build results');
    const artifact = path.join(cwd, example.output);
    let result: string;
    if (artifact.endsWith('.txt')) {
      result = await readFile(artifact, 'utf8');
      if (!result.trimEnd().endsWith('OK')) throw new Error(`Python tests failed: ${result}`);
    } else if (artifact.endsWith('.js')) {
      result = (await run(process.execPath, [artifact], { cwd })).stdout;
    } else {
      result = (await run(artifact, [], { cwd })).stdout;
    }
    if (!result.includes(expected)) throw new Error(`Rebuild missing ${expected}: ${result}`);
    const fixture = path.join(cwd, 'expected-output.txt');
    if (existsSync(fixture)) {
      const restored = result.replace(expected, example.marker);
      const baseline = await readFile(fixture, 'utf8');
      const expectedOutput = cmake ? baseline.replace('add(5, 3) = 8', 'add(5, 3) = 9') : baseline;
      for (const line of expectedOutput.trimEnd().split(/\r?\n/)) {
        if (!restored.includes(line)) throw new Error(`Expected "${line}" in ${result}`);
      }
    }
    verified = true;
  } finally {
    const signaled = child.kill('SIGINT');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    const code = await closed.finally(() => clearTimeout(timeout));
    if (verified && (!signaled || code !== 0)) {
      throw new Error(`Daemon shutdown failed: ${child.signalCode ?? code}`);
    }
  }
}

async function runExample(example: Example): Promise<ExampleResult> {
  const { name, directory } = example;
  const start = performance.now();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'poltergeist-example-'));
  const cwd = path.join(tempDir, directory);
  const log = (message: string) => console.log(`[${new Date().toISOString()}] ${name}: ${message}`);
  const result = (status: ExampleResult['status']) => ({
    name, status, durationMs: Math.round(performance.now() - start),
  });

  try {
    const cmake = directory === 'cmake-library';
    if (cmake) {
      try {
        await run('cmake', ['--version']);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        log('Skipping - cmake not found in PATH');
        return result('skipped');
      }
    }

    log('Cleaning up previous state');
    const ignored = new Set([
      'poltergeist.config.json', '.poltergeist.log', 'hello', 'test-results.txt', 'output.txt',
      'build', 'dist', 'node_modules', '__pycache__',
    ]);
    await cp(path.join(repoRoot, 'examples', directory), cwd, {
      recursive: true, filter: (file) => !ignored.has(path.basename(file)),
    });

    const args = ['init', cmake ? '--cmake' : '--auto'];
    log(`Initializing configuration: ${args.join(' ')}`);
    await run(process.execPath, [cliPath, ...args], { cwd });
    const config = await readFile(path.join(cwd, 'poltergeist.config.json'), 'utf8');
    if (/"useDefaultExclusions"\s*:\s*true/.test(config)) {
      throw new Error('Config contains default value: "useDefaultExclusions": true');
    }

    log('Installing dependencies (if needed)');
    if (existsSync(path.join(cwd, 'package.json'))) {
      await run('npm', ['ci', '--silent', '--no-fund', '--no-audit'], { cwd });
    }
    log('Starting Poltergeist daemon (foreground)');
    await verifyRebuild(example, cwd, log);
    const passed = result('passed');
    log(`Completed successfully in ${passed.durationMs}ms`);
    return passed;
  } catch (error) {
    console.error(`${name} failed:`, error instanceof Error ? error.message : error);
    const logPath = path.join(cwd, '.poltergeist.log');
    if (existsSync(logPath)) console.error(await readFile(logPath, 'utf8'));
    return result('failed');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function renderSummary(results: ExampleResult[]): string {
  const header = [
    '',
    'Example',
    'Status',
    'Duration (ms)',
  ];
  const rows = results.map((result) => [
    '',
    result.name,
    result.status.toUpperCase(),
    result.durationMs.toString(),
  ]);

  const table = [header, ...rows];
  const columnWidths = table[0].map((_, colIndex) =>
    Math.max(...table.map((row) => row[colIndex].length))
  );

  return table
    .map((row) =>
      row
        .map((cell, index) => cell.padEnd(columnWidths[index], ' '))
        .join(' | ')
    )
    .join('\n');
}

async function main() {
  console.log('=========================================');
  console.log('Poltergeist Example E2E Runner');
  console.log('=========================================');
  console.log('');

  const results: ExampleResult[] = [];
  for (const example of examples) {
    const result = await runExample(example);
    results.push(result);
    console.log('');
  }

  const summary = renderSummary(results);
  console.log(summary);

  const failed = results.filter((r) => r.status === 'failed');
  const skipped = results.filter((r) => r.status === 'skipped');

  if (failed.length > 0) {
    console.error('');
    console.error('Failures:');
    for (const failure of failed) {
      console.error(`- ${failure.name}`);
    }
    process.exitCode = 1;
  } else if (skipped.length > 0) {
    console.log('');
    console.log(
      `Examples succeeded with ${skipped.length} skipped: ${skipped
        .map((entry) => entry.name)
        .join(', ')}`
    );
  } else {
    console.log('');
    console.log('All examples passed ✅');
  }

  const reportPath = path.join(
    repoRoot,
    'docs',
    'test-e2e-report.json'
  );
  const report = {
    generatedAt: new Date().toISOString(),
    results,
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
}

await main();
