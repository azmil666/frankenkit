import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
import { describe, expect, it, vi } from 'vitest';
import { createFrankenKitHandler } from './handler.js';

const MANIFEST: RouteManifest = {
  layouts: [{ id: 'routes/_layout', file: '_layout.tsx', scopePath: '/' }],
  routes: [
    {
      id: 'routes/index',
      file: 'index.tsx',
      pattern: '/',
      segments: [],
      layoutIds: ['routes/_layout'],
      errorIds: [],
      isIndex: true,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
  ],
  errors: [],
  notFounds: [],
};

function createTestHandler(options?: Parameters<typeof createFrankenKitHandler>[1]) {
  const actionSpy = vi.fn(() => ({ ok: true }));
  const loaderSpy = vi.fn(() => ({ loaded: true }));

  const modules: RouteModuleRegistry = {
    layouts: { 'routes/_layout': { default: () => null } },
    routes: {
      'routes/index': {
        default: () => null,
        loader: loaderSpy,
        action: actionSpy,
      },
    },
  };

  const handler = createFrankenKitHandler(
    {
      manifest: MANIFEST,
      modules,
      clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
      base: '/',
      render: (input) =>
        new Response(JSON.stringify({ status: input.status, actionData: input.actionData }), {
          status: input.status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    },
    options,
  );

  return { handler, actionSpy, loaderSpy };
}

describe('@frankenkit/server M6.5.2 CSRF enforcement', () => {
  it('enforces the full ADR-016 CSRF decision matrix across native and __frankenkit/data mutations', async () => {
    const allowedOrigins = ['https://partner.example', 'https://sub.app.example'];
    const { handler, actionSpy } = createTestHandler({
      security: {
        csrf: {
          allowedOrigins,
        },
      },
    });

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly headers: Record<string, string>;
      readonly expectedStatus: 200 | 403;
    }> = [
      // 1. same-origin + matching Origin
      {
        name: '1: Sec-Fetch-Site=same-origin + matching Origin',
        headers: { 'sec-fetch-site': 'same-origin', origin: 'https://app.example' },
        expectedStatus: 200,
      },
      // 2. same-origin + absent Origin + matching Referer / absent Referer
      {
        name: '2a: Sec-Fetch-Site=same-origin + matching Referer',
        headers: { 'sec-fetch-site': 'same-origin', referer: 'https://app.example/form' },
        expectedStatus: 200,
      },
      {
        name: '2b: Sec-Fetch-Site=same-origin + absent Origin and Referer',
        headers: { 'sec-fetch-site': 'same-origin' },
        expectedStatus: 200,
      },
      // 3. same-origin + cross-origin Origin (even if allowlisted!)
      {
        name: '3a: Sec-Fetch-Site=same-origin + unlisted cross-origin Origin',
        headers: { 'sec-fetch-site': 'same-origin', origin: 'https://evil.example' },
        expectedStatus: 403,
      },
      {
        name: '3b: Sec-Fetch-Site=same-origin + allowlisted cross-origin Origin (contradictory)',
        headers: { 'sec-fetch-site': 'same-origin', origin: 'https://partner.example' },
        expectedStatus: 403,
      },
      // 4. same-origin + absent Origin + cross-origin Referer
      {
        name: '4: Sec-Fetch-Site=same-origin + cross-origin Referer',
        headers: { 'sec-fetch-site': 'same-origin', referer: 'https://evil.example/page' },
        expectedStatus: 403,
      },
      // 5. same-site + not in allowedOrigins
      {
        name: '5a: Sec-Fetch-Site=same-site + sibling Origin not allowlisted',
        headers: { 'sec-fetch-site': 'same-site', origin: 'https://other.app.example' },
        expectedStatus: 403,
      },
      {
        name: '5b: Sec-Fetch-Site=same-site + absent Origin',
        headers: { 'sec-fetch-site': 'same-site', referer: 'https://sub.app.example/' },
        expectedStatus: 403,
      },
      // 6. same-site + cross-origin in allowedOrigins
      {
        name: '6: Sec-Fetch-Site=same-site + allowlisted sibling Origin',
        headers: { 'sec-fetch-site': 'same-site', origin: 'https://sub.app.example' },
        expectedStatus: 200,
      },
      // 7. same-site + matching effectiveOrigin (contradictory)
      {
        name: '7: Sec-Fetch-Site=same-site + matching Origin (contradictory)',
        headers: { 'sec-fetch-site': 'same-site', origin: 'https://app.example' },
        expectedStatus: 403,
      },
      // 8. cross-site + allowlisted cross-origin
      {
        name: '8: Sec-Fetch-Site=cross-site + allowlisted Origin',
        headers: { 'sec-fetch-site': 'cross-site', origin: 'https://partner.example' },
        expectedStatus: 200,
      },
      // 9. cross-site + matching effectiveOrigin (contradictory)
      {
        name: '9: Sec-Fetch-Site=cross-site + matching Origin (contradictory)',
        headers: { 'sec-fetch-site': 'cross-site', origin: 'https://app.example' },
        expectedStatus: 403,
      },
      // 10. cross-site + absent or unlisted Origin
      {
        name: '10a: Sec-Fetch-Site=cross-site + unlisted Origin',
        headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
        expectedStatus: 403,
      },
      {
        name: '10b: Sec-Fetch-Site=cross-site + absent Origin',
        headers: { 'sec-fetch-site': 'cross-site' },
        expectedStatus: 403,
      },
      // 11. none
      {
        name: '11: Sec-Fetch-Site=none (even with matching Origin)',
        headers: { 'sec-fetch-site': 'none', origin: 'https://app.example' },
        expectedStatus: 403,
      },
      // 12. unknown / malformed Sec-Fetch-Site
      {
        name: '12: unknown Sec-Fetch-Site',
        headers: { 'sec-fetch-site': 'weird-value', origin: 'https://app.example' },
        expectedStatus: 403,
      },
      // 13. absent Sec-Fetch-Site + matching Origin
      {
        name: '13: absent Sec-Fetch-Site + matching Origin',
        headers: { origin: 'https://app.example' },
        expectedStatus: 200,
      },
      // 14. absent Sec-Fetch-Site + allowlisted Origin
      {
        name: '14: absent Sec-Fetch-Site + allowlisted Origin',
        headers: { origin: 'https://partner.example' },
        expectedStatus: 200,
      },
      // 15. absent Sec-Fetch-Site + unlisted cross-origin Origin
      {
        name: '15: absent Sec-Fetch-Site + unlisted cross-origin Origin',
        headers: { origin: 'https://evil.example' },
        expectedStatus: 403,
      },
      // 16. absent Sec-Fetch-Site + malformed or null Origin
      {
        name: '16a: Origin: null',
        headers: { origin: 'null' },
        expectedStatus: 403,
      },
      {
        name: '16b: malformed Origin with path',
        headers: { origin: 'https://app.example/path' },
        expectedStatus: 403,
      },
      // 17. absent Sec-Fetch-Site + absent Origin + matching Referer
      {
        name: '17: Referer fallback matching effectiveOrigin',
        headers: { referer: 'https://app.example/users?tab=1' },
        expectedStatus: 200,
      },
      // 18. absent Sec-Fetch-Site + absent Origin + cross-origin/malformed Referer
      {
        name: '18a: cross-origin Referer (even allowlisted)',
        headers: { referer: 'https://partner.example/form' },
        expectedStatus: 403,
      },
      {
        name: '18b: malformed Referer',
        headers: { referer: 'not-a-valid-url' },
        expectedStatus: 403,
      },
      // 19. missing all three
      {
        name: '19: missing Origin, Referer, and Sec-Fetch-Site',
        headers: {},
        expectedStatus: 403,
      },
      // Scheme & port mismatches
      {
        name: 'scheme mismatch http vs https',
        headers: { origin: 'http://app.example' },
        expectedStatus: 403,
      },
      {
        name: 'port mismatch :3000 vs default 443',
        headers: { origin: 'https://app.example:3000' },
        expectedStatus: 403,
      },
    ];

    for (const c of cases) {
      // Native document POST
      const nativeRes = await handler(
        new Request('https://app.example/', {
          method: 'POST',
          headers: c.headers,
        }),
      );
      expect(nativeRes.status, `Native ${c.name}`).toBe(c.expectedStatus);

      // Enhanced __frankenkit/data POST
      const dataRes = await handler(
        new Request('https://app.example/__frankenkit/data?url=%2F', {
          method: 'POST',
          headers: c.headers,
        }),
      );
      expect(dataRes.status, `Data ${c.name}`).toBe(c.expectedStatus);
      if (c.expectedStatus === 403) {
        expect(await dataRes.json()).toMatchObject({ __frankenkitError: true, status: 403 });
      }
    }

    const expectedSuccessPairs = cases.filter((c) => c.expectedStatus === 200).length * 2;
    expect(actionSpy).toHaveBeenCalledTimes(expectedSuccessPairs);
  });

  it('protects POST, PUT, PATCH, and DELETE while keeping GET and HEAD exempt', async () => {
    const { handler, actionSpy, loaderSpy } = createTestHandler();

    for (const method of ['GET', 'HEAD']) {
      const res = await handler(new Request('https://app.example/', { method }));
      expect(res.status).toBe(200);
    }
    expect(loaderSpy).toHaveBeenCalledTimes(2);
    expect(actionSpy).not.toHaveBeenCalled();

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const rejected = await handler(new Request('https://app.example/', { method }));
      expect(rejected.status).toBe(403);

      const allowed = await handler(
        new Request('https://app.example/', {
          method,
          headers: { origin: 'https://app.example' },
        }),
      );
      expect(allowed.status).toBe(200);
    }
    expect(actionSpy).toHaveBeenCalledTimes(4);
  });

  it('bypasses CSRF checks only when security.csrf.enabled is false', async () => {
    const { handler, actionSpy } = createTestHandler({
      security: {
        csrf: { enabled: false },
      },
    });

    const res = await handler(new Request('https://app.example/', { method: 'POST' }));
    expect(res.status).toBe(200);
    expect(actionSpy).toHaveBeenCalledTimes(1);
  });
});
