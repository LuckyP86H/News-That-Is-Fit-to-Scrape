// The stored edition status as a pill. Each status gets its own colour so a
// rejected edition is never mistaken for a draft (PR #16 review): published
// is green, rejected is red, draft is amber. Unknown statuses fall back to
// the neutral zinc style.
const STATUS_STYLES: Record<string, string> = {
  published: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  draft: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
};
const FALLBACK_STYLE = 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200';

export default function EditionStatusBadge({ status }: { status: string }) {
  return (
    <span
      data-testid="edition-status"
      className={`rounded-full px-3 py-1 text-sm font-medium ${STATUS_STYLES[status] ?? FALLBACK_STYLE}`}
    >
      {status}
    </span>
  );
}
