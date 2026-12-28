import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('runs dev stub and rejects unknown commands', async () => {
    const devBuf = createBufferedIO();
    expect(await runCli(['dev'], devBuf.io)).toBe(0);
    expect(devBuf.out.join('')).toContain('M1.0 foundation stub');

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
});
