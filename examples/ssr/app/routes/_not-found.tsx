import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';

export default function NotFoundPage(): ReactElement {
  return (
    <section>
      <span className="frankenkit-pill">404</span>
      <h1>404 — Page Not Found</h1>
      <p>The requested route does not exist.</p>
      <Link to="/" className="frankenkit-return-link">
        Return Home
      </Link>
    </section>
  );
}
