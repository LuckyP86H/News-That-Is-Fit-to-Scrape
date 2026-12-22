// One story, in both languages, as a native <details> element (design Section 6).
// The DOM holds each text once; the stylesheet decides which language is shown,
// which one sits underneath, and when. Labels that repeat on every story (topic,
// "headline only", the toggle) and the topic's glyph are written by the
// stylesheet, in the reader's language, to keep a twenty-story page small.
// A story gives its facts; terms are explained in the podcast, not as a
// glossary under every story (the vocabulary stays in the edition JSON).
// Pure.
import type { RenderedStory } from '../render.ts';
import { splitFirstSentence } from '../sentences.ts';
import { escapeHtml, isSafeLinkUrl } from './html.ts';

/** Where a story sits in its day: one lead, a couple of featured stories, then the list. */
export type Rank = 'lead' | 'feat' | 'row';

export const rankOf = (index: number, story: Pick<RenderedStory, 'basis'>): Rank =>
  // A story known only by its headline is never given a large slot.
  story.basis === 'headline' ? 'row' : index === 0 ? 'lead' : index < 3 ? 'feat' : 'row';

/** The element ID of a story on its edition page: stable across re-exports when the story has an ID. */
export const storyAnchor = (story: RenderedStory, index: number): string =>
  `s${Number.isInteger(story.storyId) ? story.storyId : `-${index + 1}`}`;

const text = (value: string | undefined): string => value?.trim() ?? '';

/**
 * The line above a headline: the topic and the first source (and how many more).
 * A headline-only story is marked by the group it sits in, not on every row.
 */
export function storyKicker(story: RenderedStory): string {
  const parts: string[] = [];
  if (story.category) {
    // The topic's glyph and name come from the stylesheet, by the article's data-c.
    parts.push('<b></b>');
  }
  const first = story.sources[0];
  if (first) {
    const more = new Set(story.sources.map((s) => s.name)).size - 1;
    parts.push(`<span>${escapeHtml(first.name)}${more > 0 ? ` +${more}` : ''}</span>`);
  }
  return `<span class="k">${parts.join('')}</span>`;
}

/** A day is a level-2 heading and its groups level 3, so a story's headline is level 4. */
export function storyHeadline(story: RenderedStory): string {
  return `<h4><span class="en">${escapeHtml(story.headlineEn)}</span><span class="zh" lang="zh-Hans">${escapeHtml(story.headlineZh)}</span></h4>`;
}

/**
 * The teaser under a headline while the story is closed: the summary's first
 * sentence in each language, whole, so every story states what happened without
 * a tap and no teaser stops mid-sentence. The lead also carries the rest of its
 * summary, which the stylesheet shows where the lead has the room (wider screens).
 */
export function storyDek(story: RenderedStory, withRest = false): string {
  const part = (summary: string): string => {
    const { first, rest } = splitFirstSentence(summary);
    return escapeHtml(first) + (withRest && rest !== '' ? `<span class="rest">${escapeHtml(rest)}</span>` : '');
  };
  return `<span class="dek"><span class="en">${part(story.summaryEn)}</span><span class="zh" lang="zh-Hans">${part(story.summaryZh)}</span></span>`;
}

/** The lead's "why it matters" line under its teaser, when the summary has one in each language. */
function leadWhy(story: RenderedStory): string {
  const en = text(story.whyEn);
  const zh = text(story.whyZh);
  if (en === '' || zh === '') return '';
  return `<span class="wt"><span class="en">${escapeHtml(en)}</span><span class="zh" lang="zh-Hans">${escapeHtml(zh)}</span></span>`;
}

function storyText(lang: 'en' | 'zh', why: string, summary: string): string {
  const tag = lang === 'en' ? 'en' : 'zh-Hans';
  const whyBlock = why === '' ? '' : `<p class="why">${escapeHtml(why)}</p>`;
  return `<div class="tx ${lang}" lang="${tag}"><p>${escapeHtml(summary)}</p>${whyBlock}</div>`;
}

function sources(story: RenderedStory): string {
  if (story.sources.length === 0) return '';
  const links = story.sources
    .map((source) => {
      const name = escapeHtml(source.name);
      return isSafeLinkUrl(source.url) ? `<a href="${escapeHtml(source.url)}">${name}</a>` : `<span>${name}</span>`;
    })
    .join('');
  return `<p class="from">${links}</p>`;
}

export interface StoryChapters {
  en?: number;
  zh?: number;
}

export function renderStory(story: RenderedStory, index: number, chapters: StoryChapters = {}): string {
  const rank = rankOf(index, story);
  const id = storyAnchor(story, index);
  const attributes = [
    `class="s ${rank}"`,
    `id="${id}"`,
    ...(story.category ? [`data-c="${escapeHtml(story.category)}"`] : []),
    // Where each language's episode starts talking about this story: the player adds a ▶ button.
    ...(chapters.en === undefined ? [] : [`data-en="${chapters.en}"`]),
    ...(chapters.zh === undefined ? [] : [`data-zh="${chapters.zh}"`]),
  ].join(' ');
  // A headline-only summary only restates its headline: no teaser for it.
  const dek = story.basis === 'headline' ? '' : storyDek(story, rank === 'lead');
  // The lead also shows why it matters while closed (the stylesheet shows it on wider screens).
  const why = rank === 'lead' ? leadWhy(story) : '';
  const headlineOnly = story.basis === 'headline' ? '<p class="note"></p>' : '';
  const actions = `<label class="alt"><input type="checkbox" aria-label="EN/中文对照"><b></b></label>${sources(story)}`;
  return [
    `<article ${attributes}><details>`,
    `<summary>${storyKicker(story)}${storyHeadline(story)}${dek}${why}</summary>`,
    `<div class="b">${headlineOnly}`,
    storyText('en', text(story.whyEn), story.summaryEn),
    storyText('zh', text(story.whyZh), story.summaryZh),
    rank === 'lead' ? `<div class="act">${actions}</div>` : actions,
    '</div></details></article>',
  ].join('');
}
