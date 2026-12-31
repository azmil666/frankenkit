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

function renderIndexHtml(projectName: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${projectName}</title>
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
    <section>
      <h1>404 — Page Not Found</h1>
      <p>The requested route does not exist.</p>
      <Link to="/">Return Home</Link>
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
`;
}

function renderIndexRouteTsx(projectName: string): string {
  return `import type { ReactElement } from 'react';
import type { Route } from './+types/index';

export default function HomePage(): ReactElement {
  const destination: Route.Destination = '/';
  return (
    <section data-route={destination}>
      <h1>${projectName}</h1>
      <p>File-based routing powered by @frankenkit/router and virtual:frankenkit/routes.</p>
    </section>
  );
}
`;
}

function renderAboutRouteTsx(): string {
  return `import type { ReactElement } from 'react';
import type { Route } from './+types/about';

export default function AboutPage(): ReactElement {
  const destination: Route.Destination = '/about';
  return (
    <section data-route={destination}>
      <h1>About</h1>
      <p>Type-safe client routing with automatic .frankenkit/types/ generation.</p>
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
  font-family: system-ui, -apple-system, sans-serif;
  line-height: 1.5;
  color: #111827;
  background-color: #ffffff;
}

body {
  margin: 0;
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
  await mkdir(path.join(resolvedDir, 'app', 'routes'), { recursive: true });

  const files: ReadonlyArray<readonly [string, string]> = ssr
    ? [
        ['package.json', renderPackageJson(projectName, true)],
        ['tsconfig.json', renderTsconfig()],
        ['frankenkit.config.ts', renderFrankenKitConfig(true)],
        ['vite.config.ts', renderViteConfig()],
        ['index.html', renderIndexHtml(projectName)],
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
