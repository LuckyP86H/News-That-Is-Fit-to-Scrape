// Step 12: a smoke check of the deployed site, run from any machine with
// no credentials — after a deploy, and after every Access policy change.
//
//   pnpm site:smoke https://<worker>.<subdomain>.workers.dev
//
// It asks only unauthenticated questions, so the only answers it can
// see are what a stranger sees:
// - gated paths must answer with the Access login redirect or the
//   Worker's 403 — any 2xx is a leak, and the command exits 1;
// - the open routes (/pub/static/robots.txt; a wrong podcast token)
//   report whether the /pub/* bypass application is in place yet. Until
//   it is, Access intercepts them too; that is reported, not a failure.

export type Answer = 'access-login' | 'forbidden' | 'ok' | 'not-found' | 'not-deployed' | 'other';

export interface SmokeResult {
  path: string;
  expect: string;
  status: number;
  answer: Answer;
  verdict: 'pass' | 'LEAK' | 'pending-bypass' | 'unexpected';
}

/** Gated paths: one of each kind the Worker serves behind Access. */
const GATED = ['/', '/index.json', '/editions/2026-11-27/', '/editions/2026-11-27.json', '/audio/smoke.mp3'];

export function classify(response: Response, body = ''): Answer {
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('Location') ?? '';
    try {
      const host = new URL(location, 'https://invalid.example').hostname;
      if (host.endsWith('.cloudflareaccess.com')) return 'access-login';
    } catch {
      // fall through
    }
    return 'other';
  }
  if (response.status === 403) return 'forbidden';
  // Cloudflare's own answer for a workers.dev host that no Worker serves:
  // plain `error code: 1042` for curl-like clients, an HTML page otherwise.
  if (response.status === 404 && /error code: 1042|There is nothing here yet/.test(body)) return 'not-deployed';
  if (response.status === 404) return 'not-found';
  if (response.status >= 200 && response.status < 300) return 'ok';
  return 'other';
}

export async function runSmoke(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<SmokeResult[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const ask = async (path: string) => {
    // workers.dev blocks some default library User-Agents (error 1010), so send a plain one.
    const response = await fetchFn(`${base}${path}`, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'newsroom-site-smoke/1' },
    });
    // Only error bodies are read (to recognise Cloudflare's 1042); a 2xx body is never downloaded.
    const body = response.status >= 400 ? (await response.text()).slice(0, 50_000) : '';
    if (response.status < 400) await response.body?.cancel();
    return { status: response.status, answer: classify(response, body) };
  };
  const results: SmokeResult[] = [];
  for (const path of GATED) {
    const { status, answer } = await ask(path);
    const verdict =
      answer === 'access-login' || answer === 'forbidden' ? 'pass' : answer === 'ok' ? 'LEAK' : 'unexpected';
    results.push({ path, expect: 'Access login or 403', status, answer, verdict });
  }
  const open: { path: string; expect: string; want: Answer }[] = [
    { path: '/pub/static/robots.txt', expect: '200', want: 'ok' },
    { path: '/pub/not-the-token/feeds/smoke.xml', expect: '404', want: 'not-found' },
  ];
  for (const { path, expect, want } of open) {
    const { status, answer } = await ask(path);
    const verdict = answer === want ? 'pass' : answer === 'access-login' ? 'pending-bypass' : 'unexpected';
    results.push({ path, expect, status, answer, verdict });
  }
  return results;
}

async function main(): Promise<void> {
  const baseUrl = process.argv[2];
  if (!baseUrl?.startsWith('https://')) {
    console.error('usage: pnpm site:smoke https://<the site host>');
    process.exit(2);
  }
  const results = await runSmoke(baseUrl);
  for (const r of results) {
    console.log(`${r.verdict.padEnd(14)} ${String(r.status).padEnd(4)} ${r.path}  (want ${r.expect}; got ${r.answer})`);
  }
  if (results.some((r) => r.answer === 'not-deployed')) {
    console.log(
      '\nnot-deployed: Cloudflare error 1042, no Worker serves this host yet (not deployed, or its workers.dev route is off).',
    );
  }
  if (results.some((r) => r.verdict === 'pending-bypass')) {
    console.log(
      '\npending-bypass: Access still intercepts /pub/*; add the /pub/* bypass application (docs/plan-archive.md Step 12, item 6).',
    );
  }
  const bad = results.filter((r) => r.verdict === 'LEAK' || r.verdict === 'unexpected');
  if (bad.length > 0) {
    console.error(
      `\n${bad.length} check(s) failed${bad.some((r) => r.verdict === 'LEAK') ? ', including a LEAK' : ''}.`,
    );
    process.exit(1);
  }
}

if (import.meta.main) await main();
