// One story, in both languages, as a native <details> element (design Section 6).
// The DOM holds each text once; the stylesheet decides which language is shown,
// which one sits underneath, and when. Labels that repeat on every story (topic,
// "headline only", the toggle, "vocabulary") are written by the stylesheet, in
// the reader's language, to keep a twenty-story page small. Pure.
import type { RenderedStory } from '../render.ts';
import { escapeHtml, isSafeLinkUrl } from './html.ts';

/** Where a story sits on the page: one lead, a couple of featured stories, then the dense list. */
export type Rank = 'lead' | 'feat' | 'row';

export const rankOf = (index: number, story: Pick<RenderedStory, 'basis'>): Rank =>
  // A story known only by its headline is never given a large slot.
  story.basis === 'headline' ? 'row' : index === 0 ? 'lead' : index < 3 ? 'feat' : 'row';

/** The element ID of a story on its edition page: stable across re-exports when the story has an ID. */
export const storyAnchor = (story: RenderedStory, index: number): string =>
  `s${Number.isInteger(story.storyId) ? story.storyId : `-${index + 1}`}`;

const text = (value: string | undefined): string => value?.trim() ?? '';

/** The line above a headline: topic, first source (and how many more), and the headline-only mark. */
export function storyKicker(story: RenderedStory): string {
  const parts: string[] = [];
  if (story.category) {
    // The topic's name comes from the stylesheet, by the article's data-c.
    parts.push('<b></b>');
  }
  const first = story.sources[0];
  if (first) {
    const more = new Set(story.sources.map((s) => s.name)).size - 1;
    parts.push(`<span>${escapeHtml(first.name)}${more > 0 ? ` +${more}` : ''}</span>`);
  }
  if (story.basis === 'headline') parts.push('<i></i>');
  return `<span class="k">${parts.join('')}</span>`;
}

export function storyHeadline(story: RenderedStory): string {
  return `<h3><span class="en">${escapeHtml(story.headlineEn)}</span><span class="zh" lang="zh-Hans">${escapeHtml(story.headlineZh)}</span></h3>`;
}

/**
 * The teaser under a lead or featured headline while the story is closed: the
 * start of the summary, so a reader learns what happened before why it matters.
 * Kept to two lines on a phone so the first screen still shows several headlines.
 */
export function storyDek(story: RenderedStory): string {
  return `<span class="dek"><span class="en">${escapeHtml(story.summaryEn)}</span><span class="zh" lang="zh-Hans">${escapeHtml(story.summaryZh)}</span></span>`;
}

function storyText(lang: 'en' | 'zh', why: string, summary: string): string {
  const tag = lang === 'en' ? 'en' : 'zh-Hans';
  const whyBlock = why === '' ? '' : `<p class="why">${escapeHtml(why)}</p>`;
  return `<div class="tx ${lang}" lang="${tag}"><p>${escapeHtml(summary)}</p>${whyBlock}</div>`;
}

function vocabulary(story: RenderedStory): string {
  if (story.vocabulary.length === 0) return '';
  const cards = story.vocabulary
    .map(
      (v) =>
        `<dt>${escapeHtml(v.term)} <i lang="zh-Hans">${escapeHtml(v.glossZh)}</i></dt><dd>${escapeHtml(v.definitionEn)}</dd>`,
    )
    .join('');
  return `<details class="v"><summary data-n="${story.vocabulary.length}"></summary><dl lang="en">${cards}</dl></details>`;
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
  const number = rank === 'row' ? `<span class="n">${index + 1}</span>` : '';
  const dek = rank === 'row' ? '' : storyDek(story);
  const headlineOnly = story.basis === 'headline' ? '<p class="note"></p>' : '';
  return [
    `<article ${attributes}><details>`,
    `<summary>${number}${storyKicker(story)}${storyHeadline(story)}${dek}</summary>`,
    `<div class="b">${headlineOnly}`,
    storyText('en', text(story.whyEn), story.summaryEn),
    storyText('zh', text(story.whyZh), story.summaryZh),
    '<label class="alt"><input type="checkbox"><b></b></label>',
    vocabulary(story),
    sources(story),
    '</div></details></article>',
  ].join('');
}
