import type { ReactElement } from 'react';
import { Link, Outlet } from '@frankenkit/router';

export default function RootLayout(): ReactElement {
  return (
    <div className="fk-shell">
      <header className="fk-header">
        <nav className="fk-nav" aria-label="Primary">
          <Link to="/" className="fk-brand">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>FrankenKit</span>
          </Link>
          <div className="fk-nav-links">
            <Link to="/" className="fk-nav-link">
              Home
            </Link>
            <Link to="/about" className="fk-nav-link">
              About
            </Link>
          </div>
        </nav>
      </header>
      <main className="fk-main">
        <Outlet />
      </main>
    </div>
  );
}
