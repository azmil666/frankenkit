import { useState, type ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import type { Route } from './+types/index';

export default function HomePage(): ReactElement {
  const destination: Route.Destination = '/';
  const [count, setCount] = useState(0);

  return (
    <div className="fk-stack" data-route={destination}>
      <section className="fk-hero">
        <div className="fk-hero-top">
          <img src="/favicon.svg" alt="FrankenKit logo" width={54} height={54} />
          <div>
            <span className="fk-pill">Running on Vite 8 + React 19</span>
            <h1>generated-preview</h1>
          </div>
        </div>
        <p className="fk-lead">
          Your FrankenKit application is live. Edit <code>app/routes/index.tsx</code> to customize
          this page with file-based routing powered by <code>@frankenkit/router</code> and{' '}
          <code>virtual:frankenkit/routes</code>.
        </p>
        <div className="fk-actions">
          <Link to="/about" className="fk-btn fk-btn-primary">
            Explore Routing &amp; Files
          </Link>
          <a
            href="https://github.com/azmil666/frankenkit"
            target="_blank"
            rel="noreferrer"
            className="fk-btn fk-btn-glass"
          >
            Documentation
          </a>
        </div>
      </section>

      <section className="fk-grid">
        <div className="fk-panel">
          <h2>Interactive Counter</h2>
          <p className="fk-muted">
            Verify client reactivity and Fast Refresh in development or hydrated SSR.
          </p>
          <div className="fk-counter-row">
            <button
              type="button"
              className="fk-btn fk-btn-lime"
              onClick={() => setCount((c) => c + 1)}
            >
              Count: {count}
            </button>
            <button type="button" className="fk-btn fk-btn-glass" onClick={() => setCount(0)}>
              Reset
            </button>
          </div>
        </div>

        <div className="fk-panel">
          <h2>Framework Capabilities</h2>
          <ul className="fk-list">
            <li>
              <strong>File-Based Routing</strong> — Automatic scanning in <code>app/routes/</code>
            </li>
            <li>
              <strong>Out-of-Band Typegen</strong> — Safe <code>.frankenkit/types/</code>{' '}
              declarations
            </li>
            <li>
              <strong>Opt-In SSR</strong> — Toggle <code>ssr: true</code> in{' '}
              <code>frankenkit.config.ts</code>
            </li>
          </ul>
        </div>
      </section>

      <section className="fk-panel">
        <h2>Project File Guide</h2>
        <div className="fk-files">
          <div>
            <code>app/routes/_layout.tsx</code>
            <span>Shared shell &amp; navigation</span>
          </div>
          <div>
            <code>app/routes/index.tsx</code>
            <span>Home route (this page)</span>
          </div>
          <div>
            <code>app/routes/about.tsx</code>
            <span>Secondary route example</span>
          </div>
          <div>
            <code>frankenkit.config.ts</code>
            <span>Routes, output &amp; SSR settings</span>
          </div>
        </div>
      </section>
    </div>
  );
}
