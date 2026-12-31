import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';

export default function NotFoundPage(): ReactElement {
  return (
    <section>
      <h1>404 — Page Not Found</h1>
      <p>The requested route does not exist.</p>
      <Link to="/">Return Home</Link>
    </section>
  );
}
