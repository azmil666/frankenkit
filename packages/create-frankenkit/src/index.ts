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
    .replace(/^[._]/, '')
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
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      await mkdir(targetDir, { recursive: true });
      return;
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
    <linearGradient id="fk-fav-shell" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0ea5e9" />
      <stop offset="55%" stop-color="#0284c7" />
      <stop offset="100%" stop-color="#03396c" />
    </linearGradient>
    <linearGradient id="fk-fav-sheen" x1="32" y1="5" x2="32" y2="33" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.82" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.04" />
    </linearGradient>
    <linearGradient id="fk-fav-b" x1="32" y1="16" x2="48" y2="34" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#bef264" />
      <stop offset="100%" stop-color="#10b981" />
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#fk-fav-shell)" />
  <rect x="5" y="5" width="54" height="54" rx="15" stroke="#bae6fd" stroke-opacity="0.7" stroke-width="1.5" />
  <path d="M10 18C10 11.373 15.373 6 22 6H42C48.627 6 54 11.373 54 18V23C45 27.5 19 27.5 10 23V18Z" fill="url(#fk-fav-sheen)" />
  <rect x="16" y="16" width="15" height="15" rx="4.5" fill="#e0f7ff" />
  <rect x="33" y="16" width="15" height="15" rx="4.5" fill="url(#fk-fav-b)" />
  <rect x="16" y="33" width="32" height="15" rx="4.5" fill="#38bdf8" />
  <path d="M27 23.5H37M32 23.5V40" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" />
  <circle cx="32" cy="31.5" r="3.2" fill="#ffffff" />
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
        <div className="fk-hero-top">
          <img src="/favicon.svg" alt="FrankenKit logo" width={54} height={54} />
          <div>
            <span className="fk-pill">Running on Vite 8 + React 19</span>
            <h1>${projectName}</h1>
          </div>
        </div>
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
      </section>

      <section className="fk-grid">
        <div className="fk-panel">
          <h2>Interactive Counter</h2>
          <p className="fk-muted">
            Verify client reactivity and Fast Refresh in development or hydrated SSR.
          </p>
          <div className="fk-counter-row">
            <button
              type="button"
              className="fk-btn fk-btn-lime"
              onClick={() => setCount((c) => c + 1)}
            >
              Count: {count}
            </button>
            <button type="button" className="fk-btn fk-btn-glass" onClick={() => setCount(0)}>
              Reset
            </button>
          </div>
        </div>

        <div className="fk-panel">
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

      <section className="fk-panel">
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
    <section className="fk-panel fk-stack" data-route={destination}>
      <span className="fk-pill">File-Based Route</span>
      <h1>About</h1>
      <p>
        Type-safe client routing with automatic <code>.frankenkit/types/</code> generation. Add
        dynamic segments like <code>app/routes/users/[id].tsx</code> or co-located{' '}
        <code>loader</code> and <code>action</code> exports as your app grows.
      </p>
      <div>
        <Link to="/" className="fk-btn fk-btn-primary">
          Back to Home
        </Link>
      </div>
    </section>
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
  --fk-ink: #07203a;
  --fk-muted: #3c5b78;
  --fk-sky: #0ea5e9;
  --fk-ocean: #0284c7;
  --fk-lime: #84cc16;
  font-family: 'Segoe UI', 'Avenir Next', system-ui, -apple-system, sans-serif;
  line-height: 1.6;
  color: var(--fk-ink);
  background: radial-gradient(circle at 82% 8%, #d8f4ff 0%, transparent 40%),
    linear-gradient(180deg, #dff4ff 0%, #f3faff 48%, #ffffff 100%);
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

code {
  padding: 0.12rem 0.38rem;
  border-radius: 6px;
  background: #e6f4ff;
  color: #035388;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86em;
}

.fk-shell {
  width: min(960px, calc(100% - 2rem));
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
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.92), rgba(226, 245, 255, 0.82));
  border: 1px solid rgba(56, 189, 248, 0.45);
  backdrop-filter: blur(12px);
  box-shadow: 0 12px 30px -16px rgba(3, 57, 108, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

.fk-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  font-weight: 750;
  color: #03396c;
  text-decoration: none;
}

.fk-nav-links {
  display: flex;
  gap: 0.4rem;
}

.fk-nav-link {
  padding: 0.38rem 0.85rem;
  border-radius: 9999px;
  font-weight: 600;
  font-size: 0.92rem;
  color: #1e4266;
  text-decoration: none;
}

.fk-nav-link:hover {
  background: rgba(186, 230, 253, 0.55);
}

.fk-stack {
  display: grid;
  gap: 1.35rem;
}

.fk-hero {
  padding: 2rem;
  border-radius: 24px;
  color: #ffffff;
  background: radial-gradient(circle at 86% 18%, rgba(163, 230, 53, 0.32), transparent 42%),
    linear-gradient(145deg, #03254c 0%, #0284c7 68%, #38bdf8 100%);
  border: 1px solid rgba(186, 230, 253, 0.55);
  box-shadow: 0 22px 46px -20px rgba(3, 37, 76, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.45);
}

.fk-hero-top {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.fk-hero h1 {
  margin: 0.35rem 0 0;
  font-size: clamp(1.6rem, 3vw, 2.2rem);
  line-height: 1.15;
}

.fk-lead {
  margin: 1rem 0 1.4rem;
  color: #e2f4ff;
  max-width: 62ch;
}

.fk-hero code {
  background: rgba(2, 21, 43, 0.48);
  color: #bef264;
}

.fk-pill {
  display: inline-block;
  padding: 0.22rem 0.68rem;
  border-radius: 9999px;
  font-size: 0.78rem;
  font-weight: 650;
  background: rgba(255, 255, 255, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.42);
}

.fk-panel .fk-pill {
  background: #e0f2fe;
  color: #0369a1;
  border-color: #bae6fd;
  width: fit-content;
}

.fk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}

.fk-panel {
  padding: 1.5rem;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.84);
  border: 1px solid rgba(56, 189, 248, 0.28);
  backdrop-filter: blur(12px);
  box-shadow: 0 16px 36px -22px rgba(3, 37, 76, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

.fk-panel h2 {
  margin: 0 0 0.5rem;
  font-size: 1.15rem;
  color: #03396c;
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
  padding: 0.58rem 1.1rem;
  border-radius: 9999px;
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 650;
  text-decoration: none;
  border: 1px solid transparent;
  cursor: pointer;
  transition: transform 140ms ease, filter 140ms ease;
}

.fk-btn:active {
  transform: translateY(1px);
}

.fk-btn-primary {
  color: #ffffff;
  background: linear-gradient(180deg, #38bdf8, #0284c7);
  border-color: rgba(186, 230, 253, 0.7);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.75);
}

.fk-btn-lime {
  color: #052e16;
  background: linear-gradient(180deg, #d9f99d, #84cc16);
  border-color: rgba(236, 252, 203, 0.85);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8);
}

.fk-btn-glass {
  color: #07203a;
  background: rgba(255, 255, 255, 0.78);
  border-color: rgba(14, 116, 144, 0.25);
}

.fk-hero .fk-btn-glass {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.16);
  border-color: rgba(186, 230, 253, 0.5);
}

.fk-list {
  margin: 0;
  padding-left: 1.15rem;
  display: grid;
  gap: 0.45rem;
  color: var(--fk-muted);
}

.fk-files {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 0.75rem;
}

.fk-files > div {
  display: grid;
  gap: 0.2rem;
  padding: 0.75rem 0.9rem;
  border-radius: 12px;
  background: #f4fbff;
  border: 1px solid #d2ecfb;
}

.fk-files span {
  font-size: 0.84rem;
  color: var(--fk-muted);
}

@media (max-width: 700px) {
  .fk-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .fk-hero {
    padding: 1.4rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fk-btn {
    transition: none;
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
