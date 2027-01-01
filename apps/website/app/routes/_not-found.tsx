import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';

export default function NotFoundPage(): ReactElement {
  return (
    <section className="fk-container" style={{ padding: '5rem 0', textAlign: 'center' }}>
      <div
        className="fk-docs-article"
        style={{ maxWidth: '34rem', marginInline: 'auto', padding: '2.5rem' }}
      >
        <span className="fk-eyebrow">404</span>
        <h1>Page Not Found</h1>
        <p>The requested FrankenKit route does not exist.</p>
        <div
          style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', marginTop: '1.5rem' }}
        >
          <Link to="/" className="fk-btn fk-btn-primary">
            Return Home
          </Link>
          <Link to="/docs" className="fk-btn fk-btn-light">
            Browse Docs
          </Link>
        </div>
      </div>
    </section>
  );
}
