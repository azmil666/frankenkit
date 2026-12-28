import type { ReactElement } from 'react';
import type { Route } from './+types/index';

export default function HomePage(): ReactElement {
  const destination: Route.Destination = '/';
  return (
    <section data-route={destination}>
      <h1>Cairn Basic Example</h1>
      <p>File-based routing powered by @cairn/router and virtual:cairn/routes.</p>
    </section>
  );
}
