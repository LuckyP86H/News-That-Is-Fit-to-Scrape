import type { RenderedStory } from '@newsroom/core';
import { BRAND, parseEditionDate } from '@newsroom/core';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import DeepDive from '@/app/components/deep-dive';
import EditionStatusBadge from '@/app/components/status-badge';
import { type EditionStoryRef, getEditionView, listEditionStoryRefs, readDeepDive } from '@/lib/editions';

export const dynamic = 'force-dynamic';

function LeftChevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="h-4 w-4 shrink-0">
      <path
        d="M10 3.5 5.5 8 10 12.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SavedCheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5 shrink-0">
      <path
        d="M3.5 8.5 6.5 11.5 12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StoryIndexList({
  stories,
  storyRefs,
  deepDives,
  compact,
}: {
  stories: RenderedStory[];
  storyRefs: EditionStoryRef[];
  deepDives: (string | null)[];
  compact?: boolean;
}) {
  return (
    <ol className={compact ? 'space-y-0.5' : 'space-y-0.5 border-l border-rule pl-2'}>
      {stories.map((s, i) => {
        const hasDeepDive = deepDives[i] !== null;
        return (
          <li key={storyRefs[i]?.storyId ?? `${i}-${s.headlineEn}`}>
            <a
              href={`#story-${i + 1}`}
              className={`flex items-start gap-2.5 rounded-part px-2.5 py-2 text-sm text-ink-2 transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:active:translate-y-px focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none ${
                compact ? 'min-h-11 hover:bg-paper-3 hover:text-ink' : 'min-h-10 hover:bg-paper-2 hover:text-ink'
              }`}
            >
              <span className="w-5 shrink-0 pt-0.5 text-xs font-medium tabular-nums text-muted">{i + 1}</span>
              <span className="block min-w-0 flex-1">
                <span className="line-clamp-2 leading-snug">{s.headlineEn}</span>
                {s.headlineZh && (
                  <span lang="zh-Hans" className="mt-0.5 block truncate text-xs leading-snug text-muted">
                    {s.headlineZh}
                  </span>
                )}
                {hasDeepDive && (
                  <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent">
                    <SavedCheckIcon />
                    <span>Deep dive</span>
                  </span>
                )}
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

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
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-6 py-8 rounded-part focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      >
        <div className="max-w-xl border-t border-rule pt-6">
          <h1 className="min-w-0 break-words text-balance font-display text-2xl font-medium tracking-tight text-ink tabular-nums sm:text-3xl">
            Edition {date}
          </h1>
          <p className="mt-3 text-base leading-relaxed text-pretty text-ink-2">No edition stored for this date yet.</p>
          <div className="mt-5">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-pill border border-rule bg-paper-2 px-4 text-sm font-medium text-ink shadow-[var(--shadow-part,none)] transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-rule-strong hover:bg-paper-3 motion-safe:active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
            >
              <LeftChevron />
              <span>Back to today</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { row, stories } = view;
  // Step 10: story IDs in the same order as `stories`, for the Deep dive buttons.
  const storyRefs = listEditionStoryRefs(date);
  const deepDives = stories.map((_, i) => {
    const ref = storyRefs[i];
    return ref ? readDeepDive(ref.storyId) : null;
  });
  const savedDeepDiveCount = deepDives.filter((d) => d !== null).length;

  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl flex-1 px-6 py-8 rounded-part focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      <div>
        <nav aria-label="Breadcrumb">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-part text-sm font-medium text-accent transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-ink motion-safe:active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
          >
            <LeftChevron />
            <span>Today</span>
          </Link>
        </nav>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 break-words text-balance font-display text-2xl font-medium tracking-tight text-ink tabular-nums sm:text-3xl">
            {BRAND}: {row.date}
          </h1>
          <EditionStatusBadge status={row.status} />
        </div>

        <dl className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-2 border-y border-rule py-3 text-sm">
          <div className="flex items-baseline gap-2">
            <dt className="text-muted">Stories</dt>
            <dd className="font-medium tabular-nums text-ink">{stories.length}</dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="text-muted">Saved deep dives</dt>
            <dd className="font-medium tabular-nums text-ink">{savedDeepDiveCount}</dd>
          </div>
          {row.missingSources.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-baseline gap-2">
              <dt className="text-muted">Unavailable today</dt>
              <dd className="min-w-0 break-words rounded-part border border-status-warn/30 bg-status-warn-bg px-3 py-1.5 text-sm font-medium text-status-warn">
                {row.missingSources.join(', ')}
              </dd>
            </div>
          )}
        </dl>

        {row.status === 'rejected' && (
          <p
            role="status"
            className="mt-4 break-words rounded-part border border-status-err/30 bg-status-err-bg px-4 py-3 text-sm leading-relaxed text-status-err"
          >
            This edition was rejected and was not published.
            {row.rejectionReason && (
              <>
                {' '}
                Reason: <span className="font-medium">{row.rejectionReason}</span>
              </>
            )}
          </p>
        )}
      </div>

      {stories.length === 0 ? (
        <p className="mt-8 text-base text-muted">No summarized stories in this edition.</p>
      ) : (
        <div className="mt-8 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-10">
          <details className="group mb-6 rounded-part border border-rule bg-paper-2 lg:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-part px-4 py-3 text-sm font-medium text-ink transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-paper-3 group-open:rounded-b-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
              <span className="tabular-nums">Jump to story ({stories.length})</span>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                className="h-4 w-4 shrink-0 text-muted transition-transform duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180 motion-reduce:transition-none"
              >
                <path
                  d="M4 6l4 4 4-4"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </summary>
            <nav aria-label="Story index (compact)" className="border-t border-rule px-2 py-2">
              <StoryIndexList stories={stories} storyRefs={storyRefs} deepDives={deepDives} compact />
            </nav>
          </details>

          <aside className="hidden lg:sticky lg:top-6 lg:block">
            <nav aria-label="Story index" className="max-h-[calc(100dvh-5rem)] overflow-y-auto py-1 pr-2">
              <p className="mb-2 px-2 text-xs font-medium tabular-nums text-muted">Stories ({stories.length})</p>
              <StoryIndexList stories={stories} storyRefs={storyRefs} deepDives={deepDives} />
            </nav>
          </aside>

          <div className="min-w-0 divide-y divide-rule">
            {stories.map((s, i) => (
              <article
                key={storyRefs[i]?.storyId ?? `${i}-${s.headlineEn}`}
                id={`story-${i + 1}`}
                tabIndex={-1}
                className="scroll-mt-8 rounded-part py-7 first:pt-0 target:-mx-4 target:bg-accent-soft/35 target:px-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <div>
                  <h2 className="flex min-w-0 items-baseline gap-2 break-words font-display text-lg font-medium leading-snug text-ink sm:text-xl">
                    <span className="w-7 shrink-0 font-body text-sm font-normal tabular-nums text-muted">{i + 1}.</span>{' '}
                    <span className="min-w-0 flex-1 text-balance">{s.headlineEn}</span>
                  </h2>
                  <p
                    lang="zh-Hans"
                    className="mt-1.5 min-w-0 break-words pl-9 text-base font-medium leading-snug text-ink-2"
                  >
                    {s.headlineZh}
                  </p>
                </div>

                <div className="mt-4 grid gap-5 xl:grid-cols-2">
                  <p className="min-w-0 break-words text-base leading-relaxed text-pretty text-ink-2">{s.summaryEn}</p>
                  <p
                    lang="zh-Hans"
                    className="min-w-0 break-words border-t border-rule pt-4 text-base leading-relaxed text-pretty text-ink-2 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-5"
                  >
                    {s.summaryZh}
                  </p>
                </div>

                {s.vocabulary.length > 0 && (
                  <div className="mt-5 border-t border-rule pt-4">
                    <p className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                      <span>Vocabulary</span>
                      <span lang="zh-Hans" className="font-medium text-muted">
                        词汇
                      </span>
                    </p>
                    <dl className="mt-2.5 space-y-2 text-sm leading-relaxed">
                      {s.vocabulary.map((v) => (
                        <div
                          key={`${v.term}-${v.definitionEn}`}
                          className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]"
                        >
                          <dt className="min-w-0 break-words font-semibold text-ink">{v.term}</dt>
                          <dd className="min-w-0 break-words text-ink-2">
                            <span>{v.definitionEn}</span>{' '}
                            <span lang="zh-Hans" className="inline-block text-muted">
                              ({v.glossZh})
                            </span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 text-sm text-muted">
                  <span className="font-medium text-ink-2">Sources</span>
                  <ul className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5">
                    {s.sources.map((src, j) => (
                      <li key={`${src.url}-${src.name}`} className="inline-flex items-baseline">
                        <a
                          href={src.url}
                          className="break-words rounded-sm text-accent underline decoration-rule-strong underline-offset-4 transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-ink hover:decoration-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                          target="_blank"
                          rel="noreferrer"
                        >
                          {src.name}
                          <span className="sr-only"> (opens in new tab)</span>
                        </a>
                        {j < s.sources.length - 1 && (
                          <span aria-hidden="true" className="text-muted">
                            ,
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                {storyRefs[i] && <DeepDive storyId={storyRefs[i].storyId} stored={deepDives[i]} />}
              </article>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
