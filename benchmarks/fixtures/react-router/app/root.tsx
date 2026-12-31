import { Link, Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';
import './app.css';

export function Layout({ children }: { readonly children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>React Router Benchmark</title>
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return (
    <div className="bench-shell">
      <header className="bench-header">
        <Link to="/">Home</Link>
        <Link to="/users/42">User 42</Link>
        <Link to="/contact">Contact</Link>
      </header>
      <main className="bench-main">
        <Outlet />
      </main>
      <footer className="bench-footer">Canonical 3-route benchmark fixture</footer>
    </div>
  );
}
