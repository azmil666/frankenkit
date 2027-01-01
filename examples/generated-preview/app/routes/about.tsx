import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import type { Route } from './+types/about';

export default function AboutPage(): ReactElement {
  const destination: Route.Destination = '/about';
  return (
    <section className="fk-panel fk-stack" data-route={destination}>
      <span className="fk-pill">File-Based Route</span>
      <h1>About</h1>
      <p>
        Type-safe client routing with automatic <code>.frankenkit/types/</code> generation. Add
        dynamic segments like <code>app/routes/users/[id].tsx</code> or co-located{' '}
        <code>loader</code> and <code>action</code> exports as your app grows.
      </p>
      <div>
        <Link to="/" className="fk-btn fk-btn-primary">
          Back to Home
        </Link>
      </div>
    </section>
  );
}
