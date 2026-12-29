// The stored edition status as a pill. Each status gets its own semantic token
// pair so a rejected edition is never mistaken for a draft (PR #16 review):
// published is ok, rejected is err, draft is warn. Unknown statuses fall back
// to the sunk neutral well.
const STATUS_STYLES: Record<string, string> = {
  published: 'bg-status-ok-bg text-status-ok',
  rejected: 'bg-status-err-bg text-status-err',
  draft: 'bg-status-warn-bg text-status-warn',
};
const FALLBACK_STYLE = 'bg-sunk text-ink-2';

const STATUS_LABELS: Record<string, string> = {
  published: 'Published',
  rejected: 'Rejected',
  draft: 'Draft',
};

export default function EditionStatusBadge({ status }: { status: string }) {
  const label = STATUS_LABELS[status] ?? status.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return (
    <span
      data-testid="edition-status"
      data-status={status}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-pill px-2.5 py-1 text-xs font-medium leading-none ${STATUS_STYLES[status] ?? FALLBACK_STYLE}`}
    >
      {label}
    </span>
  );
}
