import type { ReactElement } from 'react';
import type { Route } from './+types/about';

export default function AboutPage(): ReactElement {
  const destination: Route.Destination = '/about';
  return (
    <section data-route={destination}>
      <h1>About Cairn</h1>
      <p>Type-safe client routing with automatic .cairn/types/ generation.</p>
    </section>
  );
}
