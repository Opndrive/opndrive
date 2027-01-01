// @vitest-environment node
/**
 * What the middleware hands on to the page, beside the headers it sends back.
 *
 * Next.js stamps the CSP nonce on its own scripts only when it finds it in the
 * request's Content-Security-Policy header. The middleware used to set the
 * policy on the response alone. `next start` copies the middleware's response
 * headers onto the request, so everything worked locally. Vercel runs
 * middleware apart from the page and forwards only the request headers passed
 * to NextResponse.next(), so there every page went out with unstamped scripts,
 * and 'strict-dynamic' blocked all of them.
 *
 * The forwarded headers are read the way Next.js sends them across that gap:
 * `x-middleware-override-headers` names them, and each value travels as
 * `x-middleware-request-<name>`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

function run(path = '/', init: { headers?: Record<string, string> } = {}) {
  return middleware(new NextRequest(`https://opndrive.app${path}`, init));
}

/** The request headers the page is rendered with. */
function forwarded(response: Response): Map<string, string | null> {
  const names = (response.headers.get('x-middleware-override-headers') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return new Map(names.map((name) => [name, response.headers.get(`x-middleware-request-${name}`)]));
}

const nonceIn = (policy: string | null | undefined) =>
  policy?.match(/'nonce-([^']+)'/)?.[1] ?? null;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('middleware', () => {
  it.each(['/', '/dashboard', '/blog', '/privacy'])(
    'hands the page the same policy it sends back, on %s',
    (path) => {
      const response = run(path);

      const sent = response.headers.get('content-security-policy');
      expect(sent).toContain("'strict-dynamic'");
      expect(forwarded(response).get('content-security-policy')).toBe(sent);
    }
  );

  it('gives the page and the app the same nonce the browser will accept', () => {
    const response = run();
    const headers = forwarded(response);

    const accepted = nonceIn(response.headers.get('content-security-policy'));
    expect(accepted).toMatch(/^[0-9a-f]{32}$/);
    expect(nonceIn(headers.get('content-security-policy'))).toBe(accepted);
    expect(headers.get('x-nonce')).toBe(accepted);
  });

  it('issues a fresh nonce for every request', () => {
    const first = nonceIn(run().headers.get('content-security-policy'));
    const second = nonceIn(run().headers.get('content-security-policy'));

    expect(first).not.toBe(second);
  });

  // Whatever arrives with the request is replaced, so no one can hand the page
  // a nonce of their choosing.
  it('replaces a policy the request arrived with', () => {
    const response = run('/', {
      headers: { 'content-security-policy': "script-src 'nonce-chosen-by-the-client'" },
    });

    const handedOn = forwarded(response).get('content-security-policy');
    expect(handedOn).not.toContain('chosen-by-the-client');
    expect(handedOn).toBe(response.headers.get('content-security-policy'));
  });

  it('hands on the report-only policy when that is what it sends', () => {
    vi.stubEnv('CSP_REPORT_ONLY', 'true');

    const response = run();

    const sent = response.headers.get('content-security-policy-report-only');
    expect(sent).toContain("'strict-dynamic'");
    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(forwarded(response).get('content-security-policy-report-only')).toBe(sent);
  });

  it('keeps the headers the page already relied on', () => {
    const response = run('/blog', { headers: { 'accept-language': 'hi' } });
    const headers = forwarded(response);

    expect(headers.get('x-page-profile')).toBe('public');
    expect(headers.get('accept-language')).toBe('hi');
  });
});
