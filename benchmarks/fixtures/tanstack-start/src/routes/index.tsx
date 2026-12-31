import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: HomePage,
});

function HomePage() {
  return (
    <section>
      <h1>Benchmark Home</h1>
      <p>Canonical 3-route SSR benchmark fixture.</p>
      <p data-hmr-marker="v0">hmr-marker:v0</p>
    </section>
  );
}
