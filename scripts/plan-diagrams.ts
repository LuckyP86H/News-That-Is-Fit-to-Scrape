// Generates one overview SVG per plan step into docs/plan/ (embedded in plan.md, Section 5).
// Edit STEPS below when a step's status or content changes, then run:
//   node scripts/plan-diagrams.ts
import { mkdirSync, writeFileSync } from 'node:fs';

type Status =
  | 'done'
  | 'review'
  | 'review15'
  | 'review16'
  | 'review17'
  | 'review30'
  | 'next'
  | 'planned'
  | 'approval'
  | 'optional';

interface StepDiagram {
  n: number;
  title: string;
  phase: string;
  status: Status;
  /** 3–5 boxes, left to right. Use \n for a second line. */
  flow: string[];
  /** One line: how you know the step is finished. */
  check: string;
}

const STATUS: Record<Status, { label: string; fill: string; text: string }> = {
  done: { label: 'Done', fill: '#1a7f37', text: '#ffffff' },
  review: { label: 'Done · in PR #14', fill: '#1a7f37', text: '#ffffff' },
  review15: { label: 'Done · in PR #15', fill: '#1a7f37', text: '#ffffff' },
  review16: { label: 'Done · in PR #16', fill: '#1a7f37', text: '#ffffff' },
  review17: { label: 'Done · in PR #17', fill: '#1a7f37', text: '#ffffff' },
  review30: { label: 'In review · PR #30', fill: '#9a6700', text: '#ffffff' },
  next: { label: 'Next', fill: '#0969da', text: '#ffffff' },
  planned: { label: 'Planned', fill: '#6e7781', text: '#ffffff' },
  approval: { label: 'Planned · needs approval', fill: '#9a6700', text: '#ffffff' },
  optional: { label: 'Optional', fill: '#8250df', text: '#ffffff' },
};

const STEPS: StepDiagram[] = [
  {
    n: 0,
    title: 'Prepare the machine',
    phase: 'Phase One',
    status: 'done',
    flow: [
      'Node 24\n(nvm)',
      'Fix Ollama CLI\n(match the app)',
      'Pull qwen3.5:9b\n→ newsroom-qwen',
      'LLM smoke test\n(AI SDK + Ollama)',
    ],
    check: 'Check: valid bilingual JSON, no thinking text, 5–12 s per story',
  },
  {
    n: 1,
    title: 'Temporal basics with the official sample',
    phase: 'Phase One',
    status: 'done',
    flow: [
      'Run hello-world\nread its history',
      'Kill test\n(SIGKILL mid-activity)',
      'Replay test\n(nondeterminism error)',
      'Toolchain proof\nTS 7 · Node 24 · Vitest',
    ],
    check: 'Check: no completed activity re-ran; swapped calls fail replay with TMPRL1100',
  },
  {
    n: 2,
    title: 'Replace the JavaScript app with a TypeScript workspace',
    phase: 'Phase One',
    status: 'done',
    flow: [
      'Tag legacy-2019',
      'Delete 2019 app\n+ node_modules',
      'pnpm workspace\ncore · worker',
      'Biome · Vitest\nGitHub Actions CI',
    ],
    check: 'Check: zero .js files, TypeScript 7.0.2 everywhere, pnpm check green, CI green',
  },
  {
    n: 3,
    title: 'Build the newsroom activities',
    phase: 'Phase One',
    status: 'review',
    flow: [
      'fetchFeed\n7 RSS/Atom feeds',
      'clusterStories\n(headline similarity)',
      'summarizeStory\nlocal LLM, EN + 中文',
      'renderEdition\npublishEdition',
    ],
    check: 'Check: 35 tests pass; live run fetched 7/7 feeds and wrote bilingual summaries',
  },
  {
    n: 4,
    title: 'The daily edition workflow, locally',
    phase: 'Phase Two',
    status: 'review15',
    flow: [
      'dailyEditionWorkflow\nwires the activities',
      'Two task queues\nnewsroom · llm (1 at a time)',
      'Kill test\nmid-summary',
      'Replay fixture\nin CI',
    ],
    check: 'Check: today’s edition built by Temporal; a crash redoes no finished story',
  },
  {
    n: 5,
    title: 'Progress, approval and the console',
    phase: 'Phase Two',
    status: 'review16',
    flow: [
      'progressQuery',
      'approve / reject\nUpdates + validators',
      'condition()\nwith a timeout',
      'Next.js console\n(local)',
    ],
    check: 'Check: approve a real edition from the browser; rejected editions stay unpublished',
  },
  {
    n: 6,
    title: 'Run it every morning, unattended',
    phase: 'Phase Two',
    status: 'review17',
    flow: [
      'Persistent dev server\n(.data/temporal.db)',
      'LaunchAgents\nserver · worker',
      'Schedule 06:30\nAmerica/Toronto',
      'Backfill\na past date',
    ],
    check: 'Check: two mornings of editions with nobody touching the Mac',
  },
  {
    n: 7,
    title: 'Move to Temporal Cloud',
    phase: 'Phase Three',
    status: 'approval',
    flow: [
      'Owner approves\nsign-up (card on file)',
      'Namespace\n+ API key',
      'cloud profile\n(envconfig)',
      'Cut over\npause local schedule',
    ],
    check: 'Check: three editions via Cloud; usage visible in Billing → Usage',
  },
  {
    n: 8,
    title: 'Change code safely on a live system',
    phase: 'Phase Three',
    status: 'planned',
    flow: [
      'Break determinism\non purpose',
      'patched(\n"render-v2")',
      'Child workflow\nper story',
      'Replay tests\nold + new histories',
    ],
    check: 'Check: an edition waiting during a deploy keeps the old layout; new ones get the new one',
  },
  {
    n: 9,
    title: 'Leave Cloud, or stay',
    phase: 'Phase Three',
    status: 'approval',
    flow: [
      'Day 60\nmeasure cost, decide',
      'A: back to local\nB: shut down',
      'A or B: delete namespace,\nthen account (by day 80)',
    ],
    check: 'Or C: stay on Cloud, only at a monthly cost the owner approves',
  },
  {
    n: 10,
    title: 'Stretch goals',
    phase: 'Later',
    status: 'optional',
    flow: [
      'Deep-dive agent\n(Temporal AI SDK)',
      'Public edition\n(GitHub Pages)',
      'Hacker News\nsource',
      'Audio edition\n(local TTS)',
    ],
    check: 'Pick any; none is committed scope',
  },
  {
    n: 11,
    title: 'Retrospective',
    phase: 'Later',
    status: 'planned',
    flow: ['LEARNING.md\nCelery → Temporal', 'Patterns that\ntransfer to work', 'Annotate the\nresearch files'],
    check: 'Check: explain each mechanism you used through a failure it prevents',
  },
  {
    n: 12,
    title: 'Give the Worker a job — editions on Cloudflare',
    status: 'done',
    phase: 'Phase Four',
    flow: [
      'Owner setup (dashboard)\nR2 bucket + Access',
      'apps/site Worker\nR2 binding, fail-closed',
      'exportEdition\nafter publishEdition',
      'Backfill\nall published dates',
    ],
    check: 'Check: builds green; the edition reads behind the PIN login; a rejected edition never appears',
  },
  {
    n: 13,
    title: 'A reading & listening app worth opening',
    status: 'done',
    phase: 'Phase Four',
    flow: [
      'English · 中文 tabs\n+ 72px Listen card',
      'Lead + In-Brief\ntopic chips · glossary',
      'Sticky mini-player\nsynced transcript',
      'reading.xml + PWA\nper-listener tokens',
    ],
    check: 'Check: >=6 headlines on first 375x812 screen; 0 CSP violations; <60 KB; reading.xml validates',
  },
  {
    n: 14,
    title: 'The podcast: script, voices, audio',
    status: 'planned',
    phase: 'Phase Four',
    flow: [
      'buildEpisodeScript\nno new facts',
      'macOS voices\n$0 build + verify',
      'synthesizeEpisode\nheartbeats, segment cache',
      'Audition, then\nChirp 3: HD switch',
    ],
    check: 'Check: kill mid-synthesis resumes; episode plays end to end; budget guard refuses over cap',
  },
  {
    n: 15,
    title: 'The episode feed and the player',
    status: 'planned',
    phase: 'Phase Four',
    flow: [
      'podcast.xml\nstable GUIDs, chapters',
      'Token path\n/pub/<token>/…',
      'Web player\nchapters + speed',
      'Subscribe once\nApple Podcasts / Pocket Casts',
    ],
    check: 'Check: episode appears, downloads and plays in a real podcast app; token rotation 404s old URLs',
  },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const W = 880;
const H = 210;
const FONT = "font-family=\"-apple-system, 'Segoe UI', 'PingFang SC', 'Noto Sans SC', Helvetica, Arial, sans-serif\"";

function render(step: StepDiagram): string {
  const st = STATUS[step.status];
  const pillW = 14 + st.label.length * 7.4;
  const n = step.flow.length;
  const gap = 34;
  const boxW = (W - 48 - gap * (n - 1)) / n;
  const boxY = 74;
  const boxH = 70;
  const boxes = step.flow
    .map((label, i) => {
      const x = 24 + i * (boxW + gap);
      const lines = label.split('\n');
      const textY = boxY + boxH / 2 - (lines.length - 1) * 9;
      const tspans = lines
        .map((line, j) => `<tspan x="${x + boxW / 2}" y="${textY + j * 18}">${esc(line)}</tspan>`)
        .join('');
      const arrow =
        i < n - 1
          ? `<path d="M${x + boxW + 6} ${boxY + boxH / 2} h${gap - 14}" stroke="#57606a" stroke-width="2" marker-end="url(#arrow)"/>`
          : '';
      return `<rect x="${x}" y="${boxY}" width="${boxW}" height="${boxH}" rx="10" fill="#f6f8fa" stroke="#d0d7de"/>
  <text text-anchor="middle" dominant-baseline="middle" font-size="14" fill="#1f2328">${tspans}</text>
  ${arrow}`;
    })
    .join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Step ${step.n}: ${esc(step.title)} (${st.label})" ${FONT}>
  <title>Step ${step.n}: ${esc(step.title)} (${st.label})</title>
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#57606a"/></marker></defs>
  <rect width="${W}" height="${H}" rx="14" fill="#ffffff" stroke="#d0d7de"/>
  <text x="24" y="40" font-size="20" font-weight="600" fill="#1f2328">Step ${step.n} · ${esc(step.title)}</text>
  <text x="24" y="60" font-size="13" fill="#57606a">${esc(step.phase)}</text>
  <rect x="${W - 24 - pillW}" y="22" width="${pillW}" height="26" rx="13" fill="${st.fill}"/>
  <text x="${W - 24 - pillW / 2}" y="35" text-anchor="middle" dominant-baseline="middle" font-size="13" font-weight="600" fill="${st.text}">${esc(st.label)}</text>
  ${boxes}
  <text x="24" y="${H - 26}" font-size="14" fill="#1f2328">${esc(step.check)}</text>
</svg>
`;
}

const outDir = new URL('../docs/plan/', import.meta.url);
mkdirSync(outDir, { recursive: true });
for (const step of STEPS) {
  writeFileSync(new URL(`step-${String(step.n).padStart(2, '0')}.svg`, outDir), render(step));
}
console.log(`wrote ${STEPS.length} diagrams to docs/plan/`);
