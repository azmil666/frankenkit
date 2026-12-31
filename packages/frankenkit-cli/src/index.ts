import path from 'node:path';
import { parseArgs } from 'node:util';
import { FRANKENKIT_VERSION, FrankenKitError } from '@frankenkit/core';
import { startNodeServer } from '@frankenkit/node';
import { generateRouteTypes } from '@frankenkit/router/typegen';
import {
  buildProject,
  formatBundleDiagnostics,
  loadFrankenKitConfig,
  startDevServer,
  type StartDevServerOptions,
} from '@frankenkit/vite';
import { scaffoldProject } from 'create-frankenkit';

/**
 * Output streams used by the FrankenKit CLI.
 */
export interface CliIO {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

/**
 * Optional dependency overrides for testing CLI execution.
 */
export interface CliDependencies {
  readonly startDevServer?: (options?: StartDevServerOptions) => Promise<unknown>;
  readonly startNodeServer?: typeof startNodeServer;
  readonly loadFrankenKitConfig?: typeof loadFrankenKitConfig;
  readonly generateRouteTypes?: typeof generateRouteTypes;
  readonly buildProject?: typeof buildProject;
}

const DEFAULT_IO: CliIO = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

const HELP_TEXT = `frankenkit v${FRANKENKIT_VERSION}

Usage:
  frankenkit <command> [options]

Commands:
  create [dir]   Scaffold a new minimal FrankenKit React + TypeScript application
  dev            Start the FrankenKit development server
  build          Build the FrankenKit application for production
  start          Start the FrankenKit SSR production server
  typegen        Generate TypeScript route declarations in .frankenkit/types

Options:
  -h, --help     Show this help message
  -v, --version  Show version number
`;

const DEV_HELP_TEXT = `Usage: frankenkit dev [options]

Options:
  --host <host>      Hostname to bind the server to
  -p, --port <port>  Preferred port number (falls back if occupied)
  --root <dir>       Project root directory (defaults to cwd)
  -h, --help         Show this help message
`;

const TYPEGEN_HELP_TEXT = `Usage: frankenkit typegen [options]

Options:
  --root <dir>   Project root directory (defaults to cwd)
  -h, --help     Show this help message
`;

const BUILD_HELP_TEXT = `Usage: frankenkit build [options]

Options:
  --root <dir>         Project root directory (defaults to cwd)
  --out-dir <dir>      Override output directory
  --base <path>        Override Vite public base path
  --mode <mode>        Build mode (defaults to 'production')
  --sourcemap          Enable source maps
  --no-minify          Disable output minification
  --diagnostics        Print route-level bundle diagnostics summary
  --diagnostics-json   Print bundle diagnostics as JSON to stdout
  -h, --help           Show this help message
`;

const START_HELP_TEXT = `Usage: frankenkit start [options]

Options:
  --host <host>      Hostname to bind the server to (default: 127.0.0.1)
  -p, --port <port>  Port number to listen on (default: 3000)
  --root <dir>       Project root directory (defaults to cwd)
  --out-dir <dir>    Build output directory (defaults to config outDir or 'dist')
  -h, --help         Show this help message
`;

async function handleCreate(args: readonly string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      ssr: { type: 'boolean', default: false },
      force: { type: 'boolean', short: 'f', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(`Usage: frankenkit create [directory] [--ssr] [--force]\n`);
    return 0;
  }

  const targetDir = positionals[0] ?? 'frankenkit-app';
  const result = await scaffoldProject({
    targetDir,
    force: values.force,
    ssr: values.ssr,
  });

  io.stdout(`Created FrankenKit app "${result.projectName}" in ${result.targetDir}\n`);
  io.stdout(`Next steps:\n`);
  io.stdout(`  cd ${targetDir}\n`);
  io.stdout(`  pnpm install\n`);
  io.stdout(`  pnpm dev\n`);
  return 0;
}

function parsePortFlag(rawPort: string | undefined): number | undefined {
  if (rawPort === undefined) {
    return undefined;
  }
  const parsed = Number(rawPort);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid --port value "${rawPort}". Expected an integer between 1 and 65535.`);
  }
  return parsed;
}

async function handleDev(
  args: readonly string[],
  io: CliIO,
  deps?: CliDependencies,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      host: { type: 'string' },
      port: { type: 'string', short: 'p' },
      root: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(DEV_HELP_TEXT);
    return 0;
  }

  if (values.host !== undefined && values.host.trim().length === 0) {
    throw new Error('Invalid --host value. Expected a non-empty hostname.');
  }

  const port = parsePortFlag(values.port);
  const root = values.root !== undefined ? path.resolve(values.root) : process.cwd();

  const startServer = deps?.startDevServer ?? startDevServer;
  await startServer({
    root,
    ...(values.host !== undefined ? { host: values.host } : {}),
    ...(port !== undefined ? { port } : {}),
    log: (message) => {
      io.stdout(`${message}\n`);
    },
    logError: (message) => {
      io.stderr(`${message}\n`);
    },
  });

  return 0;
}

async function handleTypegen(
  args: readonly string[],
  io: CliIO,
  deps?: CliDependencies,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: false,
    options: {
      root: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(TYPEGEN_HELP_TEXT);
    return 0;
  }

  const root = values.root !== undefined ? path.resolve(values.root) : process.cwd();
  const loaded = await loadFrankenKitConfig(root);
  const runTypegen = deps?.generateRouteTypes ?? generateRouteTypes;
  const result = await runTypegen({
    root: loaded.root,
    routesDir: loaded.routesDirAbsolute,
  });

  io.stdout(
    `Generated route types for ${String(result.routeCount)} route(s) in ${result.outDir} ` +
      `(${String(result.writtenFiles.length)} written, ${String(result.unchangedFiles.length)} unchanged, ${String(result.removedFiles.length)} removed)\n`,
  );
  return 0;
}

function assertNonEmptyFlag(value: string | undefined, flagName: string): string | undefined {
  if (value !== undefined && value.trim().length === 0) {
    throw new Error(`Invalid ${flagName} value. Expected a non-empty string.`);
  }
  return value;
}

async function handleBuild(
  args: readonly string[],
  io: CliIO,
  deps?: CliDependencies,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: false,
    options: {
      root: { type: 'string' },
      'out-dir': { type: 'string' },
      base: { type: 'string' },
      mode: { type: 'string' },
      sourcemap: { type: 'boolean' },
      'no-minify': { type: 'boolean' },
      diagnostics: { type: 'boolean' },
      'diagnostics-json': { type: 'boolean' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(BUILD_HELP_TEXT);
    return 0;
  }

  const rootArg = assertNonEmptyFlag(values.root, '--root');
  const outDir = assertNonEmptyFlag(values['out-dir'], '--out-dir');
  const base = assertNonEmptyFlag(values.base, '--base');
  const mode = assertNonEmptyFlag(values.mode, '--mode');
  const diagnosticsJson = values['diagnostics-json'] === true;
  const diagnosticsEnabled = diagnosticsJson || values.diagnostics === true;

  const root = rootArg !== undefined ? path.resolve(rootArg) : process.cwd();
  const runBuild = deps?.buildProject ?? buildProject;

  const startTime = performance.now();
  const result = await runBuild({
    root,
    ...(outDir !== undefined ? { outDir } : {}),
    ...(base !== undefined ? { base } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(values.sourcemap === true ? { sourcemap: true } : {}),
    ...(values['no-minify'] === true ? { minify: false } : {}),
    ...(diagnosticsEnabled ? { diagnostics: true } : {}),
    ...(diagnosticsJson ? { logLevel: 'silent' } : {}),
  });
  const elapsedMs = Math.round(performance.now() - startTime);

  if (diagnosticsJson) {
    if (!result.diagnostics) {
      throw new FrankenKitError(
        'Bundle diagnostics were requested but not returned by buildProject().',
        {
          code: 'FRANKENKIT_DIAGNOSTICS_UNAVAILABLE',
          statusCode: 500,
        },
      );
    }
    io.stderr(`Built FrankenKit app in ${String(elapsedMs)}ms -> ${result.outDirAbsolute}\n`);
    io.stdout(`${JSON.stringify(result.diagnostics, null, 2)}\n`);
    return 0;
  }

  io.stdout(`Built FrankenKit app in ${String(elapsedMs)}ms -> ${result.outDirAbsolute}\n`);
  if (values.diagnostics === true && result.diagnostics) {
    io.stdout(`\n${formatBundleDiagnostics(result.diagnostics)}`);
  }
  return 0;
}

async function handleStart(
  args: readonly string[],
  io: CliIO,
  deps?: CliDependencies,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: false,
    options: {
      host: { type: 'string' },
      port: { type: 'string', short: 'p' },
      root: { type: 'string' },
      'out-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    io.stdout(START_HELP_TEXT);
    return 0;
  }

  const hostFlag = assertNonEmptyFlag(values.host, '--host');
  const rootArg = assertNonEmptyFlag(values.root, '--root');
  const outDirFlag = assertNonEmptyFlag(values['out-dir'], '--out-dir');
  const portFlag = parsePortFlag(values.port);

  const root = rootArg !== undefined ? path.resolve(rootArg) : process.cwd();
  const loadConfig = deps?.loadFrankenKitConfig ?? loadFrankenKitConfig;
  const loaded = await loadConfig(root, { command: 'build', mode: 'production' });

  if (!loaded.config.ssr) {
    throw new FrankenKitError(
      'frankenkit start requires "ssr: true" in frankenkit.config.ts. For non-SSR builds, use "vite preview".',
      { code: 'FRANKENKIT_SSR_REQUIRED', statusCode: 400 },
    );
  }

  const envHost = process.env['HOST'];
  const envPort = process.env['PORT'];
  const host = hostFlag ?? (envHost && envHost.trim().length > 0 ? envHost.trim() : '127.0.0.1');
  const port =
    portFlag ??
    (envPort && envPort.trim().length > 0 ? parsePortFlag(envPort.trim()) : 3000) ??
    3000;
  const outDir = outDirFlag ?? loaded.config.outDir;

  const startServer = deps?.startNodeServer ?? startNodeServer;
  await startServer({
    root: loaded.root,
    outDir,
    host,
    port,
    handleSignals: true,
    log: (message) => {
      io.stdout(`${message}\n`);
    },
    logError: (message) => {
      io.stderr(`${message}\n`);
    },
  });

  return 0;
}

/**
 * Executes the FrankenKit CLI with the provided arguments and returns an exit code.
 */
export async function runCli(
  argv: readonly string[],
  io: CliIO = DEFAULT_IO,
  deps?: CliDependencies,
): Promise<number> {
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
    io.stderr(`Run "frankenkit --help" for usage.\n`);
    return 1;
  }

  const [command] = parsed.positionals;

  if (!command) {
    if (parsed.values['version'] === true) {
      io.stdout(`${FRANKENKIT_VERSION}\n`);
      return 0;
    }
    io.stdout(HELP_TEXT);
    return 0;
  }

  if (parsed.values['help'] === true) {
    if (command === 'create') {
      return handleCreate(['--help'], io);
    }
    if (command === 'dev') {
      return handleDev(['--help'], io, deps);
    }
    if (command === 'build') {
      return handleBuild(['--help'], io, deps);
    }
    if (command === 'start') {
      return handleStart(['--help'], io, deps);
    }
    if (command === 'typegen') {
      return handleTypegen(['--help'], io, deps);
    }
    io.stdout(HELP_TEXT);
    return 0;
  }

  if (command === 'create') {
    try {
      const rawCreateArgs = argv.slice(argv.indexOf('create') + 1);
      return await handleCreate(rawCreateArgs, io);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  if (command === 'dev') {
    try {
      const rawDevArgs = argv.slice(argv.indexOf('dev') + 1);
      return await handleDev(rawDevArgs, io, deps);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  if (command === 'build') {
    try {
      const rawBuildArgs = argv.slice(argv.indexOf('build') + 1);
      return await handleBuild(rawBuildArgs, io, deps);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  if (command === 'start') {
    try {
      const rawStartArgs = argv.slice(argv.indexOf('start') + 1);
      return await handleStart(rawStartArgs, io, deps);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  if (command === 'typegen') {
    try {
      const rawTypegenArgs = argv.slice(argv.indexOf('typegen') + 1);
      return await handleTypegen(rawTypegenArgs, io, deps);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
      return 1;
    }
  }

  io.stderr(`Unknown command: "${command}"\n`);
  io.stderr(`Run "frankenkit --help" for usage.\n`);
  return 1;
}
