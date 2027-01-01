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
  --fk-ink: #071d38;
  --fk-muted: #2c4e70;
  --fk-ocean: #05264a;
  --fk-cobalt: #087ac1;
  --fk-aqua: #43d5e9;
  --fk-ice: #b8edfa;
  --fk-emerald: #18a879;
  --fk-lime: #9acd45;
  font-family: 'Segoe UI', 'Avenir Next', system-ui, -apple-system, sans-serif;
  line-height: 1.6;
  color: var(--fk-ink);
  background:
    radial-gradient(circle at 84% 10%, rgba(67, 213, 233, 0.34) 0%, transparent 40%),
    radial-gradient(circle at 14% 78%, rgba(24, 168, 121, 0.14) 0%, transparent 38%),
    #cdebfb;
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
  color: var(--fk-ocean);
}

h1,
h2 {
  text-wrap: balance;
}

code {
  padding: 0.12rem 0.38rem;
  border-radius: 6px;
  background: rgba(8, 122, 193, 0.12);
  color: #053b6e;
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.6rem 1rem;
  border-radius: 9999px;
  background: linear-gradient(180deg, rgba(8, 122, 193, 0.68), rgba(5, 38, 74, 0.9));
  border: 1px solid rgba(184, 237, 250, 0.45);
  backdrop-filter: blur(14px);
  box-shadow: 0 14px 32px -16px rgba(3, 24, 48, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.36);
}

.fk-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  font-weight: 750;
  color: #ffffff;
  text-decoration: none;
}

.fk-nav-links {
  display: flex;
  gap: 0.4rem;
}

.fk-nav-link {
  padding: 0.38rem 0.9rem;
  border-radius: 9999px;
  font-weight: 600;
  font-size: 0.92rem;
  color: #dcf4ff;
  text-decoration: none;
  transition: background-color 150ms ease;
}

.fk-nav-link:hover,
.fk-nav-link[aria-current='page'] {
  background: rgba(67, 213, 233, 0.24);
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3);
}

.fk-stack {
  display: grid;
  gap: 1.35rem;
}

.fk-hero {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 1.75rem;
  align-items: center;
  padding: 2.15rem;
  border-radius: 26px;
  color: #ffffff;
  background:
    radial-gradient(circle at 18% 35%, rgba(67, 213, 233, 0.28) 0%, transparent 46%),
    radial-gradient(circle at 88% 82%, rgba(24, 168, 121, 0.26) 0%, transparent 42%),
    var(--fk-ocean);
  border: 1px solid rgba(184, 237, 250, 0.46);
  box-shadow: 0 24px 54px -20px rgba(3, 24, 48, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.38);
}

.fk-hero-orb-wrap {
  position: relative;
  display: grid;
  place-items: center;
  padding: 0.95rem;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(67, 213, 233, 0.32) 0%, rgba(24, 168, 121, 0.14) 55%, transparent 72%);
  box-shadow: inset 0 0 0 1px rgba(184, 237, 250, 0.22);
  animation: fk-orb-float 7.5s ease-in-out infinite;
}

.fk-hero h1 {
  margin: 0.45rem 0 0;
  font-size: clamp(1.75rem, 3.2vw, 2.35rem);
  line-height: 1.15;
  letter-spacing: -0.02em;
}

.fk-lead {
  margin: 0.85rem 0 1.35rem;
  color: #dcf4ff;
  max-width: 60ch;
}

.fk-hero code {
  background: rgba(7, 29, 56, 0.72);
  color: #b8edfa;
  border: 1px solid rgba(67, 213, 233, 0.28);
}

.fk-pill {
  display: inline-block;
  padding: 0.24rem 0.75rem;
  border-radius: 9999px;
  font-size: 0.78rem;
  font-weight: 650;
  background: rgba(67, 213, 233, 0.2);
  border: 1px solid rgba(184, 237, 250, 0.44);
  color: #e6f9ff;
}

.fk-panel .fk-pill {
  background: #d7f1fc;
  color: #075b9a;
  border-color: rgba(8, 122, 193, 0.3);
  width: fit-content;
}

.fk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}

.fk-panel {
  padding: 1.55rem;
  border-radius: 22px;
  backdrop-filter: blur(12px);
}

.fk-panel-aqua {
  background: rgba(196, 236, 252, 0.78);
  border: 1px solid rgba(8, 122, 193, 0.28);
  box-shadow: 0 16px 36px -20px rgba(5, 38, 74, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

.fk-panel-ice {
  background: rgba(242, 250, 255, 0.88);
  border: 1px solid rgba(8, 122, 193, 0.22);
  box-shadow: 0 16px 36px -20px rgba(5, 38, 74, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

.fk-panel-tech {
  background:
    radial-gradient(circle at 92% 16%, rgba(67, 213, 233, 0.16), transparent 44%),
    var(--fk-ink);
  color: #e6f7ff;
  border: 1px solid rgba(67, 213, 233, 0.34);
  box-shadow: 0 20px 44px -22px rgba(3, 24, 48, 0.65);
}

.fk-panel h2 {
  margin: 0 0 0.55rem;
  font-size: 1.15rem;
  color: #05264a;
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.58rem 1.15rem;
  border-radius: 9999px;
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 650;
  text-decoration: none;
  border: 1px solid transparent;
  cursor: pointer;
  transition: transform 140ms ease, filter 140ms ease, box-shadow 140ms ease;
}

.fk-btn:active {
  transform: translateY(1px);
}

.fk-btn-primary {
  color: #ffffff;
  background: linear-gradient(180deg, #1ca7e8, #075b9a);
  border-color: rgba(184, 237, 250, 0.68);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.68);
}

.fk-btn-emerald {
  color: #ffffff;
  background: linear-gradient(180deg, #24c38e, #18a879);
  border-color: rgba(167, 243, 208, 0.72);
  box-shadow:
    0 10px 22px -10px rgba(24, 168, 121, 0.65),
    inset 0 1px 0 rgba(255, 255, 255, 0.65);
}

.fk-btn-glass {
  color: #05264a;
  background: rgba(255, 255, 255, 0.76);
  border-color: rgba(8, 122, 193, 0.28);
}

.fk-hero .fk-btn-glass {
  color: #ffffff;
  background: rgba(67, 213, 233, 0.16);
  border-color: rgba(184, 237, 250, 0.48);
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
  background: rgba(8, 122, 193, 0.18);
  border: 1px solid rgba(184, 237, 250, 0.24);
}

.fk-files code {
  background: rgba(5, 38, 74, 0.75);
  color: #43d5e9;
  width: fit-content;
}

.fk-files span {
  font-size: 0.84rem;
  color: #b8edfa;
}

@keyframes fk-orb-float {
  0%,
  100% {
    transform: translateY(0px);
  }
  50% {
    transform: translateY(-6px);
  }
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
  .fk-btn {
    transition: none;
  }
  .fk-hero-orb-wrap {
    animation: none;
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
