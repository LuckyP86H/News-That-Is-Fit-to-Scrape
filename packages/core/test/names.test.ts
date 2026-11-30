// Names stay in their own spelling in Chinese text.
import { describe, expect, test } from 'vitest';
import { restoreNames } from '../src/names.ts';
import { readerStories } from '../src/publish.ts';
import { fixtureStories } from './site-fixture.ts';

describe('restoring names', () => {
  test('a transliteration becomes the name, spaced from Chinese but not from punctuation', () => {
    // The headline published on 2026-11-29.
    expect(restoreNames('传出克劳德静默降级输出的说法')).toBe('传出 Claude 静默降级输出的说法');
    expect(restoreNames('克洛德、杰米尼和米斯特拉尔，')).toBe('Claude、Gemini 和 Mistral，');
    expect(restoreNames('传出 克劳德 降级')).toBe('传出 Claude 降级');
  });

  test('a name given twice is said once', () => {
    expect(restoreNames('安索罗匹克（Anthropic）发布')).toBe('Anthropic 发布');
    expect(restoreNames('使用 Claude (克劳德) 的团队')).toBe('使用 Claude 的团队');
  });

  test("a person's transliterated name and other text are left alone", () => {
    const text = '克劳德·香农的信息论；腾讯与英伟达；speculative decoding（推测解码）';
    expect(restoreNames(text)).toBe(text);
  });

  test('stored stories are shown with names restored', () => {
    const [first] = fixtureStories(1);
    if (!first) throw new Error('No fixture story');
    const story = { ...first, headlineZh: '克劳德发布更新', whyZh: undefined };
    expect(readerStories([story])[0]?.headlineZh).toBe('Claude 发布更新');
  });
});
