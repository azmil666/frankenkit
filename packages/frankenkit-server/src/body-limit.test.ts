import { DEFAULT_MAX_BODY_BYTES } from '@frankenkit/core';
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

function createChunkedStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[index++];
      if (next) {
        controller.enqueue(next);
      } else {
        controller.close();
      }
    },
  });
}

function createTestHandler(
  maxBodyBytes?: number,
  options?: { readonly swallowActionError?: boolean },
) {
  const actionSpy = vi.fn(async ({ request }: { readonly request: Request }) => {
    if (options?.swallowActionError) {
      try {
        const text = await request.text();
        return { length: text.length };
      } catch {
        return { swallowed: true };
      }
    }
    const text = await request.text();
    return { length: text.length };
  });

  const modules: RouteModuleRegistry = {
    layouts: { 'routes/_layout': { default: () => null } },
    routes: {
      'routes/index': {
        default: () => null,
        loader: () => ({ ok: true }),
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
    maxBodyBytes !== undefined ? { security: { maxBodyBytes } } : undefined,
  );

  return { handler, actionSpy };
}

describe('@frankenkit/server M6.5.3 request body size limits', () => {
  it('enforces the default 1 MiB limit for declared Content-Length and streaming bodies', async () => {
    const { handler, actionSpy } = createTestHandler();

    const exactPayload = new Uint8Array(DEFAULT_MAX_BODY_BYTES).fill(97);
    const exactRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: {
          origin: 'https://app.example',
          'content-length': String(DEFAULT_MAX_BODY_BYTES),
        },
        body: exactPayload,
      }),
    );
    expect(exactRes.status).toBe(200);
    expect(actionSpy).toHaveBeenCalledTimes(1);

    const overDeclaredRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: {
          origin: 'https://app.example',
          'content-length': String(DEFAULT_MAX_BODY_BYTES + 1),
        },
        body: 'small',
      }),
    );
    expect(overDeclaredRes.status).toBe(413);
    expect(overDeclaredRes.headers.get('connection')).toBe('close');
    expect(actionSpy).toHaveBeenCalledTimes(1);

    // Streaming without Content-Length: 1 byte over 1 MiB
    const overStream = createChunkedStream([
      new Uint8Array(DEFAULT_MAX_BODY_BYTES).fill(97),
      new Uint8Array([98]),
    ]);
    const overStreamInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { origin: 'https://app.example' },
      body: overStream,
      duplex: 'half',
    };
    const overStreamRes = await handler(new Request('https://app.example/', overStreamInit));
    expect(overStreamRes.status).toBe(413);
    expect(overStreamRes.headers.get('connection')).toBe('close');
  });

  it('enforces custom maxBodyBytes for native and __frankenkit/data submissions and rejects invalid Content-Length', async () => {
    const { handler, actionSpy } = createTestHandler(16);

    // Declared Content-Length === 16 -> 200
    const exactRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example', 'content-length': '16' },
        body: '0123456789abcdef',
      }),
    );
    expect(exactRes.status).toBe(200);
    expect(actionSpy).toHaveBeenCalledTimes(1);

    // Declared Content-Length > 16 -> 413 without calling action
    const declaredOverNative = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example', 'content-length': '17' },
        body: '0123456789abcdefg',
      }),
    );
    expect(declaredOverNative.status).toBe(413);
    expect(declaredOverNative.headers.get('connection')).toBe('close');

    const declaredOverData = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', {
        method: 'POST',
        headers: { origin: 'https://app.example', 'content-length': '17' },
        body: '0123456789abcdefg',
      }),
    );
    expect(declaredOverData.status).toBe(413);
    expect(declaredOverData.headers.get('connection')).toBe('close');
    expect(await declaredOverData.json()).toEqual({
      __frankenkitError: true,
      message: 'Payload Too Large',
      status: 413,
    });
    expect(actionSpy).toHaveBeenCalledTimes(1);

    // Streaming body without Content-Length: 16 bytes -> 200, 17 bytes -> 413
    const okStreamInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { origin: 'https://app.example' },
      body: createChunkedStream([
        new TextEncoder().encode('01234567'),
        new TextEncoder().encode('89abcdef'),
      ]),
      duplex: 'half',
    };
    const okStreamRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', okStreamInit),
    );
    expect(okStreamRes.status).toBe(200);
    expect(await okStreamRes.json()).toMatchObject({ actionData: { length: 16 } });

    const overStreamInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { origin: 'https://app.example' },
      body: createChunkedStream([
        new TextEncoder().encode('01234567'),
        new TextEncoder().encode('89abcdefg'),
      ]),
      duplex: 'half',
    };
    const overStreamRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', overStreamInit),
    );
    expect(overStreamRes.status).toBe(413);
    expect(overStreamRes.headers.get('connection')).toBe('close');
    expect(await overStreamRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Payload Too Large',
      status: 413,
    });

    // Invalid / conflicting Content-Length -> 400
    const badClRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example', 'content-length': '10, 20' },
        body: 'hello',
      }),
    );
    expect(badClRes.status).toBe(400);

    // GET and HEAD are exempt
    expect((await handler(new Request('https://app.example/', { method: 'GET' }))).status).toBe(
      200,
    );
    expect((await handler(new Request('https://app.example/', { method: 'HEAD' }))).status).toBe(
      200,
    );
  });

  it('still returns 413 even if an action catches stream errors internally', async () => {
    const { handler } = createTestHandler(8, { swallowActionError: true });
    const overInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { origin: 'https://app.example' },
      body: createChunkedStream([new TextEncoder().encode('123456789')]),
      duplex: 'half',
    };
    const res = await handler(new Request('https://app.example/', overInit));
    expect(res.status).toBe(413);
    expect(res.headers.get('connection')).toBe('close');
  });
});
