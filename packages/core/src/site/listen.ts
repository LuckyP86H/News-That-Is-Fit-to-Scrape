// The Listen card, the player's markup and the podcast-app instructions
// (design Sections 6.2 and 6.3). Audio is played from the gated "/audio/…"
// path: a page never carries a listener token. Pure.
import {
  type EpisodeMeta,
  episodeJsonKey,
  PODCAST_LANGUAGES,
  type PodcastLanguage,
  podcastFeedKey,
} from '../episode.ts';
import { bi, escapeHtml } from './html.ts';

export type Episodes = Partial<Record<PodcastLanguage, EpisodeMeta>>;

/** Only a key under audio/ with plain file-name characters is ever played. */
const AUDIO_KEY = /^audio\/(?!.*\.\.)[A-Za-z0-9._-]+$/;

/**
 * The episode of one language, if it is something a page can play for this date:
 * either a daily episode for `date` or a weekly episode whose week covers `date`
 * (e.g. a Saturday weekly show surfaced on Friday's edition when news runs Mon–Fri).
 */
export function playableEpisode(
  episodes: Episodes | undefined,
  date: string,
  language: PodcastLanguage,
): EpisodeMeta | undefined {
  const episode = episodes?.[language];
  if (!episode || !AUDIO_KEY.test(episode.audioKey)) return undefined;
  const matchesDate =
    episode.date === date || (episode.fromDate !== undefined && episode.fromDate <= date && date <= episode.date);
  return matchesDate ? episode : undefined;
}

/** Each story's first chapter start, in seconds, in one episode. */
export function chapterStarts(episode: EpisodeMeta | undefined): Map<number, number> {
  const starts = new Map<number, number>();
  for (const chapter of episode?.chapters ?? []) {
    const { storyId, startSeconds } = chapter;
    if (storyId === undefined || !Number.isFinite(startSeconds) || startSeconds < 0 || starts.has(storyId)) continue;
    starts.set(storyId, Math.round(startSeconds * 10) / 10);
  }
  return starts;
}

const minutes = (seconds: number): number => Math.max(1, Math.round((Number.isFinite(seconds) ? seconds : 0) / 60));

const UI_LANG: Record<PodcastLanguage, string> = { en: 'en', zh: 'zh-Hans' };

function card(language: PodcastLanguage, episode: EpisodeMeta | undefined): string {
  const lang = UI_LANG[language];
  const zh = language === 'zh';
  // A language with no episode shows nothing.
  if (!episode) return '';
  const src = `/${escapeHtml(episode.audioKey)}`;
  const length = minutes(episode.durationSeconds);
  const hosts = escapeHtml(episode.hosts.join(zh ? '、' : ' & '));
  const play = zh ? '播放播客' : 'Play podcast';
  return [
    `<div class="${language}" lang="${lang}"><div class="lc" data-pod="${language}" data-json="/${escapeHtml(episodeJsonKey(episode.date, language))}" data-title="${escapeHtml(episode.title)}" data-hosts="${hosts}" data-duration="${Math.round(episode.durationSeconds) || 0}">`,
    `<button type="button" class="play js-only" data-act="toggle" aria-pressed="false"><span class="sr">${play}</span></button>`,
    `<p><b>${zh ? '收听播客' : 'Listen'} <span class="dur">${zh ? `${length} 分钟` : `${length} min`}</span></b><span>${zh ? 'AI 语音' : 'AI voices'}${hosts ? ` <span class="hosts">${hosts}</span>` : ''}</span></p>`,
    `<button type="button" class="script js-only" data-act="open" aria-haspopup="dialog">${zh ? '文字稿' : 'Transcript'}</button>`,
    `<audio controls preload="none" src="${src}"></audio>`,
    '</div></div>',
  ].join('');
}

/** Both tabs' cards; the stylesheet shows the chosen language's. */
export function listenSection(date: string, episodes: Episodes | undefined): string {
  const cards = PODCAST_LANGUAGES.map((language) => card(language, playableEpisode(episodes, date, language)));
  return `<section class="listen" aria-label="Podcast / 播客">${cards.join('')}</section>`;
}

export const hasEpisode = (episodes: Episodes | undefined, date: string): boolean =>
  PODCAST_LANGUAGES.some((language) => playableEpisode(episodes, date, language) !== undefined);

const button = (act: string, className: string, en: string, zh: string, visible = ''): string =>
  `<button type="button" class="${className}" data-act="${act}">${visible === '×' ? '<span aria-hidden="true">×</span>' : visible}<span class="sr">${bi(en, zh)}</span></button>`;

const transport = (): string =>
  [
    button('back', 'skipb', 'Back 15 seconds', '后退 15 秒', '−15'),
    button('toggle', 'play', 'Play or pause', '播放或暂停'),
    button('forward', 'skipb', 'Forward 15 seconds', '前进 15 秒', '+15'),
    '<button type="button" class="rate" data-act="rate"><span data-ui="rate">1×</span><span class="sr">' +
      `${bi('Playback speed', '播放速度')}</span></button>`,
  ].join('');

/** The failure banner; the player script writes why it failed into `why`. */
const failure = (): string =>
  `<div class="fail" role="alert" hidden><span>${bi('The audio did not load.', '音频加载失败。')}<small data-ui="why"></small></span>` +
  `<button type="button" data-act="retry">${bi('Retry', '重试')}</button></div>`;

/** The sticky mini-player and the full panel. Hidden until the player script uses them. */
export function playerMarkup(): string {
  return [
    '<div class="mini" id="mini" role="region" aria-label="Player / 播放器" hidden>',
    '<progress data-ui="progress" max="1" value="0" aria-hidden="true"></progress>',
    failure(),
    '<div><button type="button" class="now" data-act="open" aria-haspopup="dialog"><b data-ui="chapter"></b><small data-ui="sub"></small></button>',
    transport(),
    button('dismiss', 'x', 'Dismiss mini player', '关闭迷你播放器', '×'),
    '</div></div>',
    '<dialog class="pp" id="panel" aria-labelledby="pp-title"><header>',
    `<div class="top"><h2 id="pp-title" data-ui="title"></h2>${button('close', 'x', 'Close player panel', '关闭播放面板', '×')}</div>`,
    `<p>${bi('The hosts are AI voices reading an AI-written digest.', '两位主播是 AI 语音，朗读 AI 撰写的新闻摘要。')}</p>`,
    '<input type="range" data-ui="seek" min="0" max="1" step="1" value="0" aria-label="Position / 播放进度">',
    '<div class="times"><span data-ui="time">0:00</span><span data-ui="length">0:00</span></div>',
    failure(),
    `<div class="ctl">${transport()}</div></header>`,
    '<div class="views" role="group" aria-label="Show / 显示">',
    `<button type="button" data-view="transcript" aria-pressed="true">${bi('Transcript', '文字稿')}</button>`,
    `<button type="button" data-view="chapters" aria-pressed="false">${bi('Chapters', '章节')}</button></div>`,
    '<div class="scroll" data-ui="list" tabindex="-1"></div>',
    `<template data-ui="loading"><p class="state" role="status">${bi('Loading…', '加载中…')}</p></template>`,
    `<template data-ui="error"><div class="state" role="alert"><p>${bi('The transcript did not load.', '文字稿加载失败。')}</p><button type="button" class="retry" data-act="reload">${bi('Retry', '重试')}</button></div></template>`,
    '</dialog>',
  ].join('');
}

/**
 * How to follow a language's show in a podcast app. The private feed address
 * holds a per-listener token that no page knows, so this explains and never
 * invents a link.
 */
export function podcastAppHelp(): string {
  const block = (language: PodcastLanguage): string => {
    const zh = language === 'zh';
    const file = `…/${escapeHtml(podcastFeedKey(language))}`;
    const lines = zh
      ? [
          `订阅地址是你专属的私人链接，里面带有你的口令，结尾是 <code>${file}</code>。这个页面不知道它，请向本站管理者索取。`,
          'Apple 播客：资料库 → ⋯ → 通过网址关注节目。Pocket Casts 或 AntennaPod：通过网址添加。',
          '请勿转发：拿到链接的人都能收听。',
        ]
      : [
          `Your feed address is a private link made for you, ending in <code>${file}</code>. This page does not know it: ask the person who runs this site.`,
          'Apple Podcasts: Library → ⋯ → Follow a Show by URL. Pocket Casts or AntennaPod: add by URL.',
          'Keep it to yourself: anyone with the link can listen.',
        ];
    return `<details class="pod ${language}" lang="${UI_LANG[language]}"><summary>${zh ? '添加到播客应用' : 'Add to your podcast app'}</summary>${lines.map((l) => `<p>${l}</p>`).join('')}</details>`;
  };
  return PODCAST_LANGUAGES.map(block).join('');
}
