import type { ReactElement } from 'react';
import type { Route } from './+types/about';

export default function AboutPage(): ReactElement {
  const destination: Route.Destination = '/about';
  return (
    <section data-route={destination}>
      <span className="frankenkit-pill">Route · /about</span>
      <h1>About FrankenKit</h1>
      <p>Type-safe client routing with automatic .frankenkit/types/ generation.</p>
    </section>
  );
}
