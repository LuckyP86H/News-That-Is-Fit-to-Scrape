// A closed story's teaser (recurring error 18). On a phone, 16 of a day's 20 stories
// showed a headline and nothing else, and every teaser that did show was the whole
// summary cut by a line count, so it stopped mid-sentence ("...with the source
// text...."). The teaser is now the summary's first sentence, whole, on every
// screen. Sentence ends come from the shape of the text, not an abbreviation list:
// Intl.Segmenter alone splits "Mr." and "U.S." off as sentences. All text is invented.
import { describe, expect, test } from 'vitest';
import { renderPublishedEditionHtml } from '../src/publish.ts';
import { firstSentence, sentences, splitFirstSentence } from '../src/sentences.ts';
import { renderStory } from '../src/site/story.ts';
import { SITE_CSS_SOURCE } from '../src/site/styles.ts';
import { fixtureStories } from './site-fixture.ts';

describe('sentences are cut where a sentence ends, read from the shape of the text', () => {
  test.each([
    ['Mr. Lin of the U.S. office said Contoso Inc. cut prices by 3.5% on Jan. 4. Rivals waited.', 2],
    ['Contoso is betting on AI. The company hired 40 people.', 2],
    ['Prices rose 4%. Rivals followed.', 2],
    // A decimal at the end of a sentence is a number, not a dotted abbreviation.
    ['Sales rose 3.5. It beat estimates.', 2],
    ['The price is $5.00. It ships Monday.', 2],
    ['他说《可以。》随后离开。真的。', 3],
    ['Contoso Corp. said it would. Then it did.', 2],
    ['It ships on Sept. 9 in No. 1 form. Rivals wait.', 2],
    ['It shipped version 4. Then it paused.', 2],
    ['He said "It works." Then he left.', 2],
    ['Kestrel (kestrel.ai) raised $5 million. It will hire.', 2],
    ['Tools such as e.g. linters run first. Then tests run.', 2],
    ['The v2.1 release, at 1.5 GB, ships today', 1],
    ['研究人员发布了一项测试，比较摘要中的数字。它发现了问题！还有吗？', 3],
    ['青禾智能发布了 Q-7 模型（参数 70 亿）。售价 0.5 元。', 2],
    ['Release notes\nThe index now lives on SSD. Memory use fell.', 3],
  ])('%s', (text, count) => {
    const parts = sentences(text);
    expect(parts).toHaveLength(count);
    // Nothing is lost or reordered.
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });

  test('an ambiguous full stop keeps the pieces together: a longer sentence, never "Mr." alone', () => {
    expect(firstSentence('Prices rose 4%. 5 firms followed.')).toBe('Prices rose 4%. 5 firms followed.');
    expect(firstSentence('Mr. Lin spoke. Then Ms. Wu spoke.')).toBe('Mr. Lin spoke.');
    expect(firstSentence('Offices in the U.S. Then Europe.')).toBe('Offices in the U.S. Then Europe.');
  });

  test('the first sentence and the rest put back together are the text as written', () => {
    // A closing quote stays with the sentence it closes.
    expect(firstSentence('He said "It works." Then he left.')).toBe('He said "It works."');
    expect(firstSentence('他说：“可以。”随后离开。')).toBe('他说：“可以。”');
    expect(firstSentence('他说《可以。》随后离开。')).toBe('他说《可以。》');
    expect(splitFirstSentence('  One fact. Two facts.  ')).toEqual({ first: 'One fact.', rest: ' Two facts.' });
    expect(splitFirstSentence('第一句。第二句。')).toEqual({ first: '第一句。', rest: '第二句。' });
    expect(splitFirstSentence('Only one sentence.')).toEqual({ first: 'Only one sentence.', rest: '' });
    expect(splitFirstSentence('No end at all')).toEqual({ first: 'No end at all', rest: '' });
  });

  test('random summaries (held out: built from pieces no case above uses) lose nothing and end every piece at a mark', () => {
    // Pieces with full stops that do not end a sentence, in every position.
    const pieces = [
      'Dr. Okafor',
      'the U.K. unit',
      'Fabrikam Ltd.',
      'on Mar. 9',
      'version 7.2',
      '$1.25 a call',
      'about 0.4%',
      'Adatum Corp. units',
      'on Sept. 12',
      'Plan B.',
      'Nørdvik',
      'the e.g. case',
      'zh-CN',
      'GPT-style models',
      '"quoted"',
      '(see below)',
      'IBM',
      'it',
    ];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let trial = 0; trial < 300; trial++) {
      const count = 1 + rand(3);
      const written: string[] = [];
      for (let s = 0; s < count; s++) {
        const words = Array.from({ length: 2 + rand(4) }, () => pieces[rand(pieces.length)] as string);
        const end = ['.', '!', '?'][rand(3)] as string;
        written.push(`Contoso ${words.join(' and ')} grew${end}`);
      }
      const text = written.join(' ');
      const parts = sentences(text);
      expect(parts.join(' ')).toBe(text);
      // Every piece ends at a sentence mark; a split inside an abbreviation would end in a word.
      for (const part of parts) expect(part).toMatch(/[.!?]$/);
      // Each written sentence starts with "Contoso", so no piece may start anywhere else.
      for (const part of parts) expect(part.startsWith('Contoso ')).toBe(true);
      const { first, rest } = splitFirstSentence(text);
      expect(first + rest).toBe(text);
    }
  });
});

describe('(recurring error 18) every story states its fact without a tap, in a whole sentence', () => {
  const stories = fixtureStories();
  const page = renderPublishedEditionHtml({ date: '2026-11-27', stories, missingSources: [] });

  test('each teaser is the first sentence of its summary, in both languages', () => {
    const deks = [
      ...page.matchAll(
        /<span class="dek"><span class="en">(.*?)<\/span><span class="zh" lang="zh-Hans">(.*?)<\/span><\/span>/g,
      ),
    ];
    const summarised = stories.filter((s) => s.basis !== 'headline');
    expect(deks).toHaveLength(summarised.length);
    const fromHtml = (s: string) =>
      s
        .replace(/<span class="rest">.*$/, '')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
    for (const [i, m] of deks.entries()) {
      const story = summarised[i];
      expect(fromHtml(m[1] as string)).toBe(firstSentence(story?.summaryEn ?? ''));
      expect(fromHtml(m[2] as string)).toBe(firstSentence(story?.summaryZh ?? ''));
    }
  });

  test('only the lead carries the rest of its summary, for wider screens', () => {
    const [lead, second] = stories;
    if (!lead || !second) throw new Error('fixture needs two stories');
    const two = {
      ...lead,
      summaryEn: 'First fact. Second fact.',
      summaryZh: '第一。第二。',
      basis: 'article' as const,
    };
    expect(renderStory(two, 0)).toContain('First fact.<span class="rest"> Second fact.</span>');
    expect(renderStory(two, 0)).toContain('第一。<span class="rest">第二。</span>');
    expect(renderStory(two, 1)).not.toContain('class="rest"');
  });

  test('the phone stylesheet shows the teaser on every rank; only an opened story and the rest hide it', () => {
    // Everything before the first width query applies on a phone, in every language mode.
    const phone = SITE_CSS_SOURCE.slice(0, SITE_CSS_SOURCE.indexOf('@media (min-width:40rem)'));
    const hidden = [...phone.matchAll(/([^{}\n]*\.dek[^{}\n]*)\{[^}]*display:none/g)].map((m) =>
      (m[1] as string).trim(),
    );
    expect(hidden).toEqual(['details[open]>summary .dek', '.dek .rest']);
    // On a phone every teaser, the lead's included, has the same safety cut in every mode:
    // the longer cut is for the lead's whole summary, which only wider screens show.
    const cuts = [...phone.matchAll(/([^{}\n]*\.dek[^{}\n]*)\{[^}]*-webkit-line-clamp:(\w+)/g)].map((m) => m[2]);
    expect(new Set(cuts)).toEqual(new Set(['5', 'none']));
  });
});
