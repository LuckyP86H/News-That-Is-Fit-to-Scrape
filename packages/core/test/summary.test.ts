import { describe, expect, test } from 'vitest';
import {
  quotesSummary,
  StorySummary,
  sourceMaterialProblems,
  summaryEntityProblems,
  summaryFormatProblems,
  verdictFromCheck,
} from '../src/index.ts';

function vocabularyItem(term: string) {
  return { term, definitionEn: `Definition of ${term}`, glossZh: '释义' };
}

function summaryWithVocabulary(count: number) {
  return {
    headlineEn: 'Nvidia posts record revenue',
    summaryEn: 'Nvidia reported record quarterly revenue driven by demand for AI chips.',
    headlineZh: '英伟达营收创纪录',
    summaryZh: '英伟达公布创纪录的季度营收，主要受 AI 芯片需求推动。',
    vocabulary: Array.from({ length: count }, (_, i) => vocabularyItem(`term-${i + 1}`)),
  };
}

describe('StorySummary vocabulary bounds', () => {
  // Prompt v3: a story with nothing worth explaining carries no card, so the
  // writer is never pushed to pad the list.
  test('accepts 0 to 5 vocabulary items', () => {
    for (const count of [0, 1, 3, 5]) {
      expect(StorySummary.parse(summaryWithVocabulary(count)).vocabulary).toHaveLength(count);
    }
  });

  test('rejects more than 5 vocabulary items', () => {
    expect(StorySummary.safeParse(summaryWithVocabulary(6)).success).toBe(false);
    expect(() => StorySummary.parse(summaryWithVocabulary(6))).toThrow();
  });
});

describe('sourceMaterialProblems (LEARNING.md proposal 1)', () => {
  test('flags the 2026-11-27 story-2 meta-summary, in both languages', () => {
    const problems = sourceMaterialProblems({
      headlineEn: 'Title-only listing lacks body text for story on Claude',
      summaryEn:
        "The provided source consists solely of a Hacker News article titled 'Claude sabotaging SOTA ML research tasks.' The excerpt section contains no text.",
      headlineZh: '仅包含标题的帖子缺少关于 Claude 正文文本',
      summaryZh: '摘录部分没有任何文本，无法提供关于该主题的任何细节。',
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('describes the source material');
    expect(problems[0]).toContain('"excerpt"');
    expect(problems[0]).toContain('"摘录"');
  });

  test('each language is caught on its own', () => {
    const clean = summaryWithVocabulary(3);
    expect(sourceMaterialProblems({ ...clean, summaryEn: 'The excerpts do not say when.' })).toHaveLength(1);
    expect(sourceMaterialProblems({ ...clean, summaryZh: '来源正文为空。' })).toHaveLength(1);
  });

  test('passes a normal summary and an honest title-based one', () => {
    expect(sourceMaterialProblems(summaryWithVocabulary(3))).toEqual([]);
    // The 2026-11-27 story-1 shape: built from an HN title alone, and fine.
    expect(
      sourceMaterialProblems({
        headlineEn: 'Fields Medalists express concern over lack of research on AI and encryption',
        summaryEn:
          "Fields-winning mathematicians have voiced worries about an 'eerie silence' regarding research on protecting encryption against AI.",
        headlineZh: '菲尔兹奖得主担心人工智能与加密领域研究陷入诡异的沉寂',
        summaryZh: '菲尔兹奖得主对保护加密免受人工智能威胁的研究陷入沉寂表示担忧。',
      }),
    ).toEqual([]);
  });
});

// Made-up stand-ins for the 2026-11-30 drops (public repo: no article text).
describe('verdictFromCheck', () => {
  const summary = [
    'Northwind cuts video pose GPU time by 43%',
    'At Northwind World 2026, Northwind said a test on ten videos cut GPU time per hour of video by about 43%.',
    'Qingniao Technology (青鸟科技) 称测试中每小时视频的 GPU 用时减少约 43%。',
  ].join('\n');
  const problem = (
    claim: string,
    sourceSays = 'not stated in the sources',
    isError = true,
    mismatch = 'the sources do not say this',
  ) => ({ claim, sourceSays, mismatch, kind: 'not-stated' as const, isError });

  test('a problem quoting the summary fails it, with the quote and the source in the feedback', () => {
    expect(
      verdictFromCheck(
        { problems: [problem('cut GPU time per hour of video by about 43%', 'about 40%', true, '43% instead of 40%')] },
        summary,
      ),
    ).toEqual({
      ok: false,
      problems: ['"cut GPU time per hour of video by about 43%": 43% instead of 40% (sources: about 40%)'],
    });
  });

  test('working notes and confirmations are set aside, so a faithful summary passes', () => {
    const verdict = verdictFromCheck(
      {
        problems: [
          problem('about 43%', 'This matches.', false),
          problem("Let's re-evaluate the date issue", 'If today is before 2026 this is a future event.'),
          problem('GPT-6.2 Astra is likely a hallucination'),
        ],
      },
      summary,
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
    expect(verdict.ignored).toHaveLength(3);
  });

  test('a real problem still fails the summary when notes surround it', () => {
    const verdict = verdictFromCheck(
      {
        problems: [problem('about 43%', 'Matches.', false), problem('Northwind World 2026', 'the event is not named')],
      },
      summary,
    );
    expect(verdict).toMatchObject({
      ok: false,
      problems: ['"Northwind World 2026": the sources do not say this (sources: the event is not named)'],
    });
  });

  // The 2026-11-30 replay: confirmations marked as errors, the source quoted
  // as agreeing (stories 59, 67, 72). Naming no difference sets them aside.
  test('a problem that names no difference is set aside, whatever isError says', () => {
    for (const mismatch of ['none', 'None.', 'no difference', 'They agree', '一致', '']) {
      const verdict = verdictFromCheck(
        { problems: [problem('Qingniao Technology (青鸟科技)', '青鸟科技', true, mismatch)] },
        summary,
      );
      expect(verdict.ok, mismatch).toBe(true);
      expect(verdict.ignored).toHaveLength(1);
    }
  });

  test('a mismatch that only starts like "none" still counts', () => {
    const verdict = verdictFromCheck(
      { problems: [problem('about 43%', 'up to 43%', true, 'none of the sources say "about"; they say "up to"')] },
      summary,
    );
    expect(verdict.ok).toBe(false);
  });

  test('quotes tolerate small copying slips, checker framing prefixes, and match Chinese', () => {
    expect(quotesSummary('the summary invents a Contoso partnership', summary)).toBe(false);
    expect(quotesSummary('Northwind said a test on ten videos cut the GPU time', summary)).toBe(true);
    expect(quotesSummary('The summary states about 43%', summary)).toBe(true);
    expect(quotesSummary("Headline (EN): 'Northwind cuts video pose GPU time by 43%'", summary)).toBe(true);
    expect(quotesSummary('Summary (EN): The summary claims about 43%', summary)).toBe(true);
    expect(quotesSummary("Summary (ZH): '每小时视频的 GPU 用时减少约 43%'", summary)).toBe(true);
    expect(quotesSummary('摘要称每小时视频的 GPU 用时减少约 43%', summary)).toBe(true);
    expect(quotesSummary('每小时视频的 GPU 用时', summary)).toBe(true);
    expect(quotesSummary('永久封禁', summary)).toBe(false);
    expect(quotesSummary('', summary)).toBe(false);
  });

  test('an empty answer is a pass with nothing set aside', () => {
    expect(verdictFromCheck({ problems: [] }, summary)).toEqual({ ok: true, problems: [] });
  });

  test('deduplicates repeated identical problems from the checker', () => {
    const dup = problem('Northwind World 2026', 'not named', true, 'event not stated');
    const verdict = verdictFromCheck({ problems: [dup, dup] }, summary);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual(['"Northwind World 2026": event not stated (sources: not named)']);
  });
});

describe('summaryFormatProblems (2026-12-04 story-143 "," headline)', () => {
  const valid = summaryWithVocabulary(0);

  test('passes valid bilingual summaries including short mixed-script Chinese headlines and empty why fields', () => {
    expect(summaryFormatProblems({ ...valid, whyEn: '', whyZh: '' })).toEqual([]);
    expect(summaryFormatProblems({ ...valid, headlineZh: 'OpenAI 发布 GPT-5' })).toEqual([]);
  });

  test('flags punctuation-only, blank, or wrong-script headlines and summaries', () => {
    expect(summaryFormatProblems({ ...valid, headlineZh: ', ' })).toEqual([
      expect.stringContaining('Chinese headline (", ") is empty or malformed'),
    ]);
    expect(summaryFormatProblems({ ...valid, headlineZh: 'OpenAI' })).toEqual([
      expect.stringContaining('Chinese headline ("OpenAI") is empty or malformed'),
    ]);
    expect(summaryFormatProblems({ ...valid, headlineEn: '...' })).toEqual([
      expect.stringContaining('English headline ("...") is empty or malformed'),
    ]);
    expect(summaryFormatProblems({ ...valid, summaryEn: '   ' })).toEqual([
      expect.stringContaining('English summary ("   ") is empty or malformed'),
    ]);
    expect(summaryFormatProblems({ ...valid, summaryZh: '—' })).toEqual([
      expect.stringContaining('Chinese summary ("—") is empty or malformed'),
    ]);
  });

  test('flags non-empty malformed why fields while allowing empty ones', () => {
    expect(summaryFormatProblems({ ...valid, whyEn: ', ', whyZh: '...' })).toEqual([
      expect.stringContaining('English "why" (", ") is malformed'),
      expect.stringContaining('Chinese "why" ("...") is malformed'),
    ]);
  });
});

describe('anti-poisoning checker grounding & summaryEntityProblems', () => {
  test('verdictFromCheck ignores a hallucinated checker counter-date when the summary claim is grounded in sourceText', () => {
    const summaryText = 'Acme plans its largest hardware cycle starting early 2027.';
    const sourceText = 'Acme will mark its 20-year milestone with new devices coming early in the year in 2027.';
    const verdict = verdictFromCheck(
      {
        problems: [
          {
            claim: 'starting early 2027',
            sourceSays: 'likely 2026 based on the 20-year milestone',
            mismatch: 'timeline should be 2026 rather than 2027',
            kind: 'contradicts',
            isError: true,
          },
        ],
      },
      summaryText,
      sourceText,
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
    expect(verdict.ignored).toHaveLength(1);
  });

  test('verdictFromCheck sanitizes ungrounded sourceSays when the summary claim itself is ungrounded', () => {
    const summaryText = 'Acme cut latency to 1/20 via the TurboMesh router.';
    const sourceText = 'Acme cut production latency to 1/20 overall, while TurboMesh reduced cost by 12%.';
    const verdict = verdictFromCheck(
      {
        problems: [
          {
            claim: 'cut latency to 1/20 via the TurboMesh router',
            sourceSays: 'TurboMesh achieved a 75% reduction on Model-X99',
            mismatch: 'attributes the 1/20 latency cut to TurboMesh alone',
            kind: 'wrong-actor',
            isError: true,
          },
        ],
      },
      summaryText,
      sourceText,
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain('(sources: not stated in the sources)');
    expect(verdict.problems[0]).not.toContain('Model-X99');
  });

  test('summaryEntityProblems flags invented versioned model IDs and invented names on title-only stories', () => {
    expect(
      summaryEntityProblems(
        {
          headlineEn: 'NovaModel-V3.5 climbs 12 spots over NovaModel-V3 on coding index',
          summaryEn: 'Alex Mercer said NovaModel-V3.5 beat NovaModel-V3.',
          headlineZh: 'NovaModel-V3.5 编码指数上升 12 位',
          summaryZh: 'NovaModel-V3.5 较 NovaModel-V3 提升 12 位。',
        },
        [{ title: 'New NovaModel Flash gains 12 points on coding agent index', excerpt: '' }],
      ),
    ).toEqual([
      expect.stringContaining('"NovaModel-V3.5" is not named in any source'),
      expect.stringContaining('"NovaModel-V3" is not named in any source'),
      expect.stringContaining('"Alex Mercer" is not named in the sources'),
    ]);
  });
});
