import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import { CodeBlock } from '../../src/components/CodeBlock.js';

export default function ExamplesPage(): ReactElement {
  return (
    <div className="fk-container fk-aero-reveal" style={{ padding: '3rem 0 4.5rem' }}>
      <span className="fk-aero-pill" style={{ marginBottom: '0.85rem' }}>
        Examples &amp; Compatibility
      </span>
      <h1 className="fk-section-title">Explore FrankenKit Applications</h1>
      <p className="fk-section-desc">
        The repository ships runnable SPA, streaming SSR, Docker, and third-party React ecosystem
        compatibility fixtures alongside the <code>create-frankenkit</code> starter generator.
      </p>

      <div
        className="fk-ecosystem-ribbon"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}
      >
        <div className="fk-aero-panel fk-pkg-chip">
          <code>examples/basic</code>
          <p>
            Client-rendered SPA (<code>ssr: false</code>) demonstrating layouts,{' '}
            <code>virtual:frankenkit/routes</code>, and <code>.frankenkit/types/</code>.
          </p>
        </div>
        <div className="fk-aero-panel fk-pkg-chip">
          <code>examples/ssr</code>
          <p>
            Opt-in streaming SSR (<code>ssr: true</code>) with <code>hydrateFrankenKit()</code>,
            dynamic routes, <code>_not-found.tsx</code>, and boundary modules.
          </p>
        </div>
        <div className="fk-aero-panel fk-pkg-chip">
          <code>compat/</code>
          <p>
            Verified with Zustand, Radix UI Dialog, TanStack Query, React Hook Form, Lucide React,
            CSS Modules, and clsx across dev, build, and concurrent SSR.
          </p>
        </div>
      </div>

      <h2 style={{ marginTop: '2.5rem', color: 'var(--fk-sky-900)' }}>Run Examples Locally</h2>
      <CodeBlock
        filename="terminal"
        language="bash"
        code={`# Build all workspace packages first
pnpm build

# Run the client-side SPA example
pnpm --filter frankenkit-example-basic dev

# Or run the streaming SSR example
pnpm --filter frankenkit-example-ssr dev`}
      />

      <div style={{ marginTop: '2rem', display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
        <Link
          to="/docs/[slug]"
          params={{ slug: 'getting-started' }}
          className="fk-gel-btn fk-gel-btn--sky"
        >
          <span>Getting Started Guide</span>
        </Link>
        <Link
          to="/docs/[slug]"
          params={{ slug: 'deployment' }}
          className="fk-gel-btn fk-gel-btn--pearl"
        >
          <span>Docker &amp; Node Deployment</span>
        </Link>
      </div>
    </div>
  );
}
