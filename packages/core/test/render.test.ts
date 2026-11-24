import { describe, expect, test } from 'vitest';
import type { RenderedStory } from '../src/index.ts';
import { escapeMarkdown, renderEditionMarkdown } from '../src/index.ts';

function story(overrides: Partial<RenderedStory> = {}): RenderedStory {
  return {
    headlineEn: 'Nvidia posts record revenue',
    summaryEn: 'Nvidia reported record quarterly revenue driven by demand for AI chips.',
    headlineZh: '英伟达营收创纪录',
    summaryZh: '英伟达公布创纪录的季度营收，主要受 AI 芯片需求推动。',
    vocabulary: [{ term: 'revenue', definitionEn: 'Income from sales', glossZh: '营收' }],
    sources: [{ name: 'Example Feed', url: 'https://example.com/story' }],
    ...overrides,
  };
}

function render(stories: RenderedStory[]): string {
  return renderEditionMarkdown({ date: '2026-11-23', stories, missingSources: [] });
}

describe('renderEditionMarkdown escaping of model output', () => {
  test('escapes heading, link and emphasis markup in headlines and summaries', () => {
    const md = render([
      story({
        headlineEn: '## Breaking [news](https://evil.example) **now**',
        summaryEn: 'Read [x](y) and **this** first.\n## Injected heading',
        headlineZh: '**加粗标题** [链接](https://evil.example)',
        summaryZh: '摘要里的 [x](y) 与 **强调** 不应生效。',
      }),
    ]);
    // The template's own heading for the story is the only `## ` line start
    // contributed by this story's headline; the model's `##` is escaped.
    expect(md).toContain('## 1. \\#\\# Breaking \\[news\\]\\(https://evil.example\\) \\*\\*now\\*\\*');
    expect(md).toContain('Read \\[x\\]\\(y\\) and \\*\\*this\\*\\* first.');
    expect(md).toContain('\\#\\# Injected heading');
    expect(md).not.toContain('\n## Injected heading');
    expect(md).toContain('**\\*\\*加粗标题\\*\\* \\[链接\\]\\(https://evil.example\\)**');
    expect(md).toContain('摘要里的 \\[x\\]\\(y\\) 与 \\*\\*强调\\*\\* 不应生效。');
    // No live Markdown link from model text survives.
    expect(md).not.toContain('[x](y)');
    expect(md).not.toContain('[news](https://evil.example)');
  });

  test('escapes vocabulary term, definition and gloss without breaking the template bold', () => {
    const md = render([
      story({
        vocabulary: [
          { term: '**term**', definitionEn: 'A [linked](https://evil.example) definition', glossZh: '释义 **加粗**' },
        ],
      }),
    ]);
    expect(md).toContain(
      '- **\\*\\*term\\*\\*** — A \\[linked\\]\\(https://evil.example\\) definition · 释义 \\*\\*加粗\\*\\*',
    );
    expect(md).not.toContain('[linked](https://evil.example)');
  });

  test('does not escape source names/URLs, the date line, or the template Markdown', () => {
    const md = render([story()]);
    expect(md).toContain('# AI News · AI 新闻 — 2026-11-23');
    expect(md).toContain('## 1. Nvidia posts record revenue');
    expect(md).toContain('**英伟达营收创纪录**');
    expect(md).toContain('**Vocabulary · 词汇**');
    expect(md).toContain('Sources: [Example Feed](https://example.com/story)');
  });

  test('leaves ordinary English and CJK model text unchanged', () => {
    const md = render([story()]);
    expect(md).toContain('Nvidia reported record quarterly revenue driven by demand for AI chips.');
    expect(md).toContain('英伟达公布创纪录的季度营收，主要受 AI 芯片需求推动。');
    expect(md).toContain('- **revenue** — Income from sales · 营收');
  });

  test('escapes every separator line in summaries with consecutive separators', () => {
    const md = render([
      story({
        summaryEn: 'Lead\n---\n---\nFollow',
        summaryZh: '标题行\n===\n===\n后续',
      }),
    ]);
    expect(md).toContain('Lead\n\\---\n\\---\nFollow');
    expect(md).toContain('标题行\n\\===\n\\===\n后续');
    expect(md).not.toContain('Lead\n---');
    expect(md).not.toContain('\n---\nFollow');
    expect(md).not.toContain('\n===\n后续');
  });
});

describe('escapeMarkdown', () => {
  test('escapes list markers only at the start of a line', () => {
    expect(escapeMarkdown('- item')).toBe('\\- item');
    expect(escapeMarkdown('well - known')).toBe('well - known');
    expect(escapeMarkdown('1. first')).toBe('1\\. first');
    expect(escapeMarkdown('version 1.5 is out')).toBe('version 1.5 is out');
  });

  test('passes CJK text through unchanged', () => {
    expect(escapeMarkdown('中文标题与摘要，标点。照常渲染')).toBe('中文标题与摘要，标点。照常渲染');
  });

  test('escapes tildes so a model cannot open a tilde fence or strikethrough', () => {
    expect(escapeMarkdown('Before\n~~~\nfenced code\n~~~')).toBe('Before\n\\~\\~\\~\nfenced code\n\\~\\~\\~');
    expect(escapeMarkdown('~~struck~~')).toBe('\\~\\~struck\\~\\~');
  });

  test('escapes a line of dashes so it cannot become a Setext H2 or thematic break', () => {
    expect(escapeMarkdown('Some title\n---')).toBe('Some title\n\\---');
    expect(escapeMarkdown('Some title\n-')).toBe('Some title\n\\-');
    expect(escapeMarkdown('Before\n\n---\n\nAfter')).toBe('Before\n\n\\---\n\nAfter');
  });

  test('escapes a line of equals signs so it cannot become a Setext H1', () => {
    expect(escapeMarkdown('Some title\n===')).toBe('Some title\n\\===');
    expect(escapeMarkdown('Some title\n=')).toBe('Some title\n\\=');
  });

  test('escapes consecutive dash-only lines independently', () => {
    expect(escapeMarkdown('---\n---')).toBe('\\---\n\\---');
    expect(escapeMarkdown('---\n\n---')).toBe('\\---\n\n\\---');
    expect(escapeMarkdown('Title\n---\n---')).toBe('Title\n\\---\n\\---');
  });

  test('escapes consecutive equals-only lines independently', () => {
    expect(escapeMarkdown('===\n===')).toBe('\\===\n\\===');
    expect(escapeMarkdown('=\n=')).toBe('\\=\n\\=');
  });
});
