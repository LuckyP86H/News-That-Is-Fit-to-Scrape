import type { StorySummary } from './summary.ts';

export interface RenderedStory extends StorySummary {
  sources: { name: string; url: string }[];
}

/**
 * Escape model-produced text so it renders as inert plain text in Markdown.
 *
 * The model controls these strings, so characters that carry Markdown
 * structure — emphasis (`*`, `_`), code spans (backticks), links and images
 * (`[`, `]`, `(`, `)`), headings (`#`), blockquotes / raw HTML (`<`, `>`),
 * table separators (`|`) and tildes (`~`, which would otherwise open a
 * `~~~` fenced code block or GFM `~~strikethrough~~`) — are
 * backslash-escaped, as is the backslash itself. List markers at the start
 * of a line (`- `, `+ `, `1. `, `1) `) are escaped too, and a line
 * consisting solely of `-` characters or solely of `=` characters (with
 * optional surrounding whitespace) has its first character escaped, so it
 * cannot become a thematic break or a Setext heading underline. Together
 * these rules mean a summary cannot smuggle in a list, heading or
 * thematic break on a later line. Everything else — including all CJK
 * characters and ordinary sentence punctuation such as `.`, `!` and `?`
 * mid-line — passes through unchanged, so Chinese text is not mangled.
 * Only model output goes through here: the template's own Markdown, source
 * names/URLs (feed-controlled), the date and the missing-sources line are
 * rendered as-is.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([`*_[\]()#<>|~])/g, '\\$1')
    .replace(/^([ \t]*)(-)([ \t-]*)$/gm, '$1\\$2$3')
    .replace(/^([ \t]*)(=)([ \t=]*)$/gm, '$1\\$2$3')
    .replace(/^(\s*)([-+])(\s)/gm, '$1\\$2$3')
    .replace(/^(\s*)(\d+)([.)])(\s)/gm, '$1$2\\$3$4');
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
    lines.push(
      `## ${i + 1}. ${escapeMarkdown(s.headlineEn)}`,
      '',
      escapeMarkdown(s.summaryEn),
      '',
      `**${escapeMarkdown(s.headlineZh)}**`,
      '',
      escapeMarkdown(s.summaryZh),
      '',
    );
    if (s.vocabulary.length > 0) {
      lines.push('**Vocabulary · 词汇**', '');
      for (const v of s.vocabulary)
        lines.push(
          `- **${escapeMarkdown(v.term)}** — ${escapeMarkdown(v.definitionEn)} · ${escapeMarkdown(v.glossZh)}`,
        );
      lines.push('');
    }
    lines.push(`Sources: ${s.sources.map((src) => `[${src.name}](${src.url})`).join(' · ')}`, '');
  });
  if (input.missingSources.length > 0) {
    lines.push('---', '', `_Unavailable today: ${input.missingSources.join(', ')}_`, '');
  }
  return lines.join('\n');
}
