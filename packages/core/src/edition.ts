/** An edition date in the edition's own time zone, formatted YYYY-MM-DD. */
export type EditionDate = string & { readonly __brand: 'EditionDate' };

const EDITION_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function parseEditionDate(value: string): EditionDate {
  if (!EDITION_DATE.test(value)) {
    throw new Error(`Invalid edition date "${value}", expected YYYY-MM-DD`);
  }
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new Error(`Edition date "${value}" does not exist`);
  }
  return value as EditionDate;
}

/** One workflow ID per date, so Temporal refuses a second concurrent run for the same edition. */
export function editionWorkflowId(date: EditionDate): string {
  return `edition-${date}`;
}

/** Stages reported by the edition workflow's progress query (Step 5). */
export const EDITION_STAGES = [
  'starting',
  'fetching',
  'clustering',
  'summarizing',
  'rendering',
  'awaiting-approval',
  'publishing',
  'published',
  'rejected',
] as const;
export type EditionStage = (typeof EDITION_STAGES)[number];
