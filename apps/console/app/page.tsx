import Link from 'next/link';
import EditionPanel from '@/app/components/edition-panel';
import EditionStatusBadge from '@/app/components/status-badge';
import { editionTimeZone, listEditionRows, todayEditionDate } from '@/lib/editions';
import { getProgress } from '@/lib/temporal';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const today = todayEditionDate();
  const initial = await getProgress(today);
  const editions = listEditionRows();

  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl flex-1 px-6 py-8 rounded-part focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(21rem,0.92fr)_minmax(0,1.25fr)]">
        <div className="min-w-0 lg:sticky lg:top-8">
          <div className="flex items-baseline lg:min-h-8 lg:items-end">
            <h1 className="font-display text-2xl font-medium leading-tight tracking-tight text-ink">
              Today&apos;s edition
            </h1>
          </div>
          <div className="mt-4">
            {/* Keyed by date: after midnight the panel remounts for the new date instead of keeping yesterday's state. */}
            <EditionPanel key={today} date={today} timeZone={editionTimeZone()} initial={initial} />
          </div>
        </div>

        <section aria-labelledby="recent-editions-heading" className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 lg:min-h-8 lg:items-end">
            <h2
              id="recent-editions-heading"
              className="font-display text-lg font-medium leading-tight tracking-tight text-ink"
            >
              Recent editions
            </h2>
            {editions.length > 0 && (
              <span className="text-sm tabular-nums text-muted">
                {editions.length} {editions.length === 1 ? 'edition' : 'editions'}
              </span>
            )}
          </div>

          {editions.length === 0 ? (
            <div className="mt-4 rounded-card border border-rule bg-paper-2 px-5 py-6">
              <p className="text-sm text-muted">No editions stored yet.</p>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-rule overflow-hidden rounded-card border border-rule bg-paper-2">
              {editions.map((e) => {
                const isToday = e.date === today;
                return (
                  <li key={e.date} className={isToday ? 'bg-accent-soft/45' : undefined}>
                    <Link
                      href={`/editions/${e.date}`}
                      className="group flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 transition-colors duration-[140ms] ease-[var(--ease)] hover:bg-paper-3 motion-safe:active:translate-y-px focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                    >
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <time
                          dateTime={e.date}
                          className="font-mono text-sm font-medium tabular-nums text-ink transition-colors duration-[140ms] ease-[var(--ease)] group-hover:text-accent group-hover:underline motion-reduce:transition-none"
                        >
                          {e.date}
                        </time>
                        {isToday && <span className="text-xs font-medium text-accent">Today</span>}
                      </span>
                      <span className="ml-auto whitespace-nowrap text-sm tabular-nums text-muted">
                        {e.storyCount} {e.storyCount === 1 ? 'story' : 'stories'}
                      </span>
                      <EditionStatusBadge status={e.status} />
                      <svg
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4 shrink-0 text-muted transition-transform duration-[140ms] ease-[var(--ease)] motion-safe:group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transition-none"
                        aria-hidden="true"
                      >
                        <path d="M6 3.5L10.5 8 6 12.5" />
                      </svg>
                      {e.status === 'rejected' && e.rejectionReason && (
                        <span className="min-w-0 basis-full line-clamp-2 break-words text-xs leading-relaxed text-status-err">
                          {e.rejectionReason}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
