// Worker-thread entry for page-excerpt extraction (PR #31 review, S1).
// Readability is synchronous and its cost grows steeply with nesting depth
// (2,000 nested divs in a 22 KB page took about 68 s), so on the main thread
// one hostile page would block every activity and heartbeat of both
// Temporal workers, which share the process. Here the parent can terminate
// the thread at the page deadline instead.
import { parentPort, workerData } from 'node:worker_threads';
import { extractExcerpt } from './page-extract.ts';

const { html, url } = workerData as { html: string; url: string };
parentPort?.postMessage(extractExcerpt(html, url));
