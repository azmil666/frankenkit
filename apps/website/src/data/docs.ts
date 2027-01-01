export interface DocCodeSnippet {
  readonly filename?: string;
  readonly language?: string;
  readonly code: string;
}

export interface DocTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface DocSection {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly bullets?: readonly string[];
  readonly code?: DocCodeSnippet;
  readonly table?: DocTable;
}

export interface DocPage {
  readonly slug: string;
  readonly category: 'Start' | 'Core' | 'Server & Security' | 'Operations';
  readonly title: string;
  readonly summary: string;
  readonly sections: readonly DocSection[];
}

export const DOC_PAGES: readonly DocPage[] = [
  {
    slug: 'getting-started',
    category: 'Start',
    title: 'Getting Started',
    summary:
      'Scaffold a new SPA or streaming SSR FrankenKit application, generate route types, and run the Vite 8 development server.',
    sections: [
      {
        id: 'create-app',
        heading: 'Create a New Application',
        paragraphs: [
          'FrankenKit requires Node.js >= 22.12.0 and supports both client-rendered SPAs and opt-in streaming SSR applications out of the box.',
          'Note: FrankenKit packages (0.1.0) are currently pre-beta and verified via local tarballs and an isolated npm registry; public npm publishing is scheduled for release bootstrap.',
        ],
        code: {
          filename: 'terminal',
          language: 'bash',
          code: `npm create frankenkit@latest
# Or scaffold with opt-in streaming SSR enabled:
npm create frankenkit@latest my-ssr-app -- --ssr`,
        },
      },
      {
        id: 'cli-commands',
        heading: 'CLI Commands (@frankenkit/cli)',
        paragraphs: [
          'Every scaffolded project wires the frankenkit CLI into package.json scripts for development, out-of-band type generation, production builds, and SSR serving.',
        ],
        table: {
          headers: ['Command', 'Purpose'],
          rows: [
            [
              'frankenkit create [dir] [--ssr] [--force]',
              'Scaffold a new React 19 + Vite 8 + TypeScript starter',
            ],
            ['frankenkit dev', 'Start Vite 8 development server (with dev SSR when ssr: true)'],
            [
              'frankenkit typegen',
              'Generate .frankenkit/types/ route declarations without starting Vite',
            ],
            [
              'frankenkit build [--diagnostics]',
              'Build client (and server when ssr: true) bundles',
            ],
            [
              'frankenkit start',
              'Start @frankenkit/node production HTTP server (requires ssr: true)',
            ],
          ],
        },
      },
      {
        id: 'monorepo-quickstart',
        heading: 'Running Inside This Monorepo',
        paragraphs: [
          'Inside the FrankenKit workspace, install dependencies with pnpm, build all eight packages, and launch the SSR example.',
        ],
        code: {
          filename: 'terminal',
          language: 'bash',
          code: `pnpm install
pnpm build
pnpm --filter frankenkit-example-ssr dev`,
        },
      },
    ],
  },
  {
    slug: 'routing',
    category: 'Start',
    title: 'File-Based Routing & Typegen',
    summary:
      'Deterministic specificity-ranked routing under app/routes/ with layouts, dynamic segments, catch-all routes, and .frankenkit/types/ generation.',
    sections: [
      {
        id: 'route-conventions',
        heading: 'Route File Conventions',
        paragraphs: [
          '@frankenkit/router scans app/routes/ and ranks routes deterministically by segment specificity: static > dynamic ([id]) > catch-all ([...slug]).',
        ],
        table: {
          headers: ['File Path', 'URL Pattern', 'Role'],
          rows: [
            ['app/routes/_layout.tsx', 'Parent wrapper', 'Shared layout rendering <Outlet />'],
            ['app/routes/index.tsx', '/', 'Index page route'],
            ['app/routes/users/[id].tsx', '/users/:id', 'Dynamic parameter route'],
            ['app/routes/docs/[...slug].tsx', '/docs/*', 'Catch-all route'],
            ['app/routes/(marketing)/about.tsx', '/about', 'Route group (omitted from URL)'],
            ['app/routes/_error.tsx', 'Error boundary', 'Nearest-ancestor route error fallback'],
            ['app/routes/_not-found.tsx', '404 boundary', 'Nearest-ancestor 404 fallback'],
          ],
        },
      },
      {
        id: 'typegen-safety',
        heading: 'Out-of-Band Type Generation',
        paragraphs: [
          'frankenkit typegen writes per-route ./+types/<name>.d.ts declarations and .frankenkit/types/routes.d.ts so Route.LoaderArgs, Route.ActionArgs, Route.ComponentProps, href(), and <Link to="..."> are strictly type-checked.',
        ],
        code: {
          filename: 'app/routes/users/[id].tsx',
          language: 'tsx',
          code: `import type { ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import type { Route } from './+types/[id]';

export default function UserPage({ params }: Route.ComponentProps): ReactElement {
  return (
    <section>
      <h1>User {params.id}</h1>
      <Link to="/users/[id]" params={{ id: '42' }}>
        View #42
      </Link>
    </section>
  );
}`,
        },
      },
    ],
  },
  {
    slug: 'data-and-actions',
    category: 'Core',
    title: 'Loaders, Actions & Forms',
    summary:
      'Co-located server loaders and actions with AST client stripping, JSON serializability checks, progressive <Form> enhancement, and automatic revalidation.',
    sections: [
      {
        id: 'route-loaders',
        heading: 'Route Loaders & __frankenkit/data',
        paragraphs: [
          'Export an async loader function from any route or _layout.tsx module. During SSR, matched ancestor and leaf loaders execute in parallel and serialize into #__FRANKENKIT_DATA__.',
          'During client-side navigations, @frankenkit/router fetches ${base}__frankenkit/data?url=... instead of re-executing server code in the browser. All loader payloads are validated with assertJsonSerializable().',
        ],
        code: {
          filename: 'app/routes/dashboard.tsx',
          language: 'tsx',
          code: `import { useLoaderData } from '@frankenkit/router';
import type { Route } from './+types/dashboard';

export async function loader({ request }: Route.LoaderArgs) {
  return { serverTime: new Date().toISOString(), url: request.url };
}

export default function DashboardPage() {
  const data = useLoaderData<Route.LoaderData>();
  return <p>Loaded at {data.serverTime}</p>;
}`,
        },
      },
      {
        id: 'actions-and-forms',
        heading: 'Native & Enhanced <Form> Actions',
        paragraphs: [
          'Export an action function to handle POST, PUT, PATCH, and DELETE mutations. Native HTML <form method="post"> submissions work even with JavaScript disabled, while <Form> intercepts submissions in hydrated apps with useNavigation(), useActionData(), and automatic active-tree loader revalidation.',
        ],
        code: {
          filename: 'app/routes/contact.tsx',
          language: 'tsx',
          code: `import { Form, useActionData, useNavigation } from '@frankenkit/router';
import { redirect } from '@frankenkit/server';
import type { Route } from './+types/contact';

export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();
  const email = String(formData.get('email') ?? '').trim();
  if (!email) return { error: 'Email is required.' };
  return redirect('/thanks', 303);
}

export default function ContactPage() {
  const actionData = useActionData<Route.ActionData>();
  const navigation = useNavigation();
  return (
    <Form method="post">
      <input name="email" type="email" />
      {actionData?.error && <p role="alert">{actionData.error}</p>}
      <button type="submit" disabled={navigation.state === 'submitting'}>
        Send
      </button>
    </Form>
  );
}`,
        },
      },
    ],
  },
  {
    slug: 'ssr',
    category: 'Core',
    title: 'Server-Side Rendering (SSR)',
    summary:
      'Opt-in React 19 streaming SSR with renderFrankenKitToStream(), hydrateFrankenKit(), dev SSR FOUC prevention, and base-path handling.',
    sections: [
      {
        id: 'opt-in-ssr',
        heading: 'Enabling Opt-In SSR',
        paragraphs: [
          'FrankenKit defaults to client-side SPA mode (ssr: false). Set ssr: true in frankenkit.config.ts and switch src/main.tsx to hydrateFrankenKit() from @frankenkit/react/client.',
        ],
        code: {
          filename: 'frankenkit.config.ts',
          language: 'ts',
          code: `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
});`,
        },
      },
      {
        id: 'client-hydration',
        heading: 'Client Hydration & History',
        paragraphs: [
          'hydrateFrankenKit() reads #__FRANKENKIT_DATA__ (including data.base, loaderData, and actionData), preloads matched route/layout modules, and hydrates #root via React 19 hydrateRoot() while preserving browser history, query strings, and URL hash fragments.',
        ],
        code: {
          filename: 'src/main.tsx',
          language: 'tsx',
          code: `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';

void hydrateFrankenKit({
  manifest: routes.manifest,
  modules: routes.modules,
});`,
        },
      },
      {
        id: 'troubleshooting',
        heading: 'SSR Troubleshooting',
        paragraphs: [
          'Base path 404s: ensure base in frankenkit.config.ts matches the URL prefix you request (e.g. base: "/app/") and rebuild after changing base. hydrateFrankenKit({ manifest, modules }) reads data.base automatically from #__FRANKENKIT_DATA__.',
          'CSS flash in dev: CSS imported in matched route/layout modules is collected automatically from Vite moduleGraph during dev SSR and from the client manifest in production.',
        ],
      },
    ],
  },
  {
    slug: 'api-and-middleware',
    category: 'Server & Security',
    title: 'API Routes & Middleware',
    summary:
      'Co-located route.ts HTTP endpoints, directory-scoped _middleware.ts chains, RequestContext AsyncLocalStorage, and typed FrankenKitAppLocals.',
    sections: [
      {
        id: 'api-routes',
        heading: 'API Routes (route.ts / route.js)',
        paragraphs: [
          'API routes require ssr: true in frankenkit.config.ts and are isolated inside virtual:frankenkit/server-routes so they never enter client bundles.',
          'Export named HTTP handlers: GET, HEAD (auto-falls back to GET with stripped body), POST, PUT, PATCH, DELETE, and OPTIONS (auto-204 with Allow header when omitted).',
        ],
        code: {
          filename: 'app/routes/api/health/route.ts',
          language: 'ts',
          code: `import type { Route } from './+types/route';

export async function GET({ locals }: Route.ApiArgs): Promise<Response> {
  return Response.json({
    ok: true,
    requestId: locals.requestId,
  });
}`,
        },
      },
      {
        id: 'middleware',
        heading: 'Middleware (_middleware.ts) & Locals',
        paragraphs: [
          'Middleware runs outer-to-inner for both page and API requests. Call next() at most once and return or await its Response; unhandled downstream rejections propagate to the request error handler.',
          'Extend FrankenKitAppLocals via module augmentation on @frankenkit/router so middleware, loaders, actions, and API handlers share strict types.',
        ],
        code: {
          filename: 'app/routes/_middleware.ts',
          language: 'ts',
          code: `import type { FrankenKitMiddleware } from '@frankenkit/router';

declare module '@frankenkit/router' {
  interface FrankenKitAppLocals {
    requestId: string;
  }
}

const requestIdMiddleware: FrankenKitMiddleware = async (ctx, next) => {
  ctx.locals.requestId = crypto.randomUUID();
  const res = await next();
  res.headers.set('x-request-id', ctx.locals.requestId);
  return res;
};

export default requestIdMiddleware;`,
        },
      },
    ],
  },
  {
    slug: 'boundaries-and-security',
    category: 'Server & Security',
    title: 'Module Boundaries & Security',
    summary:
      'AST-based server export stripping, compile-time import guards, fail-closed CSRF protection, origin resolution, body limits, and 5xx sanitization.',
    sections: [
      {
        id: 'module-boundaries',
        heading: 'Server / Client Module Boundaries',
        paragraphs: [
          'FrankenKit enforces boundaries at compile time in both dev and production builds:',
        ],
        bullets: [
          'frankenkit:route-strip removes loader and action exports (and server-only imports used exclusively by them) from client route modules.',
          'frankenkit/server-only and *.server.* fail the client build if imported into browser modules.',
          'frankenkit/client-only and *.client.* fail the SSR build if imported into server modules.',
          'process.env.* access in client modules is rejected at build time; use import.meta.env.VITE_* for browser-exposed variables.',
        ],
      },
      {
        id: 'security-hardening',
        heading: 'CSRF, Origin, Body Limits & Sanitization',
        paragraphs: [
          'Mutation requests (POST, PUT, PATCH, DELETE) enforce strict fail-closed CSRF origin validation by default. Non-cookie API routes may explicitly opt out with export const csrf = false (validated statically).',
          'Body streams enforce security.maxBodyBytes (default 1 MiB, returning 413 Payload Too Large), and production mode sanitizes 500–599 responses so internal stack traces never leak.',
        ],
      },
    ],
  },
  {
    slug: 'configuration',
    category: 'Operations',
    title: 'Configuration Reference',
    summary: 'Complete reference for frankenkit.config.ts options validated by @frankenkit/core.',
    sections: [
      {
        id: 'config-schema',
        heading: 'frankenkit.config.ts Options',
        paragraphs: [
          'Use defineConfig() from @frankenkit/core for typed configuration in frankenkit.config.ts.',
        ],
        table: {
          headers: ['Option', 'Default', 'Description'],
          rows: [
            [
              'routesDir',
              "'app/routes'",
              'Directory containing route, layout, API, and middleware files',
            ],
            ['outDir', "'dist'", 'Output directory for production builds'],
            ['base', "'/'", 'Public URL base path'],
            ['ssr', 'false', 'Enable opt-in SSR client + server builds and dev SSR'],
            [
              'server.host / port',
              "'localhost' / 3000",
              'Development server host and preferred port',
            ],
            [
              'build.sourcemap / minify / manifest',
              'false / true / false',
              'Production build tuning',
            ],
            ['security.maxBodyBytes', '1_048_576', 'Maximum mutation request body size in bytes'],
            [
              'security.csrf.enabled / allowedOrigins',
              'true / []',
              'Strict CSRF validation and allowed cross-origins',
            ],
            [
              'security.origin / trustProxy',
              'undefined / false',
              'Explicit public origin or X-Forwarded-* proxy trust',
            ],
          ],
        },
      },
    ],
  },
  {
    slug: 'deployment',
    category: 'Operations',
    title: 'Production, Node & Docker',
    summary:
      'Run production SSR builds with @frankenkit/node, inspect route-level bundle diagnostics, and deploy multi-stage Docker containers.',
    sections: [
      {
        id: 'node-server',
        heading: 'Node Production Server (@frankenkit/node)',
        paragraphs: [
          'frankenkit start runs startNodeServer(), serving static assets with descriptor-hardened fs/promises.open() + FileHandle streaming, handling SIGINT/SIGTERM gracefully, and closing upgraded sockets after shutdownTimeoutMs.',
        ],
        code: {
          filename: 'terminal',
          language: 'bash',
          code: `frankenkit build --diagnostics
frankenkit start`,
        },
      },
      {
        id: 'docker-ssr',
        heading: 'Docker SSR Deployment',
        paragraphs: [
          'docker/ssr.Dockerfile provides a multi-stage Node 22 slim image using pnpm deploy --prod --legacy for the SSR app and @frankenkit/cli, exposing port 3000 with STOPSIGNAL SIGTERM.',
        ],
        code: {
          filename: 'terminal',
          language: 'bash',
          code: `docker build -f docker/ssr.Dockerfile -t frankenkit-ssr .
docker run --rm -p 3000:3000 frankenkit-ssr`,
        },
      },
    ],
  },
  {
    slug: 'architecture',
    category: 'Operations',
    title: 'Architecture & Packages',
    summary:
      'Acyclic 8-package ESM monorepo built on Vite 8, React 19, and Web Fetch standards, verified through Milestone 8.',
    sections: [
      {
        id: 'package-inventory',
        heading: 'Eight Coordinated Packages (0.1.0)',
        paragraphs: [
          'Every package is pure ESM, strictly typed, and shares lockstep versioning at 0.1.0.',
        ],
        table: {
          headers: ['Package', 'Responsibility'],
          rows: [
            [
              '@frankenkit/core',
              'Config schema/validation, FrankenKitError, invariant, JSON serializability',
            ],
            [
              '@frankenkit/router',
              'Scanner, specificity matcher, <FrankenKitRouter>, <Link>, <Form>, hooks, typegen',
            ],
            [
              '@frankenkit/server',
              'Web Fetch createFrankenKitHandler(), RequestContext, CSRF, body limits',
            ],
            [
              '@frankenkit/react',
              'React 19 renderFrankenKitToStream(), <Html>/<Head>/<Meta>/<Links>/<Scripts>, hydrateFrankenKit()',
            ],
            [
              '@frankenkit/vite',
              'frankenkit() Vite 8 plugin, virtual modules, AST route-strip, bundle diagnostics',
            ],
            [
              '@frankenkit/node',
              'Node HTTP <-> Fetch bridge, descriptor-hardened static server, shutdown',
            ],
            ['create-frankenkit', 'Standalone SPA and --ssr starter scaffolding CLI'],
            ['@frankenkit/cli', 'frankenkit create, dev, build, start, and typegen CLI'],
          ],
        },
      },
    ],
  },
];

export function findDocPage(slug: string | undefined): DocPage {
  const fallback = DOC_PAGES[0];
  if (!fallback) {
    throw new Error('DOC_PAGES cannot be empty');
  }
  if (!slug) {
    return fallback;
  }
  return DOC_PAGES.find((page) => page.slug === slug) ?? fallback;
}
