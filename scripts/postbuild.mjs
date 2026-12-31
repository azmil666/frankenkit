import { chmodSync, existsSync } from 'node:fs';
import process from 'node:process';

if (process.platform !== 'win32') {
  for (const file of [
    'packages/frankenkit-cli/dist/bin.js',
    'packages/create-frankenkit/dist/bin.js',
  ]) {
    if (existsSync(file)) {
      chmodSync(file, 0o755);
    }
  }
}
