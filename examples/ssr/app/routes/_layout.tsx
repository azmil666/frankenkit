import type { ReactElement } from 'react';
import { Link, Outlet, useLocation } from '@frankenkit/router';

export default function RootLayout(): ReactElement {
  const location = useLocation();

  return (
    <div className="frankenkit-shell">
      <nav className="frankenkit-nav" aria-label="Primary">
        <span className="frankenkit-brand">
          <svg width="24" height="24" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <defs>
              <radialGradient id="fk-ssr-orb" cx="35%" cy="28%" r="68%">
                <stop offset="0%" stopColor="#8beeff" />
                <stop offset="45%" stopColor="#0ea5e9" />
                <stop offset="100%" stopColor="#033560" />
              </radialGradient>
            </defs>
            <circle cx="32" cy="32" r="26" fill="url(#fk-ssr-orb)" />
            <ellipse
              cx="23"
              cy="18"
              rx="8"
              ry="4"
              transform="rotate(-24 23 18)"
              fill="#ffffff"
              fillOpacity="0.72"
            />
          </svg>
          <span>FrankenKit</span>
        </span>
        <div className="frankenkit-nav-links">
          <Link to="/" aria-current={location.pathname === '/' ? 'page' : undefined}>
            Home
          </Link>
          <Link
            to="/users/[id]"
            params={{ id: 'ada' }}
            aria-current={location.pathname.startsWith('/users/') ? 'page' : undefined}
          >
            User Ada
          </Link>
        </div>
      </nav>
      <main className="frankenkit-window">
        <div className="frankenkit-window-bar">
          <span>examples/ssr — Streaming SSR</span>
          <span className="frankenkit-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </div>
        <div className="frankenkit-window-body">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
