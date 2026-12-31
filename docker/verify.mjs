import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..');
const imageTag = 'frankenkit-ssr-example:m85';
const containerName = `frankenkit-ssr-verify-${String(process.pid)}`;
const hostPort = 43971;
const baseUrl = `http://127.0.0.1:${String(hostPort)}`;

async function docker(args) {
  return execFileAsync('docker', args, {
    cwd: repoRoot,
    maxBuffer: 20 * 1024 * 1024,
  });
}

async function waitForHttpReady(url, expectedText, timeoutMs = 15000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === 200) {
        const text = await res.text();
        if (text.includes(expectedText)) {
          return text;
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for container HTTP readiness at ${url}`);
}

async function main() {
  console.log(`Building Docker image ${imageTag}...`);
  await docker(['build', '-f', 'docker/ssr.Dockerfile', '-t', imageTag, '.']);

  const { stdout: inspectRaw } = await docker(['image', 'inspect', imageTag]);
  const inspectData = JSON.parse(inspectRaw);
  const imageInfo = inspectData[0];
  const cmd = imageInfo?.Config?.Cmd ?? [];
  const envList = imageInfo?.Config?.Env ?? [];
  const stopSignal = imageInfo?.Config?.StopSignal;

  if (
    JSON.stringify(cmd) !==
    JSON.stringify(['node', '/opt/frankenkit-cli/bin/frankenkit.js', 'start'])
  ) {
    throw new Error(`Unexpected image Config.Cmd: ${JSON.stringify(cmd)}`);
  }
  for (const requiredEnv of ['NODE_ENV=production', 'HOST=0.0.0.0', 'PORT=3000']) {
    if (!envList.includes(requiredEnv)) {
      throw new Error(`Missing required image env "${requiredEnv}" in ${JSON.stringify(envList)}`);
    }
  }
  if (stopSignal !== 'SIGTERM') {
    throw new Error(`Expected Config.StopSignal === "SIGTERM", received ${String(stopSignal)}`);
  }
  console.log(
    `Image verified: size=${String(Math.round(imageInfo.Size / (1024 * 1024)))} MB, stopSignal=${stopSignal}`,
  );

  try {
    await docker([
      'run',
      '-d',
      '--name',
      containerName,
      '-p',
      `127.0.0.1:${String(hostPort)}:3000`,
      imageTag,
    ]);

    const homeHtml = await waitForHttpReady(`${baseUrl}/`, 'FrankenKit SSR');
    console.log('Verified GET / -> 200 SSR HTML');

    const { stdout: bootLogs } = await docker(['logs', containerName]);
    if (!bootLogs.includes('FrankenKit production server listening -> http://0.0.0.0:3000/')) {
      throw new Error(`Expected listening log on 0.0.0.0:3000. Logs:\n${bootLogs}`);
    }
    console.log('Verified production server listening on http://0.0.0.0:3000/');

    const scriptMatch = homeHtml.match(/src="(\/assets\/[^"]+\.js)"/);
    if (!scriptMatch?.[1]) {
      throw new Error('Expected client script tag in SSR HTML');
    }
    const jsRes = await fetch(`${baseUrl}${scriptMatch[1]}`);
    if (jsRes.status !== 200 || !jsRes.headers.get('content-type')?.includes('javascript')) {
      throw new Error(`Unexpected JS asset response: ${String(jsRes.status)}`);
    }
    console.log(`Verified static JS asset ${scriptMatch[1]} -> 200`);

    const cssMatch = homeHtml.match(/href="(\/assets\/[^"]+\.css)"/);
    if (!cssMatch?.[1]) {
      throw new Error('Expected stylesheet link in SSR HTML');
    }
    const cssRes = await fetch(`${baseUrl}${cssMatch[1]}`);
    if (cssRes.status !== 200 || !cssRes.headers.get('content-type')?.includes('css')) {
      throw new Error(`Unexpected CSS asset response: ${String(cssRes.status)}`);
    }
    console.log(`Verified static CSS asset ${cssMatch[1]} -> 200`);

    const userRes = await fetch(`${baseUrl}/users/42`);
    const userHtml = await userRes.text();
    if (userRes.status !== 200 || !userHtml.includes('42')) {
      throw new Error(`Unexpected /users/42 response: ${String(userRes.status)}`);
    }
    console.log('Verified GET /users/42 -> 200');

    const notFoundRes = await fetch(`${baseUrl}/missing-route-check`);
    if (notFoundRes.status !== 404) {
      throw new Error(`Expected 404 for unknown route, received ${String(notFoundRes.status)}`);
    }
    console.log('Verified GET /missing-route-check -> 404');

    const { stdout: lsOut } = await docker(['exec', containerName, 'ls', '-la', '/app']);
    if (lsOut.includes('.env')) {
      throw new Error('Unexpected .env file present in /app');
    }
    console.log('Verified /app filesystem has no .env files');

    const stopStart = performance.now();
    await docker(['stop', '-t', '10', containerName]);
    const stopElapsedMs = Math.round(performance.now() - stopStart);

    const { stdout: exitCodeRaw } = await docker([
      'inspect',
      '-f',
      '{{.State.ExitCode}}',
      containerName,
    ]);
    const exitCode = Number.parseInt(exitCodeRaw.trim(), 10);
    if (exitCode !== 0) {
      const { stdout: logs } = await docker(['logs', containerName]);
      throw new Error(`Container exited with code ${String(exitCode)} on SIGTERM.\n${logs}`);
    }
    console.log(`Verified SIGTERM shutdown in ${String(stopElapsedMs)}ms (exitCode=0)`);
  } finally {
    await docker(['rm', '-f', containerName]).catch(() => undefined);
    await docker(['rmi', '-f', imageTag]).catch(() => undefined);
  }
}

await main();
