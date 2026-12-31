import type { ReactElement } from 'react';
import { Link, Outlet } from '@frankenkit/router';

export default function RootLayout(): ReactElement {
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', margin: '3rem auto', maxWidth: '42rem' }}>
      <nav style={{ display: 'flex', gap: '1rem', marginBottom: '2rem' }}>
        <Link to="/">Home</Link>
        <Link to="/about">About</Link>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
