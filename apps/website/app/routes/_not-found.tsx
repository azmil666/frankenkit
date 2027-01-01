import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';

export default function NotFoundPage(): ReactElement {
  return (
    <section
      className="fk-container fk-aero-reveal"
      style={{ padding: '5rem 0', textAlign: 'center' }}
    >
      <div className="fk-aero-window" style={{ maxWidth: '34rem', marginInline: 'auto' }}>
        <div className="fk-aero-window-bar">
          <span>Route Not Found (404)</span>
          <span className="fk-orb-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </div>
        <div className="fk-aero-window-body" style={{ padding: '2.5rem 2rem' }}>
          <h1 style={{ marginTop: 0, color: 'var(--fk-sky-900)' }}>Page Not Found</h1>
          <p style={{ color: 'var(--fk-ink-600)' }}>
            The requested FrankenKit route does not exist. Choose a destination below to continue.
          </p>
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
              marginTop: '1.5rem',
            }}
          >
            <Link to="/" className="fk-gel-btn fk-gel-btn--sky">
              <span>Return Home</span>
            </Link>
            <Link to="/docs" className="fk-gel-btn fk-gel-btn--pearl">
              <span>Browse Docs</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
