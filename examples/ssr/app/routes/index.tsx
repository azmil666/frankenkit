import type { ReactElement } from 'react';
import { Counter } from '../../src/Counter.js';

export default function HomePage(): ReactElement {
  return (
    <section>
      <span className="frankenkit-pill">Streaming SSR · ssr: true</span>
      <h1>FrankenKit SSR Example</h1>
      <p>Server-rendered with React 19 streaming and hydrated on the client.</p>
      <Counter />
    </section>
  );
}
