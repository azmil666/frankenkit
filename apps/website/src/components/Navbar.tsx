import { useState, type ReactElement } from 'react';
import { Link, useLocation } from '@frankenkit/router';
import { BrandMark } from './BrandMark.js';

export function Navbar(): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  const isDocs = location.pathname.startsWith('/docs');

  return (
    <header className="fk-nav-wrap">
      <div className="fk-container">
        <nav className="fk-nav fk-aero-chrome" aria-label="Primary">
          <Link
            to="/"
            className="fk-brand-link"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            <BrandMark size={34} />
            <span>
              Franken<span className="fk-brand-accent">Kit</span>
            </span>
          </Link>

          <div className="fk-nav-links">
            <Link
              to="/"
              className="fk-nav-link"
              aria-current={location.pathname === '/' ? 'page' : undefined}
            >
              Home
            </Link>
            <Link to="/docs" className="fk-nav-link" aria-current={isDocs ? 'page' : undefined}>
              Documentation
            </Link>
            <Link
              to="/examples"
              className="fk-nav-link"
              aria-current={location.pathname === '/examples' ? 'page' : undefined}
            >
              Examples
            </Link>
            <a
              href="https://github.com/azmil666/frankenkit"
              target="_blank"
              rel="noreferrer"
              className="fk-nav-link"
            >
              GitHub
            </a>
          </div>

          <div className="fk-nav-actions">
            <Link
              to="/docs/[slug]"
              params={{ slug: 'getting-started' }}
              className="fk-gel-btn fk-gel-btn--sky fk-gel-btn--sm"
            >
              Get Started
            </Link>
          </div>

          <button
            type="button"
            className="fk-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="fk-mobile-nav"
            aria-label="Toggle navigation menu"
            onClick={() => {
              setMenuOpen((prev) => !prev);
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d={menuOpen ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'}
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </nav>

        <div id="fk-mobile-nav" className="fk-mobile-drawer fk-aero-chrome" data-open={menuOpen}>
          <Link
            to="/"
            className="fk-nav-link"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Home
          </Link>
          <Link
            to="/docs"
            className="fk-nav-link"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Documentation
          </Link>
          <Link
            to="/examples"
            className="fk-nav-link"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Examples
          </Link>
          <a
            href="https://github.com/azmil666/frankenkit"
            target="_blank"
            rel="noreferrer"
            className="fk-nav-link"
          >
            GitHub
          </a>
          <Link
            to="/docs/[slug]"
            params={{ slug: 'getting-started' }}
            className="fk-gel-btn fk-gel-btn--sky fk-gel-btn--sm"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Get Started
          </Link>
        </div>
      </div>
    </header>
  );
}
