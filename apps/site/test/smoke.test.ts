import { describe, expect, test } from 'vitest';
import { runSmoke } from '../scripts/smoke.ts';

// The smoke check against three fake deployments: Access in front of
// everything (today, before the /pub/* bypass), the finished setup, and
// a misconfigured one that serves a gated page to a stranger.

const LOGIN = 'https://example-team.cloudflareaccess.com/cdn-cgi/access/login/site.example';
const accessLogin = () => new Response(null, { status: 302, headers: { Location: LOGIN } });

function fakeSite(answer: (path: string) => Response): typeof fetch {
  return (async (input: string | URL | Request) => answer(new URL(String(input)).pathname)) as typeof fetch;
}

describe('pnpm site:smoke', () => {
  test('Access in front of everything: gated paths pass, the open routes are pending the bypass', async () => {
    const results = await runSmoke('https://site.example/', fakeSite(accessLogin));
    expect(results.filter((r) => r.path.startsWith('/pub/')).map((r) => r.verdict)).toEqual([
      'pending-bypass',
      'pending-bypass',
    ]);
    expect(results.filter((r) => !r.path.startsWith('/pub/')).every((r) => r.verdict === 'pass')).toBe(true);
  });

  test('the finished setup passes every check', async () => {
    const site = fakeSite((path) => {
      if (path === '/pub/static/robots.txt') return new Response('User-agent: *\nDisallow: /\n');
      if (path.startsWith('/pub/')) return new Response('Not found', { status: 404 });
      return path === '/' ? accessLogin() : new Response('Forbidden', { status: 403 });
    });
    const results = await runSmoke('https://site.example', site);
    expect(results.every((r) => r.verdict === 'pass')).toBe(true);
  });

  test('a gated page served to a stranger is a LEAK; a redirect elsewhere is unexpected', async () => {
    const site = fakeSite((path) => {
      if (path === '/index.json') return new Response('{"editions":[]}');
      if (path === '/') return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/' } });
      return accessLogin();
    });
    const byPath = new Map((await runSmoke('https://site.example', site)).map((r) => [r.path, r.verdict]));
    expect(byPath.get('/index.json')).toBe('LEAK');
    expect(byPath.get('/')).toBe('unexpected');
  });

  test('a host no Worker serves is reported as not deployed, never as a pass', async () => {
    const site = fakeSite(
      (path) => new Response(path === '/' ? '<h1>There is nothing here yet</h1>' : 'error code: 1042', { status: 404 }),
    );
    const results = await runSmoke('https://site.example', site);
    expect(results.filter((r) => r.answer === 'not-deployed')).toHaveLength(results.length);
    expect(results.some((r) => r.verdict === 'pass')).toBe(false);
  });
});
