import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CREATE_FRANKENKIT_VERSION = '0.1.0';

/**
 * Options for scaffolding a new FrankenKit starter project.
 */
export interface CreateProjectOptions {
  readonly targetDir: string;
  readonly projectName?: string | undefined;
  readonly force?: boolean | undefined;
  readonly ssr?: boolean | undefined;
}

/**
 * Result returned after scaffolding a FrankenKit starter project.
 */
export interface CreateProjectResult {
  readonly targetDir: string;
  readonly projectName: string;
  readonly createdFiles: readonly string[];
}

function toValidPackageName(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/^[._]+/, '')
    .replace(/[^a-z0-9-~]+/g, '-');

  return normalized.length > 0 ? normalized : 'frankenkit-app';
}

async function ensureTargetDirectory(targetDir: string, force: boolean): Promise<void> {
  try {
    const entries = await readdir(targetDir);
    if (entries.length > 0 && !force) {
      throw new Error(
        `Target directory "${targetDir}" is not empty. Pass --force to scaffold anyway.`,
      );
    }
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      if (error.code === 'ENOENT') {
        await mkdir(targetDir, { recursive: true });
        return;
      }
      if (error.code === 'ENOTDIR') {
        throw new Error(`Target path "${targetDir}" exists and is not a directory.`, {
          cause: error,
        });
      }
    }
    throw error;
  }
}

function renderPackageJson(projectName: string, ssr: boolean): string {
  const pkg = ssr
    ? {
        name: projectName,
        private: true,
        version: '0.1.0',
        type: 'module',
        scripts: {
          dev: 'frankenkit dev',
          typegen: 'frankenkit typegen',
          typecheck: 'tsc --noEmit',
          build: 'frankenkit typegen && tsc --noEmit && frankenkit build',
          start: 'frankenkit start',
        },
        dependencies: {
          '@frankenkit/core': '^0.1.0',
          '@frankenkit/react': '^0.1.0',
          '@frankenkit/router': '^0.1.0',
          '@frankenkit/server': '^0.1.0',
          react: '^19.3.1',
          'react-dom': '^19.3.1',
        },
        devDependencies: {
          '@frankenkit/cli': '^0.1.0',
          '@frankenkit/node': '^0.1.0',
          '@frankenkit/vite': '^0.1.0',
          '@types/react': '^19.3.4',
          '@types/react-dom': '^19.3.0',
          typescript: '~6.0.3',
          vite: '^8.4.6',
        },
      }
    : {
        name: projectName,
        private: true,
        version: '0.1.0',
        type: 'module',
        scripts: {
          dev: 'frankenkit dev',
          typegen: 'frankenkit typegen',
          typecheck: 'tsc --noEmit',
          build: 'frankenkit typegen && tsc --noEmit && frankenkit build',
          preview: 'vite preview',
        },
        dependencies: {
          '@frankenkit/core': '^0.1.0',
          '@frankenkit/router': '^0.1.0',
          react: '^19.3.1',
          'react-dom': '^19.3.1',
        },
        devDependencies: {
          '@frankenkit/cli': '^0.1.0',
          '@frankenkit/vite': '^0.1.0',
          '@types/react': '^19.3.4',
          '@types/react-dom': '^19.3.0',
          typescript: '~6.0.3',
          vite: '^8.4.6',
        },
      };

  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function renderTsconfig(): string {
  const tsconfig = {
    compilerOptions: {
      target: 'ES2022',
      lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noUncheckedIndexedAccess: true,
      verbatimModuleSyntax: true,
      isolatedModules: true,
      skipLibCheck: true,
      noEmit: true,
      types: ['vite/client', '@frankenkit/vite/client'],
      rootDirs: ['.', './.frankenkit/types'],
    },
    include: ['src', 'app', '.frankenkit/types/**/*', 'frankenkit.config.ts', 'vite.config.ts'],
  };

  return `${JSON.stringify(tsconfig, null, 2)}\n`;
}

function renderFrankenKitConfig(ssr: boolean): string {
  if (ssr) {
    return `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
});
`;
  }
  return `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
});
`;
}

function renderViteConfig(): string {
  return `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
});
`;
}

function renderFaviconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <radialGradient id="fk-fav-body" cx="35%" cy="28%" r="68%">
      <stop offset="0%" stop-color="#8beeff" />
      <stop offset="25%" stop-color="#1ca7e8" />
      <stop offset="56%" stop-color="#087ac1" />
      <stop offset="85%" stop-color="#05396b" />
      <stop offset="100%" stop-color="#031a34" />
    </radialGradient>
    <radialGradient id="fk-fav-caustic" cx="64%" cy="74%" r="52%">
      <stop offset="0%" stop-color="#43d5e9" stop-opacity="0.72" />
      <stop offset="50%" stop-color="#18a879" stop-opacity="0.48" />
      <stop offset="100%" stop-color="#075b9a" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="fk-fav-spec" x1="30" y1="7" x2="32" y2="29" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.9" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    </linearGradient>
    <clipPath id="fk-fav-clip">
      <circle cx="32" cy="32" r="27" />
    </clipPath>
  </defs>
  <circle cx="32" cy="32" r="27" fill="url(#fk-fav-body)" />
  <g clip-path="url(#fk-fav-clip)">
    <circle cx="32" cy="32" r="27" fill="url(#fk-fav-caustic)" />
    <path d="M11 23C14 12.5 23 7.5 34 8.2C43 8.8 49.5 14 51.5 21C44 26 20 26.5 11 23Z" fill="url(#fk-fav-spec)" />
    <ellipse cx="22.5" cy="17.5" rx="6.5" ry="3.4" transform="rotate(-24 22.5 17.5)" fill="#ffffff" fill-opacity="0.72" />
  </g>
  <circle cx="32" cy="32" r="26.25" stroke="#b8edfa" stroke-opacity="0.78" stroke-width="1.5" />
</svg>
`;
}

function renderIndexHtml(projectName: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${projectName} — FrankenKit</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;
}

function renderMainTsx(): string {
  return `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`;
}

function renderAppTsx(): string {
  return `import type { ReactElement } from 'react';
import { FrankenKitRouter } from '@frankenkit/router';
import routes from 'virtual:frankenkit/routes';

export function App(): ReactElement {
  return <FrankenKitRouter manifest={routes.manifest} modules={routes.modules} />;
}
`;
}

function renderSsrMainTsx(): string {
  return `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';

void hydrateFrankenKit({
  manifest: routes.manifest,
  modules: routes.modules,
});
`;
}

function renderNotFoundRouteTsx(): string {
  return `import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';

export default function NotFoundPage(): ReactElement {
  return (
    <section className="fk-panel fk-not-found">
      <span className="fk-pill">404</span>
      <h1>404 — Page Not Found</h1>
      <p>The requested route does not exist in this FrankenKit application.</p>
      <Link to="/" className="fk-btn fk-btn-primary">
        Return Home
      </Link>
    </section>
  );
}
`;
}

function renderRootLayoutTsx(): string {
  return `import type { ReactElement } from 'react';
import { Link, Outlet, useLocation } from '@frankenkit/router';

export default function RootLayout(): ReactElement {
  const location = useLocation();

  return (
    <div className="fk-shell">
      <header className="fk-header">
        <nav className="fk-nav" aria-label="Primary">
          <Link to="/" className="fk-brand">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>FrankenKit</span>
          </Link>
          <div className="fk-nav-links">
            <Link
              to="/"
              className="fk-nav-link"
              aria-current={location.pathname === '/' ? 'page' : undefined}
            >
              Home
            </Link>
            <Link
              to="/about"
              className="fk-nav-link"
              aria-current={location.pathname === '/about' ? 'page' : undefined}
            >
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
`;
}

function renderIndexRouteTsx(projectName: string): string {
  return `import { useState, type ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import type { Route } from './+types/index';

export default function HomePage(): ReactElement {
  const destination: Route.Destination = '/';
  const [count, setCount] = useState(0);

  return (
    <div className="fk-stack" data-route={destination}>
      <section className="fk-hero">
        <div className="fk-hero-orb-wrap">
          <img src="/favicon.svg" alt="FrankenKit blue glass orb" width={86} height={86} />
        </div>
        <div className="fk-hero-copy">
          <span className="fk-pill">Running on Vite 8 + React 19</span>
          <h1>${projectName}</h1>
          <p className="fk-lead">
            Your FrankenKit application is live. Edit <code>app/routes/index.tsx</code> to customize
            this page with file-based routing powered by <code>@frankenkit/router</code> and{' '}
            <code>virtual:frankenkit/routes</code>.
          </p>
          <div className="fk-actions">
            <Link to="/about" className="fk-btn fk-btn-primary">
              Explore Routing &amp; Files
            </Link>
            <a
              href="https://github.com/azmil666/frankenkit"
              target="_blank"
              rel="noreferrer"
              className="fk-btn fk-btn-glass"
            >
              Documentation
            </a>
          </div>
        </div>
      </section>

      <section className="fk-grid">
        <div className="fk-panel fk-panel-aqua">
          <h2>Interactive Counter</h2>
          <p className="fk-muted">
            Verify client reactivity and Fast Refresh in development or hydrated SSR.
          </p>
          <div className="fk-counter-row">
            <button
              type="button"
              className="fk-btn fk-btn-emerald"
              onClick={() => setCount((c) => c + 1)}
            >
              Count: {count}
            </button>
            <button type="button" className="fk-btn fk-btn-glass" onClick={() => setCount(0)}>
              Reset
            </button>
          </div>
        </div>

        <div className="fk-panel fk-panel-ice">
          <h2>Framework Capabilities</h2>
          <ul className="fk-list">
            <li>
              <strong>File-Based Routing</strong> — Automatic scanning in <code>app/routes/</code>
            </li>
            <li>
              <strong>Out-of-Band Typegen</strong> — Safe <code>.frankenkit/types/</code>{' '}
              declarations
            </li>
            <li>
              <strong>Opt-In SSR</strong> — Toggle <code>ssr: true</code> in{' '}
              <code>frankenkit.config.ts</code>
            </li>
          </ul>
        </div>
      </section>

      <section className="fk-panel fk-panel-tech">
        <h2>Project File Guide</h2>
        <div className="fk-files">
          <div>
            <code>app/routes/_layout.tsx</code>
            <span>Shared shell &amp; navigation</span>
          </div>
          <div>
            <code>app/routes/index.tsx</code>
            <span>Home route (this page)</span>
          </div>
          <div>
            <code>app/routes/about.tsx</code>
            <span>Secondary route example</span>
          </div>
          <div>
            <code>frankenkit.config.ts</code>
            <span>Routes, output &amp; SSR settings</span>
          </div>
        </div>
      </section>
    </div>
  );
}
`;
}

function renderAboutRouteTsx(): string {
  return `import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import type { Route } from './+types/about';

export default function AboutPage(): ReactElement {
  const destination: Route.Destination = '/about';
  return (
    <div className="fk-stack" data-route={destination}>
      <section className="fk-panel fk-panel-aqua">
        <h1>About</h1>
        <p className="fk-muted">
          Type-safe client routing with automatic <code>.frankenkit/types/</code> generation. Add
          dynamic segments like <code>app/routes/users/[id].tsx</code> or co-located{' '}
          <code>loader</code> and <code>action</code> exports as your app grows.
        </p>
        <div className="fk-actions">
          <Link to="/" className="fk-btn fk-btn-primary">
            Back to Home
          </Link>
          <a
            href="https://github.com/azmil666/frankenkit"
            target="_blank"
            rel="noreferrer"
            className="fk-btn fk-btn-glass"
          >
            Read Documentation
          </a>
        </div>
      </section>

      <section className="fk-panel fk-panel-tech">
        <h2>Route Conventions</h2>
        <div className="fk-files">
          <div>
            <code>app/routes/users/[id].tsx</code>
            <span>Dynamic URL parameter route</span>
          </div>
          <div>
            <code>app/routes/_not-found.tsx</code>
            <span>Nearest-ancestor 404 boundary</span>
          </div>
          <div>
            <code>app/routes/api/route.ts</code>
            <span>Server API endpoint (requires ssr: true)</span>
          </div>
        </div>
      </section>
    </div>
  );
}
`;
}

function renderGitignore(): string {
  return `node_modules/
dist/
.frankenkit/
*.local
`;
}

function renderIndexCss(): string {
  return `:root {
  --fk-ink: #06213b;
  --fk-ink-body: #153e63;
  --fk-muted: #2b5980;
  --fk-sky-900: #033560;
  --fk-sky-700: #0277bd;
  --fk-sky-500: #0ea5e9;
  --fk-aqua: #38bdf8;
  --fk-ice: #bae6fd;
  --fk-meadow: #16a34a;
  --fk-lime: #78c81e;
  --fk-ocean: #042344;
  font-family: 'Segoe UI', 'Frutiger', 'Avenir Next', system-ui, -apple-system, sans-serif;
  line-height: 1.6;
  color: var(--fk-ink);
  color-scheme: light;
  background:
    radial-gradient(circle at 86% 8%, rgba(153, 241, 255, 0.42) 0%, transparent 38%),
    radial-gradient(circle at 12% 76%, rgba(163, 230, 53, 0.18) 0%, transparent 38%),
    linear-gradient(180deg, #dcf4ff 0%, #effaff 48%, #e4f8f0 100%);
  min-height: 100%;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
}

::selection {
  background: var(--fk-ice);
  color: var(--fk-sky-900);
}

h1,
h2 {
  text-wrap: balance;
}

code {
  padding: 0.14rem 0.4rem;
  border-radius: 6px;
  background: #eaf7ff;
  border: 1px solid rgba(8, 122, 193, 0.16);
  color: var(--fk-sky-700);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86em;
}

.fk-shell {
  width: min(980px, calc(100% - 2rem));
  margin: 0 auto;
  padding: 1.25rem 0 3.5rem;
}

.fk-header {
  margin-bottom: 1.75rem;
}

.fk-nav {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.55rem 0.9rem;
  border-radius: 9999px;
  background: linear-gradient(
    180deg,
    rgba(244, 252, 255, 0.92) 0%,
    rgba(206, 241, 255, 0.78) 48%,
    rgba(174, 229, 252, 0.82) 52%,
    rgba(218, 246, 255, 0.9) 100%
  );
  border: 1px solid rgba(5, 92, 152, 0.34);
  backdrop-filter: blur(14px) saturate(165%);
  box-shadow:
    0 16px 36px -18px rgba(4, 42, 82, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.95),
    inset 0 0 0 1px rgba(255, 255, 255, 0.55);
}

.fk-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  font-weight: 750;
  color: var(--fk-sky-900);
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.85);
  text-decoration: none;
}

.fk-nav-links {
  display: flex;
  gap: 0.35rem;
}

.fk-nav-link {
  padding: 0.4rem 0.9rem;
  border-radius: 9999px;
  font-weight: 600;
  font-size: 0.92rem;
  color: var(--fk-ink-body);
  text-decoration: none;
  border: 1px solid transparent;
  transition: background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}

.fk-nav-link:hover {
  background: rgba(255, 255, 255, 0.72);
  border-color: rgba(5, 92, 152, 0.22);
  color: var(--fk-sky-900);
}

.fk-nav-link[aria-current='page'] {
  background: linear-gradient(180deg, #ffffff, #d9f3ff);
  border-color: rgba(2, 119, 189, 0.38);
  color: var(--fk-sky-900);
  box-shadow: 0 4px 12px -6px rgba(2, 119, 189, 0.35), inset 0 1px 0 #ffffff;
}

.fk-stack {
  display: grid;
  gap: 1.35rem;
}

.fk-hero {
  position: relative;
  overflow: hidden;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 1.75rem;
  align-items: center;
  padding: 2.25rem;
  border-radius: 26px;
  color: var(--fk-ink);
  background:
    radial-gradient(circle at 88% 14%, rgba(255, 250, 224, 0.92) 0%, transparent 34%),
    radial-gradient(circle at 18% 24%, rgba(125, 211, 252, 0.42) 0%, transparent 48%),
    radial-gradient(circle at 84% 92%, rgba(120, 200, 30, 0.3) 0%, transparent 42%),
    linear-gradient(160deg, #dff6ff 0%, #f3fbff 54%, #ddf7ec 100%);
  border: 1px solid rgba(5, 92, 152, 0.32);
  box-shadow:
    0 22px 48px -20px rgba(4, 42, 82, 0.26),
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    inset 0 0 0 1px rgba(255, 255, 255, 0.56);
}

.fk-hero-orb-wrap {
  position: relative;
  display: grid;
  place-items: center;
  padding: 0.95rem;
  border-radius: 50%;
  background: radial-gradient(
    circle at 38% 30%,
    rgba(255, 255, 255, 0.94) 0%,
    rgba(184, 238, 255, 0.62) 52%,
    rgba(56, 189, 248, 0.22) 100%
  );
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow:
    0 18px 36px -14px rgba(4, 42, 82, 0.32),
    0 0 0 5px rgba(255, 255, 255, 0.38),
    inset 0 2px 4px rgba(255, 255, 255, 0.95);
}

.fk-hero h1 {
  margin: 0.5rem 0 0;
  font-size: clamp(1.75rem, 3.2vw, 2.4rem);
  line-height: 1.12;
  letter-spacing: -0.025em;
  color: var(--fk-sky-900);
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.85);
}

.fk-lead {
  margin: 0.85rem 0 1.35rem;
  color: var(--fk-ink-body);
  max-width: 60ch;
}

.fk-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.26rem 0.82rem;
  border-radius: 9999px;
  font-size: 0.8rem;
  font-weight: 650;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.92), rgba(214, 245, 255, 0.84));
  border: 1px solid rgba(5, 92, 152, 0.26);
  color: var(--fk-sky-900);
  box-shadow: inset 0 1px 0 #ffffff;
  width: fit-content;
}

.fk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}

.fk-panel {
  padding: 1.55rem;
  border-radius: 20px;
}

.fk-panel-aqua {
  background: linear-gradient(180deg, #ffffff 0%, #eaf8ff 100%);
  border: 1px solid rgba(5, 92, 152, 0.22);
  box-shadow: 0 14px 32px -18px rgba(4, 42, 82, 0.2), inset 0 1px 0 #ffffff;
}

.fk-panel-ice {
  background: #ffffff;
  border: 1px solid rgba(5, 92, 152, 0.2);
  box-shadow: 0 14px 32px -18px rgba(4, 42, 82, 0.18), inset 0 1px 0 #ffffff;
}

.fk-panel-tech {
  position: relative;
  overflow: hidden;
  background:
    radial-gradient(circle at 90% 14%, rgba(34, 211, 238, 0.26), transparent 44%),
    radial-gradient(circle at 12% 88%, rgba(120, 200, 30, 0.2), transparent 42%),
    linear-gradient(155deg, #042344 0%, #07467a 100%);
  color: #eefaff;
  border: 1px solid rgba(153, 241, 255, 0.44);
  box-shadow: 0 22px 48px -20px rgba(3, 24, 48, 0.52), inset 0 1px 0 rgba(214, 246, 255, 0.45);
}

.fk-panel h2 {
  margin: 0 0 0.55rem;
  font-size: 1.15rem;
  color: var(--fk-sky-900);
}

.fk-panel-tech h2 {
  color: #ffffff;
}

.fk-muted {
  color: var(--fk-muted);
  margin-top: 0;
}

.fk-actions,
.fk-counter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
}

.fk-btn {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.6rem 1.2rem;
  border-radius: 9999px;
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 650;
  text-decoration: none;
  border: 1px solid transparent;
  cursor: pointer;
  transition: transform 140ms ease, filter 140ms ease, box-shadow 180ms ease;
}

.fk-btn::before {
  content: '';
  position: absolute;
  inset: 1px 2px auto 2px;
  height: 48%;
  border-radius: 9999px 9999px 50% 50% / 999px 999px 32% 32%;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.72), rgba(255, 255, 255, 0.12));
  pointer-events: none;
}

.fk-btn::after {
  content: '';
  position: absolute;
  inset: -20% auto -20% -65%;
  width: 48%;
  background: linear-gradient(105deg, transparent 0%, rgba(255, 255, 255, 0.46) 50%, transparent 100%);
  transform: translateX(0) skewX(-18deg);
  transition: transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
  pointer-events: none;
}

.fk-btn:hover {
  transform: translateY(-1px);
  filter: brightness(1.05);
}

.fk-btn:hover::after {
  transform: translateX(360%) skewX(-18deg);
}

.fk-btn:active {
  transform: translateY(1px) scale(0.985);
}

.fk-btn:focus-visible,
.fk-nav-link:focus-visible {
  outline: 2.5px solid var(--fk-sky-500);
  outline-offset: 2px;
}

.fk-btn-primary {
  color: #ffffff;
  text-shadow: 0 1px 2px rgba(2, 56, 98, 0.45);
  background: linear-gradient(180deg, #4cc9ff 0%, #0ea5e9 49%, #0277bd 51%, #0891d2 100%);
  border-color: rgba(2, 94, 152, 0.76);
  box-shadow: 0 8px 18px -8px rgba(2, 102, 165, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

.fk-btn-emerald {
  color: #062e14;
  text-shadow: 0 1px 0 rgba(236, 252, 203, 0.78);
  background: linear-gradient(180deg, #d9fa7a 0%, #86d61f 49%, #4d9e18 51%, #6cc628 100%);
  border-color: rgba(45, 116, 16, 0.7);
  box-shadow: 0 8px 18px -8px rgba(22, 132, 42, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

.fk-btn-glass {
  color: var(--fk-sky-900);
  background: linear-gradient(180deg, #ffffff 0%, #e4f6ff 100%);
  border-color: rgba(5, 92, 152, 0.3);
  box-shadow: 0 6px 14px -8px rgba(4, 42, 82, 0.22), inset 0 1px 0 #ffffff;
}

.fk-list {
  margin: 0;
  padding-left: 1.15rem;
  display: grid;
  gap: 0.48rem;
  color: var(--fk-muted);
}

.fk-files {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 0.75rem;
}

.fk-files > div {
  display: grid;
  gap: 0.25rem;
  padding: 0.85rem 0.95rem;
  border-radius: 14px;
  background: rgba(14, 165, 233, 0.18);
  border: 1px solid rgba(153, 241, 255, 0.28);
}

.fk-files code {
  background: rgba(3, 25, 50, 0.7);
  border-color: rgba(153, 241, 255, 0.32);
  color: #cdf873;
  width: fit-content;
}

.fk-files span {
  font-size: 0.84rem;
  color: #d8f4ff;
}

@media (max-width: 700px) {
  .fk-hero {
    grid-template-columns: minmax(0, 1fr);
    padding: 1.45rem;
  }
  .fk-hero-orb-wrap {
    justify-self: start;
  }
  .fk-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .fk-btn,
  .fk-btn::after,
  .fk-nav-link {
    transition: none;
  }
  .fk-btn:hover,
  .fk-btn:active {
    transform: none;
  }
  .fk-btn:hover::after {
    transform: none;
    opacity: 0;
  }
}
`;
}

/**
 * Scaffolds a minimal React + TypeScript + Vite 8 + FrankenKit starter application.
 */
export async function scaffoldProject(options: CreateProjectOptions): Promise<CreateProjectResult> {
  const resolvedDir = path.resolve(options.targetDir);
  const projectName = toValidPackageName(options.projectName ?? path.basename(resolvedDir));
  const ssr = options.ssr ?? false;

  await ensureTargetDirectory(resolvedDir, options.force ?? false);
  await mkdir(path.join(resolvedDir, 'src'), { recursive: true });
  await mkdir(path.join(resolvedDir, 'public'), { recursive: true });
  await mkdir(path.join(resolvedDir, 'app', 'routes'), { recursive: true });

  const files: ReadonlyArray<readonly [string, string]> = ssr
    ? [
        ['package.json', renderPackageJson(projectName, true)],
        ['tsconfig.json', renderTsconfig()],
        ['frankenkit.config.ts', renderFrankenKitConfig(true)],
        ['vite.config.ts', renderViteConfig()],
        ['index.html', renderIndexHtml(projectName)],
        ['public/favicon.svg', renderFaviconSvg()],
        ['src/main.tsx', renderSsrMainTsx()],
        ['src/index.css', renderIndexCss()],
        ['app/routes/_layout.tsx', renderRootLayoutTsx()],
        ['app/routes/_not-found.tsx', renderNotFoundRouteTsx()],
        ['app/routes/index.tsx', renderIndexRouteTsx(projectName)],
        ['app/routes/about.tsx', renderAboutRouteTsx()],
        ['.gitignore', renderGitignore()],
      ]
    : [
        ['package.json', renderPackageJson(projectName, false)],
        ['tsconfig.json', renderTsconfig()],
        ['frankenkit.config.ts', renderFrankenKitConfig(false)],
        ['vite.config.ts', renderViteConfig()],
        ['index.html', renderIndexHtml(projectName)],
        ['public/favicon.svg', renderFaviconSvg()],
        ['src/main.tsx', renderMainTsx()],
        ['src/App.tsx', renderAppTsx()],
        ['src/index.css', renderIndexCss()],
        ['app/routes/_layout.tsx', renderRootLayoutTsx()],
        ['app/routes/index.tsx', renderIndexRouteTsx(projectName)],
        ['app/routes/about.tsx', renderAboutRouteTsx()],
        ['.gitignore', renderGitignore()],
      ];

  await Promise.all(
    files.map(([relativePath, content]) =>
      writeFile(path.join(resolvedDir, relativePath), content, 'utf8'),
    ),
  );

  return {
    targetDir: resolvedDir,
    projectName,
    createdFiles: files.map(([relativePath]) => relativePath),
  };
}
