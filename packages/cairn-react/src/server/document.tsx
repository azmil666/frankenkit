import { CairnError } from '@cairn/core';
import type { ClientAssetManifest } from '@cairn/server';
import {
  createContext,
  useContext,
  type HtmlHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  CAIRN_HYDRATION_DATA_ID,
  serializeHydrationData,
  type CairnHydrationData,
} from '../shared/hydration-data.js';

/**
 * Metadata descriptor rendered by `<Meta />`.
 */
export interface CairnMetaDescriptor {
  readonly name?: string | undefined;
  readonly property?: string | undefined;
  readonly httpEquiv?: string | undefined;
  readonly content: string;
}

/**
 * Link descriptor rendered by `<Links />`.
 */
export interface CairnLinkDescriptor {
  readonly rel: string;
  readonly href: string;
  readonly as?: string | undefined;
  readonly crossOrigin?: '' | 'anonymous' | 'use-credentials' | undefined;
}

/**
 * Document shell context provided during SSR rendering.
 */
export interface CairnDocumentContextValue {
  readonly clientManifest: ClientAssetManifest;
  readonly routeId: string | null;
  readonly hydrationData: CairnHydrationData;
  readonly title?: string | undefined;
  readonly meta?: readonly CairnMetaDescriptor[] | undefined;
  readonly links?: readonly CairnLinkDescriptor[] | undefined;
  readonly nonce?: string | undefined;
}

const CairnDocumentContext = createContext<CairnDocumentContextValue | undefined>(undefined);

function useDocumentContext(componentName: string): CairnDocumentContextValue {
  const ctx = useContext(CairnDocumentContext);
  if (!ctx) {
    throw new CairnError(`<${componentName} /> must be rendered inside a Cairn SSR document.`, {
      code: 'CAIRN_DOCUMENT_CONTEXT_MISSING',
      statusCode: 500,
    });
  }
  return ctx;
}

/**
 * Internal provider supplying `CairnDocumentContextValue` to `<Meta />`, `<Links />`, and `<Scripts />`.
 */
export function CairnDocumentProvider({
  value,
  children,
}: {
  readonly value: CairnDocumentContextValue;
  readonly children: ReactNode;
}): ReactElement {
  return <CairnDocumentContext.Provider value={value}>{children}</CairnDocumentContext.Provider>;
}

function isSafeAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return false;
  }
  // Allow relative/root-relative paths and http(s) URLs; reject javascript:/data:/vbscript:
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  return /^https?:\/\//i.test(trimmed);
}

/**
 * Props for `<Html />`.
 */
export interface HtmlProps extends HtmlHTMLAttributes<HTMLHtmlElement> {
  readonly children: ReactNode;
}

/**
 * Root HTML document element for Cairn SSR.
 */
export function Html({ lang = 'en', children, ...rest }: HtmlProps): ReactElement {
  return (
    <html lang={lang} {...rest}>
      {children}
    </html>
  );
}

/**
 * Props for `<Head />`.
 */
export interface HeadProps {
  readonly children?: ReactNode;
}

/**
 * Document `<head>` wrapper for Cairn SSR.
 */
export function Head({ children }: HeadProps): ReactElement {
  return <head>{children}</head>;
}

/**
 * Renders `<meta charset>`, viewport, optional `<title>`, and deduplicated document `<meta>` tags.
 */
export function Meta(): ReactElement {
  const { title, meta } = useDocumentContext('Meta');
  const seenKeys = new Set<string>();
  const deduped: CairnMetaDescriptor[] = [];

  if (meta) {
    for (const item of meta) {
      const key = item.name
        ? `name:${item.name}`
        : item.property
          ? `property:${item.property}`
          : item.httpEquiv
            ? `httpEquiv:${item.httpEquiv}`
            : undefined;
      if (key && seenKeys.has(key)) {
        continue;
      }
      if (key) {
        seenKeys.add(key);
      }
      deduped.push(item);
    }
  }

  return (
    <>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      {title !== undefined ? <title>{title}</title> : null}
      {deduped.map((item, idx) => (
        <meta
          key={`${item.name ?? item.property ?? item.httpEquiv ?? 'meta'}-${String(idx)}`}
          {...(item.name !== undefined ? { name: item.name } : {})}
          {...(item.property !== undefined ? { property: item.property } : {})}
          {...(item.httpEquiv !== undefined ? { httpEquiv: item.httpEquiv } : {})}
          content={item.content}
        />
      ))}
    </>
  );
}

/**
 * Renders deduplicated stylesheets and modulepreload hints from `ClientAssetManifest`.
 */
export function Links(): ReactElement {
  const { clientManifest, routeId, links } = useDocumentContext('Links');
  const routeAssets = routeId !== null ? clientManifest.routes[routeId] : undefined;

  const stylesheetUrls = new Set<string>();
  for (const href of clientManifest.entryStyles) {
    if (isSafeAssetUrl(href)) stylesheetUrls.add(href);
  }
  if (routeAssets) {
    for (const href of routeAssets.css) {
      if (isSafeAssetUrl(href)) stylesheetUrls.add(href);
    }
  }

  const preloadUrls = new Set<string>();
  if (isSafeAssetUrl(clientManifest.entryScript)) {
    preloadUrls.add(clientManifest.entryScript);
  }
  if (routeAssets) {
    for (const href of routeAssets.preloads) {
      if (isSafeAssetUrl(href)) preloadUrls.add(href);
    }
  }

  const customSeen = new Set<string>();
  const customLinks: CairnLinkDescriptor[] = [];
  if (links) {
    for (const link of links) {
      if (!isSafeAssetUrl(link.href)) continue;
      const key = `${link.rel}:${link.href}`;
      if (customSeen.has(key)) continue;
      customSeen.add(key);
      customLinks.push(link);
    }
  }

  return (
    <>
      {[...stylesheetUrls].map((href) => (
        <link key={`css:${href}`} rel="stylesheet" href={href} />
      ))}
      {[...preloadUrls].map((href) => (
        <link key={`preload:${href}`} rel="modulepreload" href={href} />
      ))}
      {customLinks.map((link) => (
        <link
          key={`custom:${link.rel}:${link.href}`}
          rel={link.rel}
          href={link.href}
          {...(link.as !== undefined ? { as: link.as } : {})}
          {...(link.crossOrigin !== undefined ? { crossOrigin: link.crossOrigin } : {})}
        />
      ))}
    </>
  );
}

/**
 * Renders the XSS-safe `#__CAIRN_DATA__` hydration payload and client entry module script.
 */
export function Scripts(): ReactElement {
  const { clientManifest, hydrationData, nonce } = useDocumentContext('Scripts');
  const serialized = serializeHydrationData(hydrationData);
  const entryScript = isSafeAssetUrl(clientManifest.entryScript)
    ? clientManifest.entryScript
    : undefined;

  return (
    <>
      <script
        id={CAIRN_HYDRATION_DATA_ID}
        type="application/json"
        {...(nonce !== undefined ? { nonce } : {})}
        dangerouslySetInnerHTML={{ __html: serialized }}
      />
      {entryScript !== undefined ? (
        <script type="module" src={entryScript} async {...(nonce !== undefined ? { nonce } : {})} />
      ) : null}
    </>
  );
}
