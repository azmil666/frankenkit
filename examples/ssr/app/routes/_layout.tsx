import type { ReactElement } from 'react';
import { Link, Outlet } from '@frankenkit/router';

export default function RootLayout(): ReactElement {
  return (
    <div className="frankenkit-shell">
      <nav className="frankenkit-nav" aria-label="Primary">
        <Link to="/">Home</Link>
        <Link to="/users/[id]" params={{ id: 'ada' }}>
          User Ada
        </Link>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
