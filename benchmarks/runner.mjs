import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, URLSearchParams } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { ensureBenchmarkFixturesLinked } from './setup.mjs';

const execFileAsync = promisify(execFile);
const benchmarksDir = import.meta.dirname;
const repoRoot = path.resolve(benchmarksDir, '..');

function parseArgs(argv) {
  const args = {
    only: null,
    category: 'all',
    smoke: argv.includes('--smoke'),
    writeBaseline: argv.includes('--write-baseline'),
  };
  const onlyIdx = argv.indexOf('--only');
  if (onlyIdx !== -1 && argv[onlyIdx + 1]) {
    args.only = argv[onlyIdx + 1];
  }
  const catIdx = argv.indexOf('--category');
  if (catIdx !== -1 && argv[catIdx + 1]) {
    args.category = argv[catIdx + 1];
  }
  return args;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round(sorted[idx]);
}

function summarize(values) {
  if (values.length === 0) {
    return { count: 0, p50: null, p95: null, min: null, max: null, samples: [] };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: values.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
    samples: values.map((v) => round(v)),
  };
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function sampleProcessRssBytes(pid) {
  if (!pid || process.platform === 'win32') return null;
  try {
    const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', String(pid)]);
    const kb = Number.parseInt(stdout.trim(), 10);
    return Number.isFinite(kb) ? kb * 1024 : null;
  } catch {
    return null;
  }
}

async function killChildAndWait(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function waitForReady(url, expectedSubstring, timeoutMs = 20000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === 200) {
        const text = await res.text();
        if (text.includes(expectedSubstring)) {
          return performance.now();
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function runCommand(cmd, args, cwd, env = {}) {
  const start = performance.now();
  await execFileAsync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    maxBuffer: 10 * 1024 * 1024,
  });
  return performance.now() - start;
}

async function cleanDirs(baseDir, relDirs) {
  for (const rel of relDirs) {
    await rm(path.join(baseDir, rel), { recursive: true, force: true, maxRetries: 3 });
  }
}

function getFrameworks() {
  const frankenkitBin = path.join(repoRoot, 'packages/frankenkit-cli/bin/frankenkit.js');
  const benchBin = path.join(benchmarksDir, 'node_modules/.bin');

  return [
    {
      id: 'frankenkit',
      name: 'FrankenKit (ssr: true)',
      dir: path.join(benchmarksDir, 'fixtures/frankenkit'),
      hmrFile: path.join(benchmarksDir, 'fixtures/frankenkit/app/routes/index.tsx'),
      cleanOnCold: ['dist', 'node_modules/.vite', '.frankenkit'],
      supportsNativeFormPost: true,
      devCmd: (port) => ({
        cmd: 'node',
        args: [frankenkitBin, 'dev', '--host', '127.0.0.1', '--port', String(port)],
        env: {},
      }),
      buildFn: async (dir) => {
        const start = performance.now();
        await execFileAsync('node', [frankenkitBin, 'typegen', '--root', dir], { cwd: dir });
        await execFileAsync('node', [frankenkitBin, 'build', '--root', dir], { cwd: dir });
        return performance.now() - start;
      },
      startCmd: (port) => ({
        cmd: 'node',
        args: [frankenkitBin, 'start', '--port', String(port)],
        env: {},
      }),
      clientOutDir: 'dist/client',
      notes: 'Uses FrankenKit M8.2 in-memory Rolldown diagnostics for bundle payload.',
    },
    {
      id: 'react-router',
      name: 'React Router v7 (Vite SSR)',
      dir: path.join(benchmarksDir, 'fixtures/react-router'),
      hmrFile: path.join(benchmarksDir, 'fixtures/react-router/app/routes/home.tsx'),
      cleanOnCold: ['build', 'node_modules/.vite', '.react-router'],
      supportsNativeFormPost: true,
      devCmd: (port) => ({
        cmd: path.join(benchBin, 'react-router'),
        args: ['dev', '--host', '127.0.0.1', '--port', String(port)],
        env: {},
      }),
      buildFn: async (dir) => runCommand(path.join(benchBin, 'react-router'), ['build'], dir),
      startCmd: (port) => ({
        cmd: path.join(benchBin, 'react-router-serve'),
        args: ['build/server/index.js'],
        env: { PORT: String(port), HOST: '127.0.0.1' },
      }),
      clientOutDir: 'build/client',
      notes: 'Standard React Router v7 framework mode with Vite SSR.',
    },
    {
      id: 'tanstack-start',
      name: 'TanStack Start (Vite)',
      dir: path.join(benchmarksDir, 'fixtures/tanstack-start'),
      hmrFile: path.join(benchmarksDir, 'fixtures/tanstack-start/src/routes/index.tsx'),
      cleanOnCold: ['dist', 'node_modules/.vite', '.tanstack'],
      supportsNativeFormPost: false,
      devCmd: (port) => ({
        cmd: path.join(benchBin, 'vite'),
        args: ['dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
        env: {},
      }),
      buildFn: async (dir) => runCommand(path.join(benchBin, 'vite'), ['build'], dir),
      startCmd: (port) => ({
        cmd: 'node',
        args: ['server.mjs', '--port', String(port)],
        env: {},
      }),
      clientOutDir: 'dist/client',
      notes:
        'Uses createServerFn POST RPC rather than native HTML form POST to /contact; served in production via a minimal Node HTTP adapter wrapping dist/server/server.js fetch().',
    },
    {
      id: 'vite-minimal',
      name: 'Minimal Vite 8 + React 19 SSR',
      dir: path.join(benchmarksDir, 'fixtures/vite-minimal'),
      hmrFile: path.join(benchmarksDir, 'fixtures/vite-minimal/src/App.tsx'),
      cleanOnCold: ['dist', 'node_modules/.vite'],
      supportsNativeFormPost: true,
      devCmd: (port) => ({
        cmd: 'node',
        args: ['server.mjs', '--dev', '--port', String(port)],
        env: {},
      }),
      buildFn: async (dir) => {
        const start = performance.now();
        await execFileAsync(path.join(benchBin, 'vite'), ['build', '--outDir', 'dist/client'], {
          cwd: dir,
        });
        await execFileAsync(
          path.join(benchBin, 'vite'),
          ['build', '--ssr', 'src/entry-server.tsx', '--outDir', 'dist/server'],
          { cwd: dir },
        );
        return performance.now() - start;
      },
      startCmd: (port) => ({
        cmd: 'node',
        args: ['server.mjs', '--port', String(port)],
        env: {},
      }),
      clientOutDir: 'dist/client',
      notes:
        'Minimal Vite 8 + React 19 renderToPipeableStream baseline without file-based router abstraction.',
    },
  ];
}

async function measureDevStartup(fw, count) {
  const cold = [];
  const warm = [];
  const failures = [];

  for (const mode of ['cold', 'warm']) {
    for (let i = 0; i < count; i++) {
      if (mode === 'cold') {
        await cleanDirs(fw.dir, fw.cleanOnCold);
      } else if (i === 0) {
        // Ensure warm cache exists before warm trials
        const warmPort = await getFreePort();
        const spec = fw.devCmd(warmPort);
        const child = spawn(spec.cmd, spec.args, {
          cwd: fw.dir,
          env: { ...process.env, ...spec.env },
          stdio: 'ignore',
        });
        try {
          await waitForReady(`http://127.0.0.1:${String(warmPort)}/`, 'Benchmark Home');
        } finally {
          await killChildAndWait(child);
        }
      }

      const port = await getFreePort();
      const spec = fw.devCmd(port);
      const t0 = performance.now();
      const child = spawn(spec.cmd, spec.args, {
        cwd: fw.dir,
        env: { ...process.env, ...spec.env },
        stdio: 'ignore',
      });
      try {
        const readyAt = await waitForReady(`http://127.0.0.1:${String(port)}/`, 'Benchmark Home');
        const elapsed = readyAt - t0;
        if (mode === 'cold') cold.push(elapsed);
        else warm.push(elapsed);
      } catch (err) {
        failures.push(
          `${mode} #${String(i + 1)}: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        await killChildAndWait(child);
      }
    }
  }

  return { cold: summarize(cold), warm: summarize(warm), failures };
}

async function measureHmr(fw, count) {
  const original = await readFile(fw.hmrFile, 'utf8');
  const port = await getFreePort();
  const spec = fw.devCmd(port);
  const child = spawn(spec.cmd, spec.args, {
    cwd: fw.dir,
    env: { ...process.env, ...spec.env },
    stdio: 'ignore',
  });

  const totalSamples = [];
  const propagationSamples = [];
  const failures = [];

  try {
    await waitForReady(`http://127.0.0.1:${String(port)}/`, 'hmr-marker:v0');

    // Warmup edit + restore
    const warmupContent = original.replaceAll('hmr-marker:v0', 'hmr-marker:warmup');
    await writeFile(fw.hmrFile, warmupContent, 'utf8');
    await waitForReady(`http://127.0.0.1:${String(port)}/`, 'hmr-marker:warmup');
    await writeFile(fw.hmrFile, original, 'utf8');
    await waitForReady(`http://127.0.0.1:${String(port)}/`, 'hmr-marker:v0');

    for (let i = 1; i <= count; i++) {
      const marker = `hmr-marker:v${String(i)}`;
      const updated = original.replaceAll('hmr-marker:v0', marker);
      const tWriteStart = performance.now();
      await writeFile(fw.hmrFile, updated, 'utf8');
      const tWriteDone = performance.now();
      try {
        const tObserved = await waitForReady(`http://127.0.0.1:${String(port)}/`, marker, 10000);
        totalSamples.push(tObserved - tWriteStart);
        propagationSamples.push(tObserved - tWriteDone);
      } catch (err) {
        failures.push(`sample #${String(i)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    await writeFile(fw.hmrFile, original, 'utf8');
    await killChildAndWait(child);
  }

  return {
    totalMs: summarize(totalSamples),
    propagationMs: summarize(propagationSamples),
    failures,
  };
}

async function measureBuild(fw, count) {
  const cold = [];
  const warm = [];
  const failures = [];

  for (const mode of ['cold', 'warm']) {
    for (let i = 0; i < count; i++) {
      if (mode === 'cold') {
        await cleanDirs(fw.dir, fw.cleanOnCold);
      } else if (i === 0) {
        await fw.buildFn(fw.dir);
      }
      try {
        const elapsed = await fw.buildFn(fw.dir);
        if (mode === 'cold') cold.push(elapsed);
        else warm.push(elapsed);
      } catch (err) {
        failures.push(
          `${mode} #${String(i + 1)}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  return { cold: summarize(cold), warm: summarize(warm), failures };
}

async function verifyParity(fw, baseUrl) {
  const homeRes = await fetch(`${baseUrl}/`);
  const homeHtml = await homeRes.text();
  if (homeRes.status !== 200 || !homeHtml.includes('Benchmark Home')) {
    throw new Error(`Parity check failed on GET /: status=${String(homeRes.status)}`);
  }

  const userRes = await fetch(`${baseUrl}/users/42`);
  const userHtml = await userRes.text();
  if (userRes.status !== 200 || !userHtml.includes('User 42') || !userHtml.includes('engineer')) {
    throw new Error(`Parity check failed on GET /users/42: status=${String(userRes.status)}`);
  }

  let contactParity = 'verified';
  if (fw.supportsNativeFormPost) {
    const badRes = await fetch(`${baseUrl}/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
      },
      body: new URLSearchParams({ name: '', message: '' }).toString(),
    });
    const badHtml = await badRes.text();
    if (badRes.status !== 422 || !badHtml.includes('Name and message are required.')) {
      throw new Error(
        `Parity check failed on invalid POST /contact: status=${String(badRes.status)}`,
      );
    }

    const okRes = await fetch(`${baseUrl}/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
      },
      body: new URLSearchParams({ name: 'Ada', message: 'Hello' }).toString(),
    });
    const okHtml = await okRes.text();
    if (okRes.status !== 200 || !okHtml.includes('Submitted by') || !okHtml.includes('Ada')) {
      throw new Error(`Parity check failed on valid POST /contact: status=${String(okRes.status)}`);
    }
  } else {
    contactParity = 'skipped-native-post (uses createServerFn RPC)';
  }

  return contactParity;
}

async function runLoadWindow(baseUrl, durationMs, concurrency = 16) {
  const latencies = [];
  const statusCounts = {};
  let failedRequests = 0;
  const routes = ['/', '/users/42'];
  const endAt = performance.now() + durationMs;

  async function worker(workerId) {
    let idx = workerId;
    while (performance.now() < endAt) {
      const target = `${baseUrl}${routes[idx % routes.length]}`;
      idx++;
      const t0 = performance.now();
      try {
        const res = await fetch(target);
        await res.arrayBuffer();
        latencies.push(performance.now() - t0);
        const key = String(res.status);
        statusCounts[key] = (statusCounts[key] ?? 0) + 1;
        if (res.status >= 400) failedRequests++;
      } catch {
        failedRequests++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const actualSec = durationMs / 1000;
  return {
    rps: round(latencies.length / actualSec),
    totalRequests: latencies.length,
    failedRequests,
    statusDistribution: statusCounts,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
    },
  };
}

async function measureSsrAndMemory(fw, { warmupMs, loadMs, trials }) {
  // Ensure fresh production build before starting server
  await fw.buildFn(fw.dir);

  const trialResults = [];
  const idleRssSamples = [];
  const peakRssSamples = [];
  const failures = [];
  let contactParity = 'unknown';

  for (let t = 0; t < trials; t++) {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const spec = fw.startCmd(port);
    const child = spawn(spec.cmd, spec.args, {
      cwd: fw.dir,
      env: { ...process.env, ...spec.env },
      stdio: 'ignore',
    });

    try {
      await waitForReady(`${baseUrl}/`, 'Benchmark Home');
      contactParity = await verifyParity(fw, baseUrl);
      const idleRss = await sampleProcessRssBytes(child.pid);
      if (idleRss !== null) idleRssSamples.push(idleRss);

      await runLoadWindow(baseUrl, warmupMs, 8);
      const load = await runLoadWindow(baseUrl, loadMs, 16);
      const postRss = await sampleProcessRssBytes(child.pid);
      if (postRss !== null) peakRssSamples.push(Math.max(idleRss ?? 0, postRss));

      trialResults.push(load);
    } catch (err) {
      const msg = `trial #${String(t + 1)}: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(`    [warn] ${fw.id} ssr ${msg}`);
      failures.push(msg);
    } finally {
      await killChildAndWait(child);
    }
  }

  return {
    contactParity,
    trials: trialResults,
    rps: summarize(trialResults.map((r) => r.rps)),
    p50LatencyMs: summarize(trialResults.map((r) => r.latencyMs.p50 ?? 0)),
    p95LatencyMs: summarize(trialResults.map((r) => r.latencyMs.p95 ?? 0)),
    memoryProcessRssBytes: {
      scope: 'single-child-process-rss',
      idle: summarize(idleRssSamples),
      peak: summarize(peakRssSamples),
    },
    failures,
  };
}

async function collectFilesRecursive(dir, base = dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFilesRecursive(full, base)));
    } else {
      results.push({ rel: path.relative(base, full).split(path.sep).join('/'), full });
    }
  }
  return results;
}

async function measurePayload(fw) {
  if (fw.id === 'frankenkit') {
    const { buildProject } = await import(
      pathToFileURL(path.join(repoRoot, 'packages/frankenkit-vite/dist/index.js')).href
    );
    const result = await buildProject({ root: fw.dir, diagnostics: true, logLevel: 'silent' });
    const d = result.diagnostics;
    return {
      method: 'frankenkit-m8.2-diagnostics',
      initialEntry: d.initialEntry.sizes,
      shared: d.shared.sizes,
      lazy: d.lazy.sizes,
      uniqueClientAssets: d.totals.uniqueClientAssets.sizes,
      routes: d.routes.map((r) => ({
        path: r.path,
        exclusive: r.exclusive.sizes,
        reachableEager: r.reachableEager.sizes,
        lazy: r.lazy.sizes,
      })),
    };
  }

  await fw.buildFn(fw.dir);
  const clientDir = path.join(fw.dir, fw.clientOutDir);
  const allFiles = await collectFilesRecursive(clientDir);
  let rawBytes = 0;
  let gzipBytes = 0;
  let brotliBytes = 0;
  const assetSizes = new Map();

  for (const file of allFiles) {
    if (!file.rel.endsWith('.js') && !file.rel.endsWith('.css')) continue;
    const buf = await readFile(file.full);
    const sizes = {
      rawBytes: buf.byteLength,
      gzipBytes: gzipSync(buf).byteLength,
      brotliBytes: brotliCompressSync(buf).byteLength,
    };
    assetSizes.set(file.rel, sizes);
    rawBytes += sizes.rawBytes;
    gzipBytes += sizes.gzipBytes;
    brotliBytes += sizes.brotliBytes;
  }

  let initialEntry = null;
  const manifestPath = path.join(clientDir, '.vite/manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const entryKeys = Object.keys(manifest).filter((k) => manifest[k]?.isEntry);
    const visited = new Set();
    const collected = new Set();
    const queue = [...entryKeys];
    while (queue.length > 0) {
      const key = queue.shift();
      if (!key || visited.has(key)) continue;
      visited.add(key);
      const item = manifest[key];
      if (!item) continue;
      if (item.file && assetSizes.has(item.file)) collected.add(item.file);
      for (const css of item.css ?? []) {
        if (assetSizes.has(css)) collected.add(css);
      }
      for (const imp of item.imports ?? []) queue.push(imp);
    }
    initialEntry = { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 };
    for (const file of collected) {
      const s = assetSizes.get(file);
      initialEntry.rawBytes += s.rawBytes;
      initialEntry.gzipBytes += s.gzipBytes;
      initialEntry.brotliBytes += s.brotliBytes;
    }
  }

  return {
    method: existsSync(manifestPath)
      ? 'emitted-client-assets-and-vite-manifest'
      : 'emitted-client-assets',
    initialEntry,
    uniqueClientAssets: { rawBytes, gzipBytes, brotliBytes },
  };
}

function formatMd(report) {
  const lines = [];
  lines.push('# FrankenKit M8 Performance Baseline');
  lines.push('');
  lines.push(
    '> **Environment Notice**: Performance timing, throughput, and memory figures are hardware- and OS-specific informational measurements collected sequentially on a single machine. They should not be interpreted as universal framework rankings.',
  );
  lines.push('');
  lines.push(`- **Generated At**: ${report.generatedAt}`);
  lines.push(`- **Mode**: ${report.smoke ? 'smoke' : 'full'}`);
  lines.push(
    `- **OS / Arch**: ${report.environment.platform} ${report.environment.release} (${report.environment.arch})`,
  );
  lines.push(
    `- **CPU**: ${report.environment.cpuModel} (${String(report.environment.cpuCount)} cores)`,
  );
  lines.push(
    `- **Runtime**: Node \`${report.environment.versions.node}\`, zlib \`${report.environment.versions.zlib}\`, brotli \`${report.environment.versions.brotli}\``,
  );
  lines.push('');
  lines.push('## Framework Versions');
  lines.push('');
  for (const [k, v] of Object.entries(report.environment.packages)) {
    lines.push(`- \`${k}\`: \`${v}\``);
  }
  lines.push('');
  lines.push('## Results Summary');
  lines.push('');
  lines.push(
    '| Framework | Dev Cold p50 (ms) | Dev Warm p50 (ms) | HMR Total p50 (ms) | Build Cold p50 (ms) | Build Warm p50 (ms) | SSR RPS p50 | SSR p95 Latency (ms) | Unique Client JS+CSS (gzip B) |',
  );
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const fw of report.results) {
    lines.push(
      `| ${fw.name} | ${String(fw.startup?.cold?.p50 ?? 'n/a')} | ${String(fw.startup?.warm?.p50 ?? 'n/a')} | ${String(fw.hmr?.totalMs?.p50 ?? 'n/a')} | ${String(fw.build?.cold?.p50 ?? 'n/a')} | ${String(fw.build?.warm?.p50 ?? 'n/a')} | ${String(fw.ssr?.rps?.p50 ?? 'n/a')} | ${String(fw.ssr?.p95LatencyMs?.p50 ?? 'n/a')} | ${String(fw.payload?.uniqueClientAssets?.gzipBytes ?? 'n/a')} |`,
    );
  }
  lines.push('');
  lines.push('## Parity Differences & Methodology Notes');
  lines.push('');
  for (const fw of report.results) {
    lines.push(`- **${fw.name}**: ${fw.notes}`);
    const allFailures = [
      ...(fw.startup?.failures ?? []),
      ...(fw.hmr?.failures ?? []),
      ...(fw.build?.failures ?? []),
      ...(fw.ssr?.failures ?? []),
    ];
    if (allFailures.length > 0) {
      lines.push(`  - Failures: ${allFailures.join('; ')}`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await ensureBenchmarkFixturesLinked();

  const counts = args.smoke
    ? { startup: 1, hmr: 2, build: 1, warmupMs: 1000, loadMs: 2000, trials: 1 }
    : { startup: 5, hmr: 20, build: 5, warmupMs: 5000, loadMs: 15000, trials: 3 };

  const benchPkg = JSON.parse(await readFile(path.join(benchmarksDir, 'package.json'), 'utf8'));
  const frankenkitCorePkg = JSON.parse(
    await readFile(path.join(repoRoot, 'packages/frankenkit-core/package.json'), 'utf8'),
  );

  const allFrameworks = getFrameworks();
  const frameworks = args.only ? allFrameworks.filter((f) => f.id === args.only) : allFrameworks;

  if (frameworks.length === 0) {
    throw new Error(`Unknown --only framework "${String(args.only)}"`);
  }

  const results = [];
  for (const fw of frameworks) {
    console.log(`\n=== Benchmarking ${fw.name} ===`);
    const entry = { id: fw.id, name: fw.name, notes: fw.notes };

    if (args.category === 'all' || args.category === 'startup') {
      console.log(`  [startup] ${String(counts.startup)} cold + ${String(counts.startup)} warm...`);
      entry.startup = await measureDevStartup(fw, counts.startup);
    }
    if (args.category === 'all' || args.category === 'hmr') {
      console.log(`  [hmr] ${String(counts.hmr)} edits...`);
      entry.hmr = await measureHmr(fw, counts.hmr);
    }
    if (args.category === 'all' || args.category === 'build') {
      console.log(`  [build] ${String(counts.build)} cold + ${String(counts.build)} warm...`);
      entry.build = await measureBuild(fw, counts.build);
    }
    if (args.category === 'all' || args.category === 'ssr') {
      console.log(
        `  [ssr] ${String(counts.trials)} trials (${String(counts.warmupMs)}ms warmup + ${String(counts.loadMs)}ms load)...`,
      );
      entry.ssr = await measureSsrAndMemory(fw, counts);
    }
    if (args.category === 'all' || args.category === 'payload') {
      console.log('  [payload] measuring production client assets...');
      entry.payload = await measurePayload(fw);
    }

    results.push(entry);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    smoke: args.smoke,
    methodology: counts,
    environment: {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      cpuModel: os.cpus()[0]?.model ?? 'unknown',
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      versions: {
        node: process.versions.node,
        zlib: process.versions.zlib,
        brotli: process.versions.brotli,
      },
      packages: {
        frankenkit: frankenkitCorePkg.version,
        ...benchPkg.dependencies,
      },
    },
    results,
  };

  if (args.writeBaseline) {
    const outDir = path.join(repoRoot, 'docs/benchmarks');
    await mkdir(outDir, { recursive: true });
    await writeFile(
      path.join(outDir, 'm8-baseline.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      'utf8',
    );
    await writeFile(path.join(outDir, 'm8-baseline.md'), formatMd(report), 'utf8');
    console.log('\nWrote docs/benchmarks/m8-baseline.json and docs/benchmarks/m8-baseline.md');
  } else {
    console.log(`\nSmoke/benchmark summary:\n${formatMd(report)}`);
  }
}

await main();
