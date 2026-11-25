import Link from 'next/link';
import EditionPanel from '@/app/components/edition-panel';
import EditionStatusBadge from '@/app/components/status-badge';
import { listEditionRows, todayEditionDate } from '@/lib/editions';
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
        <EditionPanel date={today} initial={initial} />
      </div>

      <h2 className="mt-10 text-lg font-semibold">Recent editions</h2>
      {editions.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">No editions stored yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {editions.map((e) => (
            <li key={e.date} className="flex items-center justify-between gap-4 px-5 py-3">
              <Link href={`/editions/${e.date}`} className="font-medium text-blue-600 hover:underline">
                {e.date}
              </Link>
              <span className="flex items-center gap-3">
                {e.status === 'rejected' && e.rejectionReason && (
                  <span className="max-w-56 truncate text-sm text-red-700 dark:text-red-400" title={e.rejectionReason}>
                    {e.rejectionReason}
                  </span>
                )}
                <span className="text-sm text-zinc-600 dark:text-zinc-400">{e.storyCount} stories</span>
                <EditionStatusBadge status={e.status} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
