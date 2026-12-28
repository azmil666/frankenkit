import type { ReactElement } from 'react';

export function App(): ReactElement {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', margin: '3rem auto', maxWidth: '42rem' }}>
      <h1>Cairn Basic Example</h1>
      <p>Minimal React 19 + TypeScript + Vite 8 application (M1.0 Repository Foundation).</p>
      <p>
        File-based routing (<code>app/routes/</code>) and SSR hydration will integrate here in
        subsequent milestones.
      </p>
    </main>
  );
}
