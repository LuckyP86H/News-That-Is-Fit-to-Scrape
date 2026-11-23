import type { StorySummary } from './summary.ts';

export interface RenderedStory extends StorySummary {
  sources: { name: string; url: string }[];
}

/** Markdown for one edition. Short summaries plus links: never republish article text. */
export function renderEditionMarkdown(input: {
  date: string;
  stories: RenderedStory[];
  missingSources: string[];
}): string {
  const lines = [`# AI News · AI 新闻 — ${input.date}`, ''];
  if (input.stories.length === 0) lines.push('_No stories today. 今天没有新闻。_', '');
  input.stories.forEach((s, i) => {
    lines.push(`## ${i + 1}. ${s.headlineEn}`, '', s.summaryEn, '', `**${s.headlineZh}**`, '', s.summaryZh, '');
    if (s.vocabulary.length > 0) {
      lines.push('**Vocabulary · 词汇**', '');
      for (const v of s.vocabulary) lines.push(`- **${v.term}** — ${v.definitionEn} · ${v.glossZh}`);
      lines.push('');
    }
    lines.push(`Sources: ${s.sources.map((src) => `[${src.name}](${src.url})`).join(' · ')}`, '');
  });
  if (input.missingSources.length > 0) {
    lines.push('---', '', `_Unavailable today: ${input.missingSources.join(', ')}_`, '');
  }
  return lines.join('\n');
}
