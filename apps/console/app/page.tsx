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
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <h1 className="text-2xl font-bold tracking-tight">Today&apos;s edition</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Live progress comes from the edition workflow&apos;s progress query. When it reaches{' '}
        <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">awaiting-approval</code>, Approve publishes it and
        Reject leaves it unpublished. Nobody deciding within the approval timeout auto-publishes it.
      </p>
      <div className="mt-6">
        {/* Keyed by date: after midnight the panel remounts for the new date instead of keeping yesterday's state. */}
        <EditionPanel key={today} date={today} timeZone={editionTimeZone()} initial={initial} />
      </div>

      <h2 className="mt-10 text-lg font-semibold">Recent editions</h2>
      {editions.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">No editions stored yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {editions.map((e) => (
            // Wraps on a phone: the date, count and status stay on the first line and a
            // rejection reason drops to its own line (at 375 px the old single row
            // pushed the status badge off-screen). From `sm` up it is one row again.
            <li
              key={e.date}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-zinc-50/80 motion-reduce:transition-none dark:hover:bg-zinc-800/40"
            >
              <Link
                href={`/editions/${e.date}`}
                className="mr-auto whitespace-nowrap font-medium tabular-nums text-blue-600 hover:underline dark:text-blue-400"
              >
                {e.date}
              </Link>
              {e.status === 'rejected' && e.rejectionReason && (
                <span
                  className="order-last min-w-0 basis-full truncate text-sm text-red-700 sm:order-none sm:max-w-56 sm:basis-auto dark:text-red-400"
                  title={e.rejectionReason}
                >
                  {e.rejectionReason}
                </span>
              )}
              <span className="whitespace-nowrap text-sm tabular-nums text-zinc-600 dark:text-zinc-400">
                {e.storyCount} stories
              </span>
              <EditionStatusBadge status={e.status} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
