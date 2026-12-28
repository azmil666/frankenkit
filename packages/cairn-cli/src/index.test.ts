import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli, type CliIO } from './index.js';

const tempDirs: string[] = [];

function createBufferedIO(): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    },
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('@cairn/cli', () => {
  it('prints help and version', async () => {
    const helpBuf = createBufferedIO();
    expect(await runCli(['--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.out.join('')).toContain('cairn <command>');

    const verBuf = createBufferedIO();
    expect(await runCli(['--version'], verBuf.io)).toBe(0);
    expect(verBuf.out.join('').trim()).toBe('0.1.0');
  });

  it('prints dev help and rejects invalid dev flags and unknown commands', async () => {
    const devHelpBuf = createBufferedIO();
    expect(await runCli(['dev', '--help'], devHelpBuf.io)).toBe(0);
    expect(devHelpBuf.out.join('')).toContain('--port <port>');
    expect(devHelpBuf.out.join('')).toContain('--host <host>');

    const badPortBuf = createBufferedIO();
    expect(await runCli(['dev', '--port', '99999'], badPortBuf.io)).toBe(1);
    expect(badPortBuf.err.join('')).toContain('Invalid --port value');

    const badHostBuf = createBufferedIO();
    expect(await runCli(['dev', '--host', ''], badHostBuf.io)).toBe(1);
    expect(badHostBuf.err.join('')).toContain('Invalid --host value');

    const badBuf = createBufferedIO();
    expect(await runCli(['unknown'], badBuf.io)).toBe(1);
    expect(badBuf.err.join('')).toContain('Unknown command');
  });

  it('scaffolds a project with cairn create', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cairn-cli-create-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'app');

    const buf = createBufferedIO();
    expect(await runCli(['create', target], buf.io)).toBe(0);
    expect(buf.out.join('')).toContain('Created Cairn app "app"');
  });

  it('invokes startDevServer on cairn dev and handles startup failures', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cairn-cli-dev-'));
    tempDirs.push(dir);

    const startDevServerSpy = vi.fn().mockResolvedValue(undefined);

    const okBuf = createBufferedIO();
    const exitCode = await runCli(
      ['dev', '--host', '127.0.0.1', '--port', '4123', '--root', dir],
      okBuf.io,
      { startDevServer: startDevServerSpy },
    );
    expect(exitCode).toBe(0);
    expect(startDevServerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        root: path.resolve(dir),
        host: '127.0.0.1',
        port: 4123,
      }),
    );

    // Real startup failure with invalid cairn.config.ts
    await writeFile(
      path.join(dir, 'cairn.config.ts'),
      `export default { server: { port: 70000 } };\n`,
      'utf8',
    );
    const errBuf = createBufferedIO();
    expect(await runCli(['dev', '--root', dir], errBuf.io)).toBe(1);
    expect(errBuf.err.join('')).toContain('"server.port" must be an integer');
  });
});
