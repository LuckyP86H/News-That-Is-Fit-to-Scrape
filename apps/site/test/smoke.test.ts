import { describe, expect, test } from 'vitest';
import { runSmoke } from '../scripts/smoke.ts';

// The smoke check against three fake deployments: Access in front of
// everything (today, before the /pub/* bypass), the finished setup, and
// a misconfigured one that serves a gated page to a stranger.

const LOGIN = 'https://example-team.cloudflareaccess.com/cdn-cgi/access/login/site.example';
const accessLogin = () => new Response(null, { status: 302, headers: { Location: LOGIN } });
const ROBOTS = 'User-agent: *\nDisallow: /\n';

function fakeSite(answer: (path: string, range: string | null) => Response): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) =>
    answer(new URL(String(input)).pathname, new Headers(init?.headers).get('Range'))) as typeof fetch;
}

describe('pnpm site:smoke', () => {
  test('Access in front of everything: gated paths pass, the open routes are pending the bypass', async () => {
    const results = await runSmoke('https://site.example/', fakeSite(accessLogin));
    expect(results.filter((r) => r.path.startsWith('/pub/')).map((r) => r.verdict)).toEqual([
      'pending-bypass',
      'pending-bypass',
      'pending-bypass',
    ]);
    expect(results.filter((r) => !r.path.startsWith('/pub/')).every((r) => r.verdict === 'pass')).toBe(true);
  });

  test('the finished setup passes every check', async () => {
    const site = fakeSite((path, range) => {
      if (path === '/pub/static/robots.txt') {
        return range === 'bytes=0-1'
          ? new Response(ROBOTS.slice(0, 2), {
              status: 206,
              headers: { 'Content-Range': `bytes 0-1/${ROBOTS.length}` },
            })
          : new Response(ROBOTS);
      }
      if (path.startsWith('/pub/')) return new Response('Not found', { status: 404 });
      return path === '/' ? accessLogin() : new Response('Forbidden', { status: 403 });
    });
    const results = await runSmoke('https://site.example', site);
    expect(results.every((r) => r.verdict === 'pass')).toBe(true);
  });

  test('a file answered "206, bytes NaN-NaN/<size>" (2026-11-30) is a bad range, asked for or not', async () => {
    const site = fakeSite((path) => {
      if (path === '/pub/static/robots.txt') {
        return new Response(ROBOTS, { status: 206, headers: { 'Content-Range': `bytes NaN-NaN/${ROBOTS.length}` } });
      }
      if (path.startsWith('/pub/')) return new Response('Not found', { status: 404 });
      return accessLogin();
    });
    const robots = (await runSmoke('https://site.example', site)).filter((r) => r.path === '/pub/static/robots.txt');
    expect(robots.map((r) => [r.answer, r.verdict])).toEqual([
      ['bad-range', 'unexpected'],
      ['bad-range', 'unexpected'],
    ]);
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
