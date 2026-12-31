import { chmodSync, existsSync } from 'node:fs';
import process from 'node:process';

if (process.platform !== 'win32') {
  for (const file of ['packages/cairn-cli/dist/bin.js', 'packages/create-cairn/dist/bin.js']) {
    if (existsSync(file)) {
      chmodSync(file, 0o755);
    }
  }
}
