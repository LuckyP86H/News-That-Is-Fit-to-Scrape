// An invented 20-story bilingual edition and episode, shared by the site tests.
// Entirely synthetic: the companies, products and numbers do not exist. Text
// lengths follow what the summarizer produces (headline, 60-word summary, one
// "why" sentence, three vocabulary cards), so page weights are realistic.
import type { EpisodeMeta, PodcastLanguage, RenderedStory, StoryCategory } from '../src/index.ts';

const SEEDS: [StoryCategory, string, string, string][] = [
  [
    'models',
    'Example Lab releases a small open model that reads long contracts',
    'Example Lab 发布能读长合同的开源小模型',
    'Example Lab',
  ],
  [
    'infrastructure',
    'Northwind Cloud cuts GPU queue times with a new scheduler',
    'Northwind 云用新调度器缩短 GPU 排队时间',
    'Northwind Blog',
  ],
  [
    'agents',
    'Fabrikam says its coding agent now reviews its own pull requests',
    'Fabrikam 称其编程智能体可自查合并请求',
    'Fabrikam News',
  ],
  [
    'policy',
    'Regional regulator drafts disclosure rules for synthetic voices',
    '地区监管机构起草合成语音披露规则',
    'Example Gazette',
  ],
  [
    'research',
    'Study finds retrieval beats longer context on a legal benchmark',
    '研究发现检索在法律基准上胜过长上下文',
    'Contoso Research',
  ],
  ['products', 'Tailspin adds offline dictation to its note-taking app', 'Tailspin 笔记应用加入离线听写', 'Tailspin'],
  [
    'business',
    'Adventure Works raises funding to build inference chips',
    'Adventure Works 融资研发推理芯片',
    'Example Gazette',
  ],
  [
    'models',
    'Contoso ships a speech model tuned for noisy meeting rooms',
    'Contoso 推出适应嘈杂会议室的语音模型',
    'Contoso Research',
  ],
  [
    'infrastructure',
    'Open-source vector index reaches version 3 with disk-first storage',
    '开源向量索引发布 3.0 版，改用磁盘优先存储',
    'Hacker News',
  ],
  [
    'agents',
    'A browser agent benchmark adds tasks that require saying no',
    '浏览器智能体基准新增需要拒绝执行的任务',
    'Hacker News',
  ],
  [
    'research',
    'Researchers shrink fine-tuning memory with sparse checkpoints',
    '研究者用稀疏检查点压缩微调内存',
    '量子位',
  ],
  [
    'products',
    'Litware turns support transcripts into searchable answers',
    'Litware 把客服记录变成可检索答案',
    'Litware',
  ],
  [
    'other',
    'Developers share a guide to measuring model costs honestly',
    '开发者分享如实核算模型成本的指南',
    'Hacker News',
  ],
  [
    'business',
    'Proseware and Fabrikam sign a multi-year data agreement',
    'Proseware 与 Fabrikam 签署多年数据协议',
    'Example Gazette',
  ],
  ['policy', 'University publishes limits on automated grading', '大学公布自动评分使用限制', 'Example Gazette'],
  [
    'infrastructure',
    'Compiler update speeds up attention kernels on laptop chips',
    '编译器更新加快笔记本芯片注意力计算',
    'Northwind Blog',
  ],
  [
    'models',
    'Wingtip releases weights for a translation model covering 40 languages',
    'Wingtip 开放覆盖 40 种语言的翻译模型权重',
    '量子位',
  ],
  [
    'agents',
    'Planner and worker pattern cuts token use in a public experiment',
    '规划与执行分离模式在公开实验中节省用量',
    'Hacker News',
  ],
  ['research', 'A new test checks whether summaries invent numbers', '新测试检查摘要是否编造数字', 'Contoso Research'],
  ['other', 'Community meetup on local models opens registration', '本地模型社区聚会开放报名', 'Hacker News'],
];

export function fixtureStories(count = SEEDS.length, offset = 0): RenderedStory[] {
  return Array.from({ length: count }, (_, i) => {
    const seed = SEEDS[(i + offset) % SEEDS.length] as (typeof SEEDS)[number];
    const [category, headlineEn, headlineZh, source] = seed;
    const headlineOnly = i % 6 === 4;
    const storyId = offset * 100 + i + 1;
    return {
      storyId,
      headlineEn,
      headlineZh,
      summaryEn:
        'The team says the change is available now and works with existing tools. In its own tests, typical requests finished about a third faster, while quality stayed level on the public benchmark it chose to report.',
      summaryZh:
        '团队表示改动现已可用，并兼容现有工具。在其自行测试中，典型请求快了约三分之一，在所选公开基准上的质量保持不变。',
      // Some summaries cannot support a "why" sentence.
      whyEn: headlineOnly
        ? ''
        : 'Teams running their own models could lower latency without changing application code.',
      whyZh: headlineOnly ? '' : '自行部署模型的团队有望在不改应用代码的情况下降低延迟。',
      category,
      importance: i === 0 ? 5 : i < 3 ? 4 : 3,
      basis: headlineOnly ? ('headline' as const) : ('article' as const),
      vocabulary: [
        { term: 'inference', definitionEn: 'Running a trained model to get an answer', glossZh: '推理' },
        { term: 'latency', definitionEn: 'The delay before a response arrives', glossZh: '延迟' },
        { term: 'benchmark', definitionEn: 'A standard test used to compare systems', glossZh: '基准测试' },
      ],
      sources: [
        { name: source, url: `https://example.com/news/${storyId}` },
        ...(i % 5 === 0 ? [{ name: 'Second Source', url: `https://example.org/${storyId}` }] : []),
      ],
    };
  });
}

/** A ready episode: an opening, one chapter per leading story, and a close. */
export function fixtureEpisode(
  date: string,
  language: PodcastLanguage,
  stories: RenderedStory[],
  secondsPerChapter = 8,
): EpisodeMeta {
  const zh = language === 'zh';
  const hosts = zh ? ['小雨', '阿哲'] : ['Mia', 'Leo'];
  const covered = stories.slice(0, 5);
  const parts = [
    { title: zh ? '开场' : 'Opening', storyId: undefined as number | undefined },
    ...covered.map((s) => ({ title: zh ? s.headlineZh : s.headlineEn, storyId: s.storyId })),
    { title: zh ? '结束语' : 'Closing thought', storyId: undefined },
  ];
  const lines = zh
    ? [
        '早上好，我们来看今天的消息。',
        '这条值得展开说说，团队称现在就能用。',
        '听起来对自己部署模型的人很有帮助。',
        '对，不过数字来自他们自己的测试。',
      ]
    : [
        'Good morning, here is what stood out today.',
        'This one deserves a minute: the team says it is available now.',
        'That sounds useful for anyone running their own models.',
        'It does, though the numbers come from their own tests.',
      ];
  return {
    schemaVersion: 1,
    date,
    language,
    title: zh ? `AI 新闻播客 ${date}` : `AI News Podcast, ${date}`,
    description: zh ? '合成的测试节目。' : 'A synthetic test episode.',
    hosts,
    audioKey: `audio/${date}-${language}-synthetic.mp3`,
    bytes: parts.length * secondsPerChapter * 4000,
    durationSeconds: parts.length * secondsPerChapter,
    publishedAt: `${date}T11:00:00.000Z`,
    chapters: parts.map((p, i) => ({
      startSeconds: i * secondsPerChapter,
      title: p.title,
      ...(p.storyId === undefined ? {} : { storyId: p.storyId }),
    })),
    transcript: parts.flatMap((p, i) =>
      lines.map((text, j) => ({
        startSeconds: i * secondsPerChapter + (j * secondsPerChapter) / lines.length,
        speaker: hosts[j % 2] as string,
        kind: 'news' as const,
        text,
        ...(p.storyId === undefined ? {} : { storyId: p.storyId }),
      })),
    ),
  };
}
