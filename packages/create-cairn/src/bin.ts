#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { CREATE_CAIRN_VERSION, scaffoldProject } from './index.js';

const HELP_TEXT = `create-cairn v${CREATE_CAIRN_VERSION}

Usage:
  create-cairn [directory] [options]

Options:
  --ssr           Scaffold an SSR-enabled Cairn application
  -f, --force     Scaffold into a non-empty directory
  -h, --help      Show this help message
  -v, --version   Show version number
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      ssr: { type: 'boolean', default: false },
      force: { type: 'boolean', short: 'f', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });

  if (values.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  if (values.version) {
    process.stdout.write(`${CREATE_CAIRN_VERSION}\n`);
    return;
  }

  const targetDir = positionals[0] ?? 'cairn-app';
  const result = await scaffoldProject({
    targetDir,
    force: values.force,
    ssr: values.ssr,
  });

  process.stdout.write(`Created Cairn app "${result.projectName}" in ${result.targetDir}\n`);
  process.stdout.write(`Next steps:\n`);
  process.stdout.write(`  cd ${targetDir}\n`);
  process.stdout.write(`  pnpm install\n`);
  process.stdout.write(`  pnpm dev\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
