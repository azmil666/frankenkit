import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import { BrandMark } from './BrandMark.js';

export function Footer(): ReactElement {
  return (
    <footer className="fk-footer">
      <div className="fk-container fk-footer-grid">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <BrandMark size={28} />
          <span>
            <strong style={{ color: 'var(--fk-sky-900)' }}>FrankenKit</strong> — Independent
            ESM-only React 19 + Vite 8 Framework (v0.1.0 pre-beta)
          </span>
        </div>
        <div className="fk-footer-links">
          <Link to="/docs/[slug]" params={{ slug: 'getting-started' }}>
            Getting Started
          </Link>
          <Link to="/docs/[slug]" params={{ slug: 'routing' }}>
            Routing
          </Link>
          <Link to="/docs/[slug]" params={{ slug: 'ssr' }}>
            SSR Guide
          </Link>
          <Link to="/examples">Examples</Link>
          <a href="https://github.com/azmil666/frankenkit" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
