import { parseArgs } from 'node:util';
import { CAIRN_VERSION } from '@cairn/core';
import { scaffoldProject } from 'create-cairn';

/**
 * Output streams used by the Cairn CLI.
 */
export interface CliIO {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const DEFAULT_IO: CliIO = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

const HELP_TEXT = `cairn v${CAIRN_VERSION}

Usage:
  cairn <command> [options]

Commands:
  create [dir]   Scaffold a new minimal Cairn React + TypeScript application
  dev            Start the Cairn development server (foundation stub in M1.0)

Options:
  -h, --help     Show this help message
  -v, --version  Show version number
`;

async function handleCreate(args: readonly string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      force: { type: 'boolean', short: 'f', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(`Usage: cairn create [directory] [--force]\n`);
    return 0;
  }

  const targetDir = positionals[0] ?? 'cairn-app';
  const result = await scaffoldProject({
    targetDir,
    force: values.force,
  });

  io.stdout(`Created Cairn app "${result.projectName}" in ${result.targetDir}\n`);
  io.stdout(`Next steps:\n`);
  io.stdout(`  cd ${targetDir}\n`);
  io.stdout(`  pnpm install\n`);
  io.stdout(`  pnpm dev\n`);
  return 0;
}

function handleDev(io: CliIO): number {
  io.stdout(
    `cairn dev (v${CAIRN_VERSION}): M1.0 foundation stub. Use "pnpm dev" (Vite) in your generated app until M3 integrates the full Cairn dev server.\n`,
  );
  return 0;
}

/**
 * Executes the Cairn CLI with the provided arguments and returns an exit code.
 */
export async function runCli(argv: readonly string[], io: CliIO = DEFAULT_IO): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: false,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(`Error: ${message}\n`);
    io.stderr(`Run "cairn --help" for usage.\n`);
    return 1;
  }

  const [command, ...rest] = parsed.positionals;

  if (!command) {
    if (parsed.values['version'] === true) {
      io.stdout(`${CAIRN_VERSION}\n`);
      return 0;
    }
    io.stdout(HELP_TEXT);
    return 0;
  }

  if (parsed.values['help'] === true) {
    if (command === 'create') {
      return handleCreate(['--help'], io);
    }
    io.stdout(HELP_TEXT);
    return 0;
  }

  if (command === 'create') {
    try {
      return await handleCreate(rest, io);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  if (command === 'dev') {
    return handleDev(io);
  }

  io.stderr(`Unknown command: "${command}"\n`);
  io.stderr(`Run "cairn --help" for usage.\n`);
  return 1;
}
