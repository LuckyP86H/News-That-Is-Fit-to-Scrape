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
//   it is, Access intercepts them too; that is reported, not a failure;
// - an open file must come back the way audio players need it: the whole
//   file as a plain 200, and two asked-for bytes as a 206 that names them.
//   Pages hide a wrong answer; audio does not (bad-range below).

export type Answer = 'access-login' | 'forbidden' | 'ok' | 'not-found' | 'not-deployed' | 'bad-range' | 'other';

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

/** The two bytes the smoke check asks for, and the only Content-Range that answers them. */
const PROBE_RANGE = 'bytes=0-1';
const PROBE_CONTENT_RANGE = /^bytes 0-1\/\d+$/;

/**
 * Whether a file came back whole as a plain 200 with no Content-Range, or, when
 * PROBE_RANGE was asked for, as a 206 naming exactly those bytes. On 2026-11-30
 * every file came back "206, Content-Range: bytes NaN-NaN/<size>": pages still
 * showed, and no browser would play the audio.
 */
export function rightByteRange(status: number, contentRange: string | null, askedRange: boolean): boolean {
  if (!askedRange) return status === 200 && contentRange === null;
  return status === 206 && PROBE_CONTENT_RANGE.test(contentRange ?? '');
}

export async function runSmoke(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<SmokeResult[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const ask = async (path: string, range?: string) => {
    // workers.dev blocks some default library User-Agents (error 1010), so send a plain one.
    const response = await fetchFn(`${base}${path}`, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'newsroom-site-smoke/1', ...(range ? { Range: range } : {}) },
    });
    // Only error bodies are read (to recognise Cloudflare's 1042); a 2xx body is never downloaded.
    const body = response.status >= 400 ? (await response.text()).slice(0, 50_000) : '';
    if (response.status < 400) await response.body?.cancel();
    let answer = classify(response, body);
    if (
      answer === 'ok' &&
      !rightByteRange(response.status, response.headers.get('Content-Range'), range !== undefined)
    ) {
      answer = 'bad-range';
    }
    return { status: response.status, answer };
  };
  const results: SmokeResult[] = [];
  for (const path of GATED) {
    const { status, answer } = await ask(path);
    const verdict =
      answer === 'access-login' || answer === 'forbidden' ? 'pass' : answer === 'ok' ? 'LEAK' : 'unexpected';
    results.push({ path, expect: 'Access login or 403', status, answer, verdict });
  }
  const open: { path: string; expect: string; want: Answer; range?: string }[] = [
    { path: '/pub/static/robots.txt', expect: '200, the whole file', want: 'ok' },
    { path: '/pub/static/robots.txt', expect: `206 for ${PROBE_RANGE}`, want: 'ok', range: PROBE_RANGE },
    { path: '/pub/not-the-token/feeds/smoke.xml', expect: '404', want: 'not-found' },
  ];
  for (const { path, expect, want, range } of open) {
    const { status, answer } = await ask(path, range);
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
  if (results.some((r) => r.answer === 'bad-range')) {
    console.log(
      '\nbad-range: a file came back as the wrong kind of answer (a 206 for a whole-file request, or a Content-Range that names other bytes). Browsers will not play audio served this way.',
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
