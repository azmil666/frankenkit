import { renderToPipeableStream } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { App, type AppProps } from './App';

export function render(props: AppProps): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const writable = new PassThrough();
    writable.on('data', (chunk: Buffer) => chunks.push(chunk));
    writable.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    writable.on('error', reject);

    const { pipe } = renderToPipeableStream(<App {...props} />, {
      onAllReady() {
        pipe(writable);
      },
      onError(error) {
        reject(error);
      },
    });
  });
}
