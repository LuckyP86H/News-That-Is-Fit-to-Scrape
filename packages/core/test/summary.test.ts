import { describe, expect, test } from 'vitest';
import {
  type CHECK_PROBLEM_KINDS,
  quotesSource,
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
    expect(verdict.problems[0]).toContain("(sources: the checker's account was not found in the sources");
    expect(verdict.problems[0]).not.toContain('Model-X99');
    expect(verdict.withheld).toEqual([expect.stringContaining('Model-X99')]);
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

// Proposal 2.4.1: the checker's own account of the sources is evidence only when it can be found in
// them. Made-up stand-ins for the 2026-12-14 self-poisoning reversals (public repo: no article text).
describe('verdictFromCheck never feeds checker-invented facts to the writer (2026-12-14 stories 306 and 311)', () => {
  const zhSource = [
    '鲸析智算发布新一代推理引擎',
    '鲸析智算发布新一代推理引擎。通过规模化与效率提升两条路径，大模型推理成本降至原来的1/20。此外，PDD架构单独可带来10%至15%的成本下降。',
  ].join('\n');
  const zhSummary = [
    "Jingxi Compute's new engine cuts inference costs to 1/20",
    'Jingxi Compute (鲸析智算) says its new engine cuts model inference costs to 1/20 through scale and efficiency gains.',
    '鲸析智算发布新一代推理引擎',
    '鲸析智算称，新一代推理引擎通过规模化与效率提升，将推理成本降至原来的1/20。',
  ].join('\n');
  const enSource = [
    'Acme plans its biggest phone lineup for its 20th anniversary',
    'Acme is preparing its largest number of phones in a single year, starting in early 2027. The first Acme phone shipped in 2007.',
  ].join('\n');
  const enSummary = 'Acme plans its largest number of phones in a single year starting early 2027.';
  type Kind = (typeof CHECK_PROBLEM_KINDS)[number];
  const finding = (claim: string, sourceSays: string, mismatch: string, kind: Kind = 'contradicts') => ({
    problems: [{ claim, sourceSays, mismatch, kind, isError: true }],
  });

  test('story-306: an attribution assembled from two source sentences is withheld, the finding is kept', () => {
    const verdict = verdictFromCheck(
      finding(
        'cuts model inference costs to 1/20 through scale and efficiency gains',
        'The source attributes the 1/20 cost cut to the PDD architecture, a different technical component',
        'credits the cut to the wrong component',
        'wrong-actor',
      ),
      zhSummary,
      zhSource,
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(1);
    expect(verdict.problems[0]).toContain('"cuts model inference costs to 1/20 through scale and efficiency gains"');
    expect(verdict.problems[0]).not.toContain('PDD');
    expect(verdict.withheld).toEqual([expect.stringContaining('PDD architecture')]);
  });

  test('story-306: a checker explanation with a figure no source states is replaced by neutral words', () => {
    const verdict = verdictFromCheck(
      finding(
        'cuts model inference costs to 1/20',
        '推理成本降至原来的1/20',
        '"to 1/20" really means 1/21 of the cost',
      ),
      zhSummary,
      zhSource,
    );
    expect(verdict.problems).toEqual([
      '"cuts model inference costs to 1/20": this contradicts the sources (sources: 推理成本降至原来的1/20)',
    ]);
  });

  test('story-311: an invented year in the explanation sets aside a claim one source sentence states', () => {
    const verdict = verdictFromCheck(
      finding(
        'starting early 2027',
        'not stated in the sources',
        'the launch is likely in 2026, twenty years after 2007',
      ),
      enSummary,
      enSource,
    );
    expect(verdict).toMatchObject({ ok: true, problems: [] });
    expect(verdict.ignored).toHaveLength(1);
  });

  test('story-311: a year the source states elsewhere (a dateline) is still not evidence for the wrong year', () => {
    const verdict = verdictFromCheck(
      finding('starting early 2027', 'the launch happens early in 2026, per the 20th anniversary', 'wrong year'),
      enSummary,
      `${enSource}\nPosted December 2026.`,
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).not.toContain('2026');
    expect(verdict.withheld).toHaveLength(1);
  });

  test('a verbatim quote, in either form, still reaches the writer (2026-12-08 story-222: PUE 1.23 written as 1.22)', () => {
    const source = '冷却改造后，数据中心 PUE 降至 1.23。\nCooling retrofit lowers data center PUE';
    const summary = 'The retrofit cut the data center PUE to 1.22.';
    expect(
      verdictFromCheck(finding('PUE to 1.22', 'PUE 降至 1.23', 'the figure is 1.23, not 1.22'), summary, source)
        .problems,
    ).toEqual(['"PUE to 1.22": the figure is 1.23, not 1.22 (sources: PUE 降至 1.23)']);
    expect(
      verdictFromCheck(
        finding(
          'PUE to 1.22',
          'Source 1 says "数据中心 PUE 降至 1.23", a different figure',
          'the figure is 1.23, not 1.22',
        ),
        summary,
        source,
      ).problems,
    ).toEqual(['"PUE to 1.22": the figure is 1.23, not 1.22 (sources: "数据中心 PUE 降至 1.23")']);
  });

  test("quotesSource: order, one sentence, and the sentence's own figures", () => {
    expect(quotesSource('推理成本降至原来的1/20', zhSource)).toBe(true);
    // Every token is in the source, but the figure and the component come from different sentences.
    expect(quotesSource('PDD架构带来1/20的成本下降', zhSource)).toBe(false);
    // An English paraphrase of a Chinese source is not a quote of it.
    expect(quotesSource('costs fell to one twentieth', zhSource)).toBe(false);
    // Decimals and versions do not split a sentence.
    expect(
      quotesSource('NovaModel-V3.5 scored 1.23 points higher', 'Lab says NovaModel-V3.5 scored 1.23 points higher.'),
    ).toBe(true);
  });
});

// Proposal 2.4.2: the deterministic entity guard, on made-up names (public repo rule).
describe('summaryEntityProblems: invented names and versions, without false alarms (2026-12-16 stories 338/339/341)', () => {
  const zh = { headlineZh: '新模型发布', summaryZh: '实验室发布了新模型。' };
  const en = (headlineEn: string, summaryEn: string) => ({ headlineEn, summaryEn, ...zh });

  test('a version written with another dash or a "v" is the same version', () => {
    // U+2011 non-breaking hyphen, as many publishers write model names.
    expect(
      summaryEntityProblems(en('NovaModel-3.5 ships', 'Lab ships NovaModel-3.5.'), [
        {
          title: 'Lab ships NovaModel\u20113.5 for coding',
          excerpt: 'The NovaModel\u20113.5 release targets coding agents.',
        },
      ]),
    ).toEqual([]);
    expect(
      summaryEntityProblems(en('NovaModel-3.5 ships', 'Lab ships NovaModel-3.5.'), [
        { title: 'Lab ships NovaModel v3.5', excerpt: 'NovaModel v3.5 targets coding agents.' },
      ]),
    ).toEqual([]);
    expect(
      summaryEntityProblems(en('Covid-19 tool for K-12 schools', 'It runs on Wi-Fi 7 routers.'), [
        { title: 'A school tool', excerpt: 'A tool for schools.' },
      ]),
    ).toEqual([]);
  });

  test('a summary that drops part of a version names another model', () => {
    expect(
      summaryEntityProblems(en('NovaModel-V3 tops index', 'NovaModel-V3 tops the coding index.'), [
        { title: 'NovaModel V3.5 tops the coding index', excerpt: '' },
      ]),
    ).toEqual([expect.stringContaining('"NovaModel-V3" is not named in any source')]);
  });

  test('a name whose words only hide inside other source words is still invented', () => {
    expect(
      summaryEntityProblems(en('Analysts announce a chip fleet', 'Ann Lee said analysts announced a fleet of chips.'), [
        { title: 'Analysts announce a fleet of new inference chips', excerpt: '' },
      ]),
    ).toEqual([expect.stringContaining('"Ann Lee" is not named in the sources')]);
  });

  test('story-339: a stub excerpt (a short teaser) gets the same name check as an empty one', () => {
    expect(
      summaryEntityProblems(
        en('Online grocery tools are glitchy', 'Retail analyst Alex Mercer says online grocery tools are glitchy.'),
        [
          {
            title: 'Online grocery tools are glitchy, says a new review',
            excerpt:
              'In 1916 a grocer in a river town let shoppers pick goods from open shelves for the first time […]',
          },
        ],
      ),
    ).toEqual([expect.stringContaining('"Alex Mercer" is not named in the sources')]);
  });

  test('a Title Case headline is not a list of names, and Chinese sources are left to the model check', () => {
    expect(
      summaryEntityProblems(en('Startup Raises Funds For Robot Hands', 'A startup raised funds for robot hands.'), [
        { title: 'Startup raised funds for robot hands', excerpt: '' },
      ]),
    ).toEqual([]);
    expect(
      summaryEntityProblems(
        en('Lanshan Robotics unveils a robot hand', 'Lanshan Robotics (蓝山机器人) unveiled a robot hand.'),
        [{ title: '蓝山机器人发布灵巧手', excerpt: '' }],
      ),
    ).toEqual([]);
  });
});

// 2026-12-30 story-544: sourceSentences() split on "U.S." and falsely withheld a
// verbatim checker quote as "not found in the sources". Synthetic stand-ins.
describe('quotesSource and verdictFromCheck keep verbatim evidence across abbreviations (2026-12-30 story-544)', () => {
  const source = [
    'Highlights from the quarterly tech briefing!',
    'A U.S. robotics supplier opened a new test lab for warehouse drones. The facility will hire forty engineers.',
    'Meridian raises $230M to expand cloud hardware; Mr. Lin led the round at Northwind Inc. on Tuesday.',
  ].join('\n');

  test('a verbatim quote containing "U.S." or "Mr." is verified and reaches the writer instead of being withheld', () => {
    const quote = 'A U.S. robotics supplier opened a new test lab for warehouse drones';
    expect(quotesSource(quote, source)).toBe(true);
    expect(quotesSource('Mr. Lin led the round at Northwind Inc. on Tuesday', source)).toBe(true);

    const verdict = verdictFromCheck(
      {
        problems: [
          {
            claim: "leads with Meridian's $230M raise",
            sourceSays: quote,
            mismatch: "the briefing leads with the warehouse drone lab, not Meridian's raise",
            kind: 'contradicts',
            isError: true,
          },
        ],
      },
      "The briefing leads with Meridian's $230M raise for cloud hardware.",
      source,
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.withheld).toBeUndefined();
    expect(verdict.problems).toEqual([
      `"leads with Meridian's $230M raise": the briefing leads with the warehouse drone lab, not Meridian's raise (sources: ${quote})`,
    ]);
  });

  test('verbatim quotes across a semicolon pass, while cross-sentence stitching and dropped scale units still fail', () => {
    expect(quotesSource('Meridian raises $230M to expand cloud hardware; Mr. Lin led the round', source)).toBe(true);
    // Cross-sentence stitching across a real sentence end is still rejected.
    expect(quotesSource('warehouse drones. The facility', source)).toBe(false);
    // Non-contiguous stitching across semicolon clauses is still rejected.
    expect(quotesSource('Meridian raises $230M at Northwind on Tuesday', source)).toBe(false);
    // Dropping a scale word from a contiguous span ("raised 230" vs "raised 230 million") is still rejected.
    expect(quotesSource('raised 230', 'Meridian raised 230 million in a new round.')).toBe(false);
  });

  test('rejects single tokens, <= 10 altered numbers or dropped scales, cross-semicolon masks, and hallucinated model IDs', () => {
    expect(quotesSource('2026', 'Acme ships in 2027.\nPosted December 2026.')).toBe(false);
    expect(quotesSource('PDD', '此外，PDD架构单独可带来10%至15%的成本下降。')).toBe(false);
    expect(quotesSource('raised $5', 'Meridian raised $5 billion in a new round.')).toBe(false);
    expect(quotesSource('Meridian raised $3.5', 'Meridian raised $3.5B in Series C.')).toBe(false);
    expect(quotesSource('估值达到 5', '估值达到 5 亿美元。')).toBe(false);
    expect(quotesSource('冷却改造后，数据中心 PUE 降至 1.99', '冷却改造后，数据中心 PUE 降至 1.23。')).toBe(false);
    expect(
      quotesSource(
        '$0.99 in · $1.32 out per 1M · 270+ tok/s · 1M context',
        '$0.33 in · $1.32 out per 1M · 270+ tok/s · 1M context',
      ),
    ).toBe(false);
    expect(quotesSource('大模型推理成本降至原来的1/9', '大模型推理成本降至原来的1/20。')).toBe(false);
    expect(
      quotesSource('Meridian raised 230', 'Meridian raised 230 million in Series B; the team grew to 230 people.'),
    ).toBe(false);
    expect(
      quotesSource(
        'The team grew to 230 people; Meridian raised 230',
        'The team grew to 230 people; Meridian raised 230 million.',
      ),
    ).toBe(false);
    // A repeated earlier clause must not mask the dropped scale word.
    expect(
      quotesSource(
        'the team grew; Meridian raised 230',
        'Meridian raised 230; the team grew; Meridian raised 230 million.',
      ),
    ).toBe(false);
    expect(
      quotesSource(
        'Lab released NovaModel-V3.5 scoring 3.5 on coding agents',
        'Lab released NovaModel scoring 3.5 on coding agents.',
      ),
    ).toBe(false);

    const hallucinatedId = verdictFromCheck(
      {
        problems: [
          {
            claim: 'Lab released NovaModel',
            sourceSays: 'Lab released NovaModel-V3.5 for coding agents with strong benchmark results on Tuesday',
            mismatch: 'wrong model name',
            kind: 'wrong-actor',
            isError: true,
          },
        ],
      },
      'Lab released NovaModel on Tuesday.',
      'Lab released NovaModel for coding agents with strong benchmark results on Tuesday.',
    );
    expect(hallucinatedId.ok).toBe(false);
    expect(hallucinatedId.withheld).toHaveLength(1);
    expect(hallucinatedId.problems[0]).not.toContain('NovaModel-V3.5');
  });

  test('multi-fragment sourceSays passes only when all kept fragments belong to the same source sentence', () => {
    const zhSource =
      '通过规模化与效率提升两条路径，大模型推理成本降至原来的1/20。此外，PDD架构单独可带来10%至15%的成本下降。';
    const stitched = verdictFromCheck(
      {
        problems: [
          {
            claim: 'cuts inference costs to 1/20',
            sourceSays: 'The source attributes "推理成本降至原来的1/20" to "PDD架构"',
            mismatch: 'credits the wrong component',
            kind: 'wrong-actor',
            isError: true,
          },
        ],
      },
      'The engine cuts inference costs to 1/20 through scaling.',
      zhSource,
    );
    expect(stitched.ok).toBe(false);
    expect(stitched.withheld).toHaveLength(1);
    expect(stitched.problems[0]).not.toContain('PDD');

    const sameSentence = verdictFromCheck(
      {
        problems: [
          {
            claim: "Meridian's $230M raise",
            sourceSays: 'Source 1 notes "Meridian raises $230M" and "Mr. Lin led the round"',
            mismatch: 'round attribution differs',
            kind: 'wrong-actor',
            isError: true,
          },
        ],
      },
      "Meridian's $230M raise was led by Contoso.",
      source,
    );
    expect(sameSentence.ok).toBe(false);
    expect(sameSentence.withheld).toBeUndefined();
    expect(sameSentence.problems[0]).toContain('"Meridian raises $230M"; "Mr. Lin led the round"');
  });

  test('preserves verbatim sourceSays containing inline quotes or nested smart quotes', () => {
    const inlineSource = 'The lab called its approach "zero-shot distillation" and cut latency by 40%.';
    const inlineVerdict = verdictFromCheck(
      {
        problems: [
          {
            claim: 'cut latency by 50%',
            sourceSays: inlineSource,
            mismatch: 'latency fell by 40%, not 50%',
            kind: 'contradicts',
            isError: true,
          },
        ],
      },
      'The lab cut latency by 50%.',
      inlineSource,
    );
    expect(inlineVerdict.ok).toBe(false);
    expect(inlineVerdict.withheld).toBeUndefined();
    expect(inlineVerdict.problems).toEqual([
      `"cut latency by 50%": latency fell by 40%, not 50% (sources: ${inlineSource})`,
    ]);

    const smartSource = 'He called it “fast” and cut costs by 40%.';
    const smartVerdict = verdictFromCheck(
      {
        problems: [
          {
            claim: 'cut costs by 50%',
            sourceSays: `Source 1 says: "${smartSource}"`,
            mismatch: 'costs fell by 40%, not 50%',
            kind: 'contradicts',
            isError: true,
          },
        ],
      },
      'The system cut costs by 50%.',
      smartSource,
    );
    expect(smartVerdict.ok).toBe(false);
    expect(smartVerdict.withheld).toBeUndefined();
    expect(smartVerdict.problems).toEqual([`"cut costs by 50%": costs fell by 40%, not 50% (sources: ${smartSource})`]);
  });
});
