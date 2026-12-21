// Held-out material for the link check: five invented companies written after
// the check was built, in name shapes none of the development fixtures has (a
// Chinese name with a different Latin name, a lowercase brand with a dot, a
// common English word, a Latin name with a non-ASCII letter, a Chinese-only
// article). Nothing here was used to develop `checkConnections`; the tests on it
// were written to find where the check fails, not to show that it passes.
import type { ConnectionProposal, EpisodeMaterial, EpisodeStory } from '@newsroom/core';

const story = (s: EpisodeStory): EpisodeStory => s;

export const QINGHE = story({
  storyId: 201,
  headlineEn: 'Qinghe AI opens the weights of its speech model',
  summaryEn:
    'Qinghe AI released the weights of its speech recognition model under an open license. The model runs on a single laptop GPU.',
  whyEn: 'Teams can run speech recognition on their own machines.',
  headlineZh: '青禾智能开放语音模型权重',
  summaryZh: '青禾智能以开放许可证发布了语音识别模型的权重。这个模型在一块笔记本显卡上就能运行。',
  whyZh: '团队可以在自己的机器上做语音识别。',
  sources: [
    {
      name: 'Proseware Report',
      url: 'https://example.com/proseware/qinghe',
      title: 'Qinghe AI publishes speech model weights',
      excerpt:
        'Qinghe AI, a speech startup, published the full weights of its recognition model on Tuesday. The license allows commercial use. Qinghe AI said the model runs on a single laptop GPU.',
    },
  ],
});

export const KESTREL = story({
  storyId: 202,
  headlineEn: 'kestrel.ai halves the price of its code-review API',
  summaryEn: 'kestrel.ai halved the price of its code-review API on every plan. The new price starts next month.',
  whyEn: 'Small teams can add automated review for less.',
  headlineZh: 'kestrel.ai 代码审查 API 价格减半',
  summaryZh: 'kestrel.ai 把代码审查 API 的价格全线减半。新价格下个月起生效。',
  whyZh: '小团队能用更少的钱加上自动审查。',
  sources: [
    {
      name: 'Wingtip News',
      url: 'https://example.com/wingtip/kestrel',
      title: 'kestrel.ai cuts code-review prices',
      excerpt:
        'kestrel.ai will charge half as much for its code-review API starting next month. The company said the price cut covers every plan.',
    },
  ],
});

export const HARBOR = story({
  storyId: 203,
  headlineEn: 'Harbor opens a 5,000-hour speech dataset to researchers',
  summaryEn:
    'Harbor released a speech dataset of 5,000 hours under an open license. Researchers can use it to train recognition models.',
  whyEn: 'Speech models can be trained without buying data.',
  headlineZh: 'Harbor 向研究者开放 5000 小时语音数据集',
  summaryZh: 'Harbor 以开放许可证发布了 5000 小时的语音数据集。研究人员可以用它训练识别模型。',
  whyZh: '训练语音模型不用再买数据。',
  sources: [
    {
      name: 'Trey Research Daily',
      url: 'https://example.com/trey/harbor',
      title: 'Harbor frees its speech dataset',
      excerpt:
        'Harbor, a data company, said its 5,000-hour speech dataset is now free for research. The release follows requests from university labs, the company said.',
    },
  ],
});

export const NORDVIK = story({
  storyId: 204,
  headlineEn: 'Nørdvik Labs raises the price of its GPU cloud by 15 percent',
  summaryEn: 'Nørdvik Labs raised the hourly price of its GPU cloud by 15 percent, citing power costs.',
  whyEn: 'Teams renting GPUs by the hour will pay more from February.',
  headlineZh: 'Nørdvik Labs GPU 云涨价 15%',
  summaryZh: 'Nørdvik Labs 把 GPU 云的小时价格上调 15%，理由是电费上涨。',
  whyZh: '按小时租 GPU 的团队从 2 月起要多花钱。',
  sources: [
    {
      name: 'Woodgrove Wire',
      url: 'https://example.com/woodgrove/nordvik',
      title: 'Nørdvik Labs to charge more for GPUs',
      excerpt:
        'Nørdvik Labs told customers that GPU instances will cost 15 percent more per hour from February. The company blamed higher power prices in its data centers.',
    },
  ],
});

export const XINGHE = story({
  storyId: 205,
  headlineEn: 'Xinghe Robotics pauses home robot preorders after a battery recall',
  summaryEn: 'Xinghe Robotics paused preorders for its home robot after a battery recall.',
  whyEn: 'Buyers who already paid can ask for a full refund.',
  headlineZh: '星河机器人因电池召回暂停家用机器人预订',
  summaryZh: '星河机器人因电池召回暂停了家用机器人的预订。',
  whyZh: '已经付款的用户可以申请全额退款。',
  sources: [
    {
      name: '量子位',
      url: 'https://example.com/qbit/xinghe',
      title: '星河机器人暂停预订',
      excerpt: '星河机器人周三表示，由于一批电池存在过热风险，公司暂停家用机器人的预订。已付款的用户可以全额退款。',
    },
  ],
});

export const HELDOUT_STORIES = [QINGHE, KESTREL, HARBOR, NORDVIK, XINGHE];

export function heldoutMaterial(): EpisodeMaterial {
  return {
    date: '2026-12-22',
    stories: structuredClone(HELDOUT_STORIES),
    words: [],
    recentEpisodes: [],
    firstEpisode: false,
  };
}

/** How each company is written, in English and in Chinese where the Chinese differs. */
export const HELDOUT_NAMES: Record<number, { en: string; zh?: string }> = {
  201: { en: 'Qinghe AI', zh: '青禾智能' },
  202: { en: 'kestrel.ai' },
  203: { en: 'Harbor' },
  204: { en: 'Nørdvik Labs' },
  205: { en: 'Xinghe Robotics', zh: '星河机器人' },
};

const link = (
  storyIds: number[],
  evidence: [number, number][],
  label: string,
  idea: string,
  kind: ConnectionProposal['kind'] = 'shared',
): ConnectionProposal => ({
  kind,
  storyIds,
  label,
  evidence: evidence.map(([storyId, sentence]) => ({ storyId, sentence })),
  idea,
  close: false,
});

/**
 * Proposals with the decision an editor would make on structure alone, and why.
 * Sentence numbers follow `materialSentences`: summary (en), summary (zh), why
 * (en), why (zh), then the article text.
 */
export const HELDOUT_CASES: { name: string; proposal: ConnectionProposal; planned: number[]; keep: boolean }[] = [
  {
    name: 'two open releases, each cited by its own first sentence',
    proposal: link(
      [201, 203],
      [
        [201, 1],
        [203, 1],
      ],
      'open releases',
      'Qinghe AI and Harbor both opened speech work.',
    ),
    planned: [201, 203],
    keep: true,
  },
  {
    name: 'prices moving opposite ways, one side cited from Chinese text',
    proposal: link(
      [202, 204],
      [
        [202, 3],
        [204, 2],
      ],
      'prices move apart',
      'kestrel.ai cut while Nørdvik Labs raised.',
      'contrast',
    ),
    planned: [202, 204],
    keep: true,
  },
  {
    name: 'a citation from a Chinese-only article',
    proposal: link(
      [205, 204],
      [
        [205, 5],
        [204, 1],
      ],
      'hardware costs',
      '星河机器人 and Nørdvik Labs both hit hardware costs.',
    ),
    planned: [204, 205],
    keep: true,
  },
  {
    name: 'a sentence number past the end of the story',
    proposal: link(
      [201, 205],
      [
        [201, 1],
        [205, 7],
      ],
      'speech',
      'Both are about speech.',
    ),
    planned: [201, 205],
    keep: false,
  },
  {
    name: 'two citations of one story and none of the other',
    proposal: link(
      [202, 203],
      [
        [202, 1],
        [202, 2],
      ],
      'cheaper',
      'Both got cheaper.',
    ),
    planned: [202, 203],
    keep: false,
  },
  {
    name: 'a story that is not in the plan',
    proposal: link(
      [201, 202],
      [
        [201, 1],
        [202, 1],
      ],
      'developer tools',
      'Both are developer tools.',
    ),
    planned: [201, 203],
    keep: false,
  },
  {
    name: 'sentence zero, which does not exist',
    proposal: link(
      [203, 204],
      [
        [203, 0],
        [204, 1],
      ],
      'data and compute',
      'Data on one side, compute on the other.',
    ),
    planned: [203, 204],
    keep: false,
  },
];
