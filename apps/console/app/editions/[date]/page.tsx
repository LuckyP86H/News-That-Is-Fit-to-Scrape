import { BRAND, parseEditionDate } from '@newsroom/core';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import DeepDive from '@/app/components/deep-dive';
import EditionStatusBadge from '@/app/components/status-badge';
import { getEditionView, listEditionStoryRefs, readDeepDive } from '@/lib/editions';

export const dynamic = 'force-dynamic';

export default async function EditionPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  try {
    parseEditionDate(date);
  } catch {
    notFound();
  }
  const view = getEditionView(date);
  if (!view) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        <h1 className="text-2xl font-bold tracking-tight">Edition {date}</h1>
        <p className="mt-4 text-zinc-600 dark:text-zinc-400">
          No edition stored for this date yet.{' '}
          <Link href="/" className="text-blue-600 hover:underline dark:text-blue-400">
            Back to today →
          </Link>
        </p>
      </main>
    );
  }
  const { row, stories } = view;
  // Step 10: story IDs in the same order as `stories`, for the Deep dive buttons.
  const storyRefs = listEditionStoryRefs(date);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <p className="text-sm">
        <Link href="/" className="text-blue-600 hover:underline dark:text-blue-400">
          ← Today
        </Link>
      </p>
      <h1 className="mt-3 text-2xl font-bold tracking-tight tabular-nums">
        {BRAND} — {row.date}{' '}
        <span className="ml-2 align-middle">
          <EditionStatusBadge status={row.status} />
        </span>
      </h1>
      {row.status === 'rejected' && (
        <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          This edition was rejected and was not published.
          {row.rejectionReason && (
            <>
              {' '}
              Reason: <span className="font-medium">{row.rejectionReason}</span>
            </>
          )}
        </p>
      )}
      {row.missingSources.length > 0 && (
        <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
          Unavailable today: {row.missingSources.join(', ')}
        </p>
      )}
      {stories.length === 0 && (
        <p className="mt-6 text-zinc-600 dark:text-zinc-400">No summarized stories in this edition.</p>
      )}
      <div className="mt-6 space-y-6">
        {stories.map((s, i) => (
          <article
            key={storyRefs[i]?.storyId ?? `${i}-${s.headlineEn}`}
            className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
          >
            <h2 className="text-lg font-semibold tabular-nums">
              {i + 1}. {s.headlineEn}
            </h2>
            <p className="mt-2 leading-7 text-zinc-700 dark:text-zinc-300">{s.summaryEn}</p>
            <p className="mt-4 font-semibold">{s.headlineZh}</p>
            <p className="mt-1 leading-7 text-zinc-700 dark:text-zinc-300">{s.summaryZh}</p>
            {s.vocabulary.length > 0 && (
              <div className="mt-4">
                <p className="text-sm font-semibold">Vocabulary · 词汇</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
                  {s.vocabulary.map((v) => (
                    <li key={`${v.term}-${v.definitionEn}`}>
                      <strong>{v.term}</strong> — {v.definitionEn} · {v.glossZh}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
              Sources:{' '}
              {s.sources.map((src, j) => (
                <span key={`${src.url}-${src.name}`}>
                  {j > 0 && ' · '}
                  <a
                    href={src.url}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {src.name}
                  </a>
                </span>
              ))}
            </p>
            {storyRefs[i] && <DeepDive storyId={storyRefs[i].storyId} stored={readDeepDive(storyRefs[i].storyId)} />}
          </article>
        ))}
      </div>
    </main>
  );
}
