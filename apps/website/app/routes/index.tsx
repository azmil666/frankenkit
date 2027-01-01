import { useState, type ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import {
  CodeSplitIcon,
  FormFlowIcon,
  LayersStackIcon,
  ShieldLockIcon,
} from '../../src/components/AeroIcons.js';
import { BrandMark } from '../../src/components/BrandMark.js';
import { CodeBlock } from '../../src/components/CodeBlock.js';

interface ExampleTab {
  readonly id: string;
  readonly label: string;
  readonly filename: string;
  readonly language: string;
  readonly code: string;
}

const EXAMPLE_TABS: readonly ExampleTab[] = [
  {
    id: 'route',
    label: 'app/routes/users/[id].tsx',
    filename: 'app/routes/users/[id].tsx',
    language: 'tsx',
    code: `import type { ReactElement } from 'react';
import { Form, useLoaderData } from '@frankenkit/router';
import type { Route } from './+types/[id]';

export async function loader({ params }: Route.LoaderArgs) {
  return { userId: params.id, role: 'Maintainer' };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  return { updatedName: String(form.get('name') ?? '') };
}

export default function UserProfile(): ReactElement {
  const data = useLoaderData<typeof loader>();
  return (
    <section>
      <h1>User #{data.userId}</h1>
      <Form method="post">
        <input name="name" defaultValue={data.role} />
        <button type="submit">Save Profile</button>
      </Form>
    </section>
  );
}`,
  },
  {
    id: 'api',
    label: 'app/routes/api/health/route.ts',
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
  {
    id: 'middleware',
    label: 'app/routes/_middleware.ts',
    filename: 'app/routes/_middleware.ts',
    language: 'ts',
    code: `import type { FrankenKitMiddleware } from '@frankenkit/router';

declare module '@frankenkit/router' {
  interface FrankenKitAppLocals {
    requestId: string;
  }
}

const middleware: FrankenKitMiddleware = async (ctx, next) => {
  ctx.locals.requestId = crypto.randomUUID();
  const response = await next();
  response.headers.set('x-request-id', ctx.locals.requestId);
  return response;
};

export default middleware;`,
  },
  {
    id: 'config',
    label: 'frankenkit.config.ts',
    filename: 'frankenkit.config.ts',
    language: 'ts',
    code: `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
  security: {
    maxBodyBytes: 1_048_576,
    csrf: { enabled: true },
  },
});`,
  },
];

const PACKAGES = [
  { name: '@frankenkit/core', desc: 'Config schema, invariants & JSON validation' },
  { name: '@frankenkit/router', desc: 'Scanner, specificity matcher & <Form>' },
  { name: '@frankenkit/server', desc: 'Web Fetch handler, CSRF & RequestContext' },
  { name: '@frankenkit/react', desc: 'React 19 streaming SSR & hydrateFrankenKit()' },
  { name: '@frankenkit/vite', desc: 'Vite 8 plugin, AST route strip & diagnostics' },
  { name: '@frankenkit/node', desc: 'Descriptor-hardened static & HTTP server' },
  { name: 'create-frankenkit', desc: 'SPA & --ssr starter scaffolding CLI' },
  { name: '@frankenkit/cli', desc: 'dev, typegen, build, start & create' },
] as const;

export default function HomePage(): ReactElement {
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string>(EXAMPLE_TABS[0]?.id ?? 'route');

  const activeTab = EXAMPLE_TABS.find((t) => t.id === activeTabId) ?? EXAMPLE_TABS[0];

  const handleCopyInstall = (): void => {
    void navigator.clipboard.writeText('npm create frankenkit@latest').then(() => {
      setCopiedInstall(true);
      window.setTimeout(() => {
        setCopiedInstall(false);
      }, 1800);
    });
  };

  return (
    <>
      {/* 1. Sunlit Frutiger Aero Hero Environment */}
      <section className="fk-hero">
        <div className="fk-container fk-hero-grid">
          <div className="fk-aero-reveal">
            <span className="fk-aero-pill">
              <span className="fk-badge-dot" aria-hidden="true" />
              React 19 + Vite 8 + Web Fetch Standards (v0.1.0 pre-beta)
            </span>
            <h1>Composable React Architecture, Crystal-Clear Boundaries.</h1>
            <p className="fk-hero-lead">
              FrankenKit is an independent, ESM-only React framework pairing deterministic
              file-based routing and out-of-band typegen with opt-in streaming SSR, co-located
              loaders and actions, standalone API routes, and fail-closed security.
            </p>

            <div className="fk-install-bar" role="region" aria-label="Install FrankenKit">
              <code className="fk-install-cmd">
                <span className="fk-install-prompt" aria-hidden="true">
                  $
                </span>
                <span>npm create frankenkit@latest</span>
              </code>
              <button
                type="button"
                className={`fk-gel-btn fk-gel-btn--sm ${copiedInstall ? 'fk-gel-btn--meadow' : 'fk-gel-btn--sky'}`}
                data-copied={copiedInstall}
                onClick={handleCopyInstall}
              >
                <span>{copiedInstall ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>

            <div className="fk-hero-ctas">
              <Link to="/docs" className="fk-gel-btn fk-gel-btn--meadow">
                <span>Read the Docs</span>
              </Link>
              <Link to="/examples" className="fk-gel-btn fk-gel-btn--glass">
                <span>Explore Examples</span>
              </Link>
            </div>
          </div>

          <div className="fk-hero-visual fk-aero-reveal-delay" aria-hidden="true">
            <div className="fk-hero-orb-stage">
              <BrandMark size={124} />
            </div>
            <div className="fk-aero-window fk-hero-window">
              <div className="fk-aero-window-bar">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                  <LayersStackIcon size={15} />
                  <span>frankenkit.config.ts</span>
                </span>
                <span className="fk-orb-dots">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
              <div className="fk-aero-window-body">
                <div className="fk-orb-stack">
                  <div className="fk-orb-layer">
                    <strong>@frankenkit/router</strong>
                    <span>specificity + .frankenkit/types</span>
                  </div>
                  <div className="fk-orb-layer">
                    <strong>@frankenkit/vite</strong>
                    <span>AST route-strip + boundaries</span>
                  </div>
                  <div className="fk-orb-layer">
                    <strong>@frankenkit/server</strong>
                    <span>Web Fetch + CSRF + middleware</span>
                  </div>
                  <div className="fk-orb-layer">
                    <strong>@frankenkit/react</strong>
                    <span>streaming SSR + hydrateFrankenKit</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Framework Introduction & 8-Package Ecosystem */}
      <section className="fk-section fk-section-soft">
        <div className="fk-container">
          <h2 className="fk-section-title">Eight Focused Packages. Zero Hidden Magic.</h2>
          <p className="fk-section-desc">
            Start with a clean client-side SPA and opt into streaming SSR, server loaders, enhanced
            forms, and API middleware without rewriting your route tree.
          </p>
          <div className="fk-ecosystem-ribbon">
            {PACKAGES.map((pkg) => (
              <div key={pkg.name} className="fk-aero-panel fk-pkg-chip">
                <code>{pkg.name}</code>
                <p>{pkg.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Core Capabilities (Asymmetric Composition) */}
      <section className="fk-section">
        <div className="fk-container">
          <h2 className="fk-section-title">Built for Explicit Boundaries and Predictable Builds</h2>
          <div className="fk-cap-layout">
            <div className="fk-aero-ocean-glass fk-cap-spotlight">
              <h3>Compile-Time Guardrails</h3>
              <p>
                FrankenKit validates client and server boundaries during Vite transforms instead of
                waiting for production runtime crashes.
              </p>
              <ul style={{ paddingLeft: '1.2rem', marginBottom: 0 }}>
                <li>
                  <code>frankenkit:route-strip</code> strips <code>loader</code> and{' '}
                  <code>action</code> exports from browser bundles via AST analysis.
                </li>
                <li>
                  <code>frankenkit/server-only</code> and <code>*.server.*</code> fail client builds
                  immediately.
                </li>
                <li>
                  Client <code>process.env.*</code> access is blocked in favor of{' '}
                  <code>import.meta.env.VITE_*</code>.
                </li>
              </ul>
            </div>

            <div className="fk-cap-list">
              <div className="fk-aero-panel fk-cap-row">
                <div className="fk-aero-icon-badge" aria-hidden="true">
                  <CodeSplitIcon size={19} />
                </div>
                <div>
                  <h3>Out-of-Band Route Typegen</h3>
                  <p>
                    <code>frankenkit typegen</code> generates <code>.frankenkit/types/</code> so{' '}
                    <code>Route.LoaderArgs</code>, <code>href()</code>, and{' '}
                    <code>&lt;Link to&gt;</code> stay strictly typed.
                  </p>
                </div>
              </div>
              <div className="fk-aero-panel fk-cap-row">
                <div className="fk-aero-icon-badge fk-aero-icon-badge--aqua" aria-hidden="true">
                  <FormFlowIcon size={19} />
                </div>
                <div>
                  <h3>Native & Enhanced Mutations</h3>
                  <p>
                    HTML <code>&lt;Form&gt;</code> works without JavaScript and upgrades seamlessly
                    with <code>useNavigation()</code>, <code>useActionData()</code>, and active-tree
                    revalidation.
                  </p>
                </div>
              </div>
              <div className="fk-aero-panel fk-cap-row">
                <div className="fk-aero-icon-badge fk-aero-icon-badge--meadow" aria-hidden="true">
                  <ShieldLockIcon size={19} />
                </div>
                <div>
                  <h3>Fail-Closed Request Security</h3>
                  <p>
                    Strict CSRF origin checks, configurable <code>maxBodyBytes</code> limits, opt-in{' '}
                    <code>trustProxy</code>, and sanitized production 5xx responses.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Routing & Application Structure */}
      <section className="fk-section fk-section-soft">
        <div className="fk-container fk-split">
          <div>
            <h2 className="fk-section-title">Deterministic File-Based Routing</h2>
            <p className="fk-section-desc">
              Organize pages, nested <code>_layout.tsx</code> shells, <code>_error.tsx</code> /{' '}
              <code>_not-found.tsx</code> boundaries, co-located <code>route.ts</code> APIs, and{' '}
              <code>_middleware.ts</code> chains under <code>app/routes/</code>.
            </p>
            <Link
              to="/docs/[slug]"
              params={{ slug: 'routing' }}
              className="fk-gel-btn fk-gel-btn--sky"
            >
              <span>Explore Routing Docs</span>
            </Link>
          </div>
          <div className="fk-aero-window fk-diagram-frame">
            <div className="fk-aero-window-bar">
              <span>Routing &amp; Build Pipeline</span>
              <span className="fk-orb-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </div>
            <div className="fk-aero-window-body">
              <img
                src="/illustrations/routing-diagram.svg"
                alt="FrankenKit route scanning, typegen, AST route stripping, and client/server split diagram"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 5. Opt-In Streaming SSR */}
      <section className="fk-section fk-section-ocean">
        <div className="fk-container fk-split">
          <div className="fk-aero-ocean-glass fk-diagram-frame" style={{ padding: '6px' }}>
            <img
              src="/illustrations/ssr-stream-diagram.svg"
              alt="FrankenKit Web Fetch Request to React 19 streaming SSR and hydrateFrankenKit pipeline"
              style={{ borderRadius: '17px' }}
            />
          </div>
          <div>
            <h2 className="fk-section-title">React 19 Streams on Web Fetch Standards</h2>
            <p className="fk-section-desc">
              Flip <code>ssr: true</code> in <code>frankenkit.config.ts</code> to run parallel
              loaders, stream HTML via <code>renderToPipeableStream()</code>, hydrate cleanly with{' '}
              <code>hydrateFrankenKit()</code>, and deploy with <code>@frankenkit/node</code> or{' '}
              <code>docker/ssr.Dockerfile</code>.
            </p>
            <Link
              to="/docs/[slug]"
              params={{ slug: 'ssr' }}
              className="fk-gel-btn fk-gel-btn--meadow"
            >
              <span>Read SSR Guide</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 6. Developer Experience & Code Showcase */}
      <section className="fk-section">
        <div className="fk-container">
          <h2 className="fk-section-title">Real FrankenKit Modules, Clean TypeScript</h2>
          <p className="fk-section-desc">
            Inspect how routes, API endpoints, middleware locals, and configuration fit together in
            a single cohesive codebase.
          </p>

          <div className="fk-tabs" role="tablist" aria-label="FrankenKit code examples">
            {EXAMPLE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="fk-tab"
                aria-selected={tab.id === activeTab?.id}
                onClick={() => {
                  setActiveTabId(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab && (
            <div key={activeTab.id} className="fk-aero-reveal">
              <CodeBlock
                code={activeTab.code}
                filename={activeTab.filename}
                language={activeTab.language}
              />
            </div>
          )}
        </div>
      </section>

      {/* 7. Getting Started & Documentation CTA */}
      <section className="fk-section" style={{ paddingTop: '1rem' }}>
        <div className="fk-container">
          <div className="fk-cta-banner">
            <div>
              <h2 className="fk-section-title" style={{ color: '#ffffff', marginBottom: '0.4rem' }}>
                Ready to Build with FrankenKit?
              </h2>
              <p style={{ margin: 0, color: '#e0f6ff', maxWidth: '52ch' }}>
                Scaffold an SPA or streaming SSR starter in seconds, or dive straight into the
                complete developer documentation.
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <Link
                to="/docs/[slug]"
                params={{ slug: 'getting-started' }}
                className="fk-gel-btn fk-gel-btn--meadow"
              >
                <span>Get Started</span>
              </Link>
              <Link
                to="/docs/[slug]"
                params={{ slug: 'architecture' }}
                className="fk-gel-btn fk-gel-btn--glass-dark"
              >
                <span>Architecture Overview</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
