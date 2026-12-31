import { HeadContent, Link, Outlet, Scripts, createRootRoute } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import appCss from '../styles.css?url';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'TanStack Start Benchmark' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
});

function RootDocument({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootLayout() {
  return (
    <div className="bench-shell">
      <header className="bench-header">
        <Link to="/">Home</Link>
        <Link to="/users/$id" params={{ id: '42' }}>
          User 42
        </Link>
        <Link to="/contact">Contact</Link>
      </header>
      <main className="bench-main">
        <Outlet />
      </main>
      <footer className="bench-footer">Canonical 3-route benchmark fixture</footer>
    </div>
  );
}
