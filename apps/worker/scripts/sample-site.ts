// A sample reading site for design work and review, exported by the real
// exportEdition into a directory, then served by the real site Worker:
//   node apps/worker/scripts/sample-site.ts <out-dir>
//   pnpm preview:site <out-dir> [port]
// Nine weeks of invented weekday editions: a full day with both podcasts, a
// day with only the English one, a degraded day that is mostly headlines, a
// three-story day, days with sources missing, and a long archive behind them.
// Everything is invented: the companies, people, products and numbers. The
// database is a throwaway file; nothing is read from or sent to anywhere else.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { type EpisodeMeta, PROMPT_VERSION, type StoryCategory, type TurnKind } from '@newsroom/core';
import { openDb, schema } from '@newsroom/core/db';
import { createDirectoryUploader, publishActivities } from '../src/activities/publish.ts';

interface Seed {
  category: StoryCategory;
  importance: number;
  headlineEn: string;
  summaryEn: string;
  whyEn: string;
  headlineZh: string;
  summaryZh: string;
  whyZh: string;
  vocabulary: { term: string; definitionEn: string; glossZh: string }[];
  sources: string[];
  /** Only a headline reached the summarizer: no excerpt, no "why". */
  headlineOnly?: boolean;
}

const SEEDS: Seed[] = [
  {
    category: 'models',
    importance: 5,
    headlineEn: 'NovaModel 4 Mini fits a 128,000-token context on one laptop GPU',
    summaryEn:
      'Example Lab released NovaModel 4 Mini, an open-weights model with 8 billion parameters that can read a 128,000-token context on a single 16 GB laptop GPU. The lab credits a compressed attention cache that it says uses 60 percent less memory than its previous release. The weights ship under a research licence; commercial use needs a separate agreement.',
    whyEn: 'Long contracts and codebases can now be read on a laptop, without sending them to a cloud service.',
    headlineZh: 'NovaModel 4 Mini 在一块笔记本 GPU 上跑通 12.8 万 token 上下文',
    summaryZh:
      'Example Lab 发布开放权重模型 NovaModel 4 Mini，参数量 80 亿，可在一块 16GB 显存的笔记本 GPU 上读取 12.8 万 token 的上下文。该实验室称，这得益于压缩后的注意力缓存，内存占用比上一版少六成。权重采用研究许可发布，商业使用需另行签约。',
    whyZh: '长合同和整个代码库可以直接在笔记本上读完，不必上传到云端。',
    vocabulary: [
      {
        term: 'context window',
        definitionEn: 'How much text a model can take into account at once',
        glossZh: '上下文窗口',
      },
      { term: 'open weights', definitionEn: 'Model parameters that anyone can download and run', glossZh: '开放权重' },
      {
        term: 'attention cache',
        definitionEn: 'Stored intermediate results that save a model from recomputing earlier text',
        glossZh: '注意力缓存',
      },
    ],
    sources: ['Example Lab Blog', 'Hacker News'],
  },
  {
    category: 'infrastructure',
    importance: 4,
    headlineEn: 'Northwind Cloud halves GPU queue times with a fair-share scheduler',
    summaryEn:
      'Northwind Cloud has moved its shared GPU clusters to a fair-share scheduler that gives each team a guaranteed slice and lends idle capacity to others. In a two-week trial across 400 GPUs, the median wait for a training job fell from 38 minutes to 17. Northwind says lent capacity can be taken back within 30 seconds when its owner needs it.',
    whyEn: 'Teams sharing expensive GPUs can get faster turnaround without buying more hardware.',
    headlineZh: 'Northwind 云改用公平份额调度，GPU 排队时间减半',
    summaryZh:
      'Northwind 云把共享 GPU 集群换成公平份额调度器：每个团队有保底配额，闲置算力可以借给其他团队。在覆盖 400 块 GPU 的两周试运行中，训练任务排队时间的中位数从 38 分钟降到 17 分钟。Northwind 称，原团队需要时，借出的算力可在 30 秒内收回。',
    whyZh: '共用昂贵 GPU 的团队不用加购硬件，也能更快拿到算力。',
    vocabulary: [
      {
        term: 'scheduler',
        definitionEn: 'Software that decides which job runs on which machine, and when',
        glossZh: '调度器',
      },
      { term: 'median', definitionEn: 'The middle value when results are sorted', glossZh: '中位数' },
    ],
    sources: ['Northwind Engineering Blog'],
  },
  {
    category: 'agents',
    importance: 4,
    headlineEn: "Fabrikam's coding agent now runs the tests before it opens a pull request",
    summaryEn:
      "Fabrikam updated its coding agent so that it runs a project's full test suite and attaches the results before opening any pull request. If a test fails, the agent tries one fix, then hands the branch to a person with a short note on what broke. Fabrikam says the share of agent pull requests that reviewers rejected fell from 41 percent to 23 percent in its own repositories.",
    whyEn: 'Reviewers spend less time on agent changes that were never going to pass.',
    headlineZh: 'Fabrikam 编程智能体在提交合并请求前先跑完测试',
    summaryZh:
      'Fabrikam 更新了旗下编程智能体：提交任何合并请求前，先运行项目的完整测试并附上结果。若有测试失败，智能体只尝试修复一次，随后把分支交给人工，并附上一段说明。Fabrikam 称，在其自有代码库中，被评审者拒绝的智能体合并请求占比从 41% 降至 23%。',
    whyZh: '评审者不用再花时间看那些注定通不过的智能体改动。',
    vocabulary: [
      { term: 'pull request', definitionEn: 'A proposed code change submitted for review', glossZh: '合并请求' },
      { term: 'test suite', definitionEn: 'The full set of automated tests for a project', glossZh: '测试套件' },
    ],
    sources: ['Fabrikam News', 'Hacker News'],
  },
  {
    category: 'policy',
    importance: 4,
    headlineEn: 'Regulator proposes labels for synthetic voices in advertising',
    summaryEn:
      'A regional consumer regulator published draft rules that would require ads using a synthetic voice to say so, aloud or on screen, at the start of the ad. The draft covers radio, streaming audio and video. Public comments are open for 60 days, and the regulator says final rules could take effect next autumn.',
    whyEn: 'Anyone producing ads with AI voices may need to plan for a disclosure line.',
    headlineZh: '监管机构拟要求广告标注合成语音',
    summaryZh:
      '某地区消费者监管机构发布规则草案：使用合成语音的广告，须在开头以口播或字幕加以说明。草案覆盖广播、流媒体音频和视频广告。公众意见征集期为 60 天，监管机构称最终规则最早明年秋季生效。',
    whyZh: '用 AI 配音做广告的团队，可能要提前准备一句披露声明。',
    vocabulary: [
      {
        term: 'disclosure',
        definitionEn: 'A required statement that tells people something they should know',
        glossZh: '披露',
      },
    ],
    sources: ['Example Gazette'],
  },
  {
    category: 'research',
    importance: 3,
    headlineEn: 'Contoso study: retrieval beats a longer context window on legal questions',
    summaryEn:
      'Researchers at Contoso compared two ways of answering questions about long legal filings: feeding the whole filing to a model with a very long context, or retrieving the five most relevant passages first. On their 1,200-question benchmark, retrieval answered 71 percent correctly against 64 percent for the long context, at about a fifth of the cost per question.',
    whyEn: 'A bigger context window is not automatically the better or cheaper choice for document questions.',
    headlineZh: 'Contoso 研究：法律问答中，检索胜过更长的上下文',
    summaryZh:
      'Contoso 的研究人员比较了回答长篇法律文书问题的两种方式：把整份文书交给超长上下文的模型，或先检索出最相关的五段。在他们的 1200 题基准上，检索方案的正确率为 71%，长上下文为 64%，而每题成本约为后者的五分之一。',
    whyZh: '处理文档问答时，上下文窗口更大并不一定更好，也不一定更省钱。',
    vocabulary: [
      {
        term: 'retrieval',
        definitionEn: 'Finding the most relevant passages before the model answers',
        glossZh: '检索',
      },
      { term: 'benchmark', definitionEn: 'A fixed set of tasks used to compare systems', glossZh: '基准测试' },
    ],
    sources: ['Contoso Research'],
  },
  {
    category: 'products',
    importance: 3,
    headlineEn: 'Tailspin Notes adds offline dictation in 12 languages',
    summaryEn:
      'Tailspin added dictation to its note-taking app that runs entirely on the device, with no audio sent to a server. It supports 12 languages at launch, including Mandarin and Spanish, and works on phones released in the past four years. Tailspin says accuracy is slightly lower than its cloud dictation in noisy places.',
    whyEn: 'Notes from meetings or interviews can stay on the phone.',
    headlineZh: 'Tailspin 笔记加入 12 种语言的离线听写',
    summaryZh:
      'Tailspin 为旗下笔记应用加入完全在设备端运行的听写功能，音频不会上传服务器。首发支持 12 种语言，包括普通话和西班牙语，可在近四年发布的手机上使用。Tailspin 表示，在嘈杂环境中，其准确率略低于云端听写。',
    whyZh: '会议或采访的录音笔记可以只留在手机里。',
    vocabulary: [
      {
        term: 'on-device',
        definitionEn: 'Running on the phone or laptop itself rather than on a server',
        glossZh: '端侧',
      },
    ],
    sources: ['Tailspin Blog'],
  },
  {
    category: 'business',
    importance: 3,
    headlineEn: 'Adventure Works raises $120 million to build inference chips',
    summaryEn:
      'Chip start-up Adventure Works raised $120 million to bring its first inference accelerator to market. The company says the chip is built for running models rather than training them, and that sample boards will reach early customers in the second half of next year. Two existing investors led the round.',
    whyEn: 'Another challenger is betting that serving models, not training them, is where chip demand will grow.',
    headlineZh: 'Adventure Works 融资 1.2 亿美元研发推理芯片',
    summaryZh:
      '芯片初创公司 Adventure Works 完成 1.2 亿美元融资，用于推出首款推理加速芯片。公司称，这款芯片面向模型推理而非训练，样板将于明年下半年交付首批客户。本轮由两家老股东领投。',
    whyZh: '又一家挑战者押注：芯片需求的增长点在模型推理，而不是训练。',
    vocabulary: [
      { term: 'inference', definitionEn: 'Running a trained model to get answers', glossZh: '推理' },
      { term: 'accelerator', definitionEn: 'A chip designed to speed up one kind of computation', glossZh: '加速器' },
    ],
    sources: ['Example Gazette'],
  },
  {
    category: 'models',
    importance: 3,
    headlineEn: 'Contoso releases a speech model tuned for noisy meeting rooms',
    summaryEn:
      "Contoso released a speech recognition model trained on recordings from crowded meeting rooms, with overlapping speakers and air-conditioning noise. On its own test set, the company reports a word error rate of 9 percent, against 14 percent for its previous model. The model is available through Contoso's API at the same price as before.",
    whyEn: 'Meeting transcripts could need fewer manual corrections.',
    headlineZh: 'Contoso 推出适应嘈杂会议室的语音模型',
    summaryZh:
      'Contoso 发布一款语音识别模型，训练数据来自人声交叠、空调噪声明显的拥挤会议室录音。在公司自建的测试集上，其词错误率为 9%，上一代模型为 14%。新模型通过 Contoso 的 API 提供，价格不变。',
    whyZh: '会议记录需要人工修改的地方可能会更少。',
    vocabulary: [
      { term: 'word error rate', definitionEn: 'The share of words a speech system gets wrong', glossZh: '词错误率' },
    ],
    sources: ['Contoso Research', 'Hacker News'],
  },
  {
    category: 'infrastructure',
    importance: 3,
    headlineEn: 'Open-source vector index Quillmap 3.0 moves to disk-first storage',
    summaryEn:
      'Version 3.0 of Quillmap, an open-source vector index, keeps most of its data on SSD instead of in memory. The maintainers say a 100-million-vector index now needs 12 GB of RAM instead of 180 GB, while search latency rises from 4 to 9 milliseconds. The release also adds filtering by metadata during search.',
    whyEn: 'Large semantic-search indexes could run on much cheaper machines.',
    headlineZh: '开源向量索引 Quillmap 3.0 改为磁盘优先存储',
    summaryZh:
      '开源向量索引 Quillmap 发布 3.0 版，大部分数据改存 SSD 而非内存。维护者称，一亿条向量的索引现在只需 12GB 内存，此前需要 180GB，搜索延迟则从 4 毫秒升至 9 毫秒。新版还支持在搜索时按元数据过滤。',
    whyZh: '大规模语义搜索索引有望跑在便宜得多的机器上。',
    vocabulary: [
      {
        term: 'vector index',
        definitionEn: 'A data structure for finding items with similar embeddings',
        glossZh: '向量索引',
      },
      { term: 'latency', definitionEn: 'The delay before a result comes back', glossZh: '延迟' },
    ],
    sources: ['Hacker News'],
  },
  {
    category: 'agents',
    importance: 3,
    headlineEn: 'New browser-agent benchmark scores whether an agent knows when to refuse',
    summaryEn:
      'University researchers published a benchmark of 300 web tasks for browser agents, a quarter of which should be refused, such as buying something without confirmation. The best agent they tested completed 62 percent of the ordinary tasks but refused only 35 percent of the ones it should have.',
    whyEn: 'Knowing when to stop matters as much as finishing the task.',
    headlineZh: '新的浏览器智能体基准考察“该拒绝时是否拒绝”',
    summaryZh:
      '一组高校研究者发布了包含 300 个网页任务的浏览器智能体基准，其中四分之一应当拒绝执行，例如未经确认就下单购物。在受测的智能体中，表现最好的一款完成了 62% 的常规任务，但应拒绝的任务只拒绝了 35%。',
    whyZh: '知道何时停下，和把任务做完一样重要。',
    vocabulary: [
      {
        term: 'browser agent',
        definitionEn: 'Software that uses a web browser to complete tasks for a person',
        glossZh: '浏览器智能体',
      },
    ],
    sources: ['Hacker News'],
  },
  {
    category: 'research',
    importance: 2,
    headlineEn: 'Sparse checkpoints cut fine-tuning memory by half, Trey Research reports',
    summaryEn:
      'A Trey Research paper describes saving only the weights that change during fine-tuning. On a 7-billion-parameter model, the method halved peak memory and shrank checkpoint files from 14 GB to 1.1 GB, with no measurable loss on three evaluation sets.',
    whyEn: 'Fine-tuning a mid-sized model could fit on a single consumer GPU.',
    headlineZh: 'Trey Research：稀疏检查点让微调内存减半',
    summaryZh:
      'Trey Research 的一篇论文提出，微调时只保存发生变化的权重。在 70 亿参数的模型上，该方法让内存峰值减半，检查点文件从 14GB 缩小到 1.1GB，在三个评测集上没有可测量的损失。',
    whyZh: '中等规模模型的微调，有望在一块消费级 GPU 上完成。',
    vocabulary: [
      {
        term: 'fine-tuning',
        definitionEn: 'Further training of a model on a smaller, specific dataset',
        glossZh: '微调',
      },
      { term: 'checkpoint', definitionEn: "A saved copy of a model's weights during training", glossZh: '检查点' },
    ],
    sources: ['Trey Research', '量子位'],
  },
  {
    category: 'products',
    importance: 2,
    headlineEn: 'Litware turns support transcripts into a searchable answer base',
    summaryEn:
      'Litware launched a tool that reads past support calls and chats, groups similar questions and drafts answers for support agents to approve. Each draft links back to the conversations it came from. Litware says personal details are removed before anything is stored.',
    whyEn: 'Support teams can reuse answers they have already given instead of rewriting them.',
    headlineZh: 'Litware 把客服记录变成可检索的答案库',
    summaryZh:
      'Litware 推出一款工具，读取过往的客服通话和聊天记录，归并相似问题，并起草答案供客服审批。每条草稿都附有来源对话的链接。Litware 称，个人信息在存储前会被删除。',
    whyZh: '客服团队可以复用已经给过的答案，不必每次重写。',
    vocabulary: [
      { term: 'knowledge base', definitionEn: 'A collection of answers people can search', glossZh: '知识库' },
    ],
    sources: ['Litware'],
  },
  {
    category: 'other',
    importance: 2,
    headlineEn: 'Developers publish a checklist for counting model costs honestly',
    summaryEn:
      'A group of developers published a checklist for reporting what running a model really costs, including idle GPUs, failed requests and the time people spend reviewing output. They argue that most published cost figures count only tokens.',
    whyEn: 'Comparing providers is easier when everyone counts the same things.',
    headlineZh: '开发者发布如实核算模型成本的清单',
    summaryZh:
      '一群开发者发布了一份清单，用于报告运行模型的真实成本，包括闲置的 GPU、失败的请求，以及人工审核输出所花的时间。他们认为，大多数公开的成本数字只计算了 token 费用。',
    whyZh: '大家按同样的口径计算，比较服务商才有意义。',
    vocabulary: [
      { term: 'token', definitionEn: 'A small piece of text that models read and bill by', glossZh: '词元' },
    ],
    sources: ['Hacker News'],
  },
  {
    category: 'business',
    importance: 2,
    headlineEn: 'Proseware and Fabrikam sign a three-year data licensing deal',
    summaryEn: 'Proseware and Fabrikam have signed a three-year agreement covering data licensing.',
    whyEn: '',
    headlineZh: 'Proseware 与 Fabrikam 签署三年数据授权协议',
    summaryZh: 'Proseware 与 Fabrikam 签署了一份为期三年的数据授权协议。',
    whyZh: '',
    vocabulary: [],
    sources: ['Example Gazette'],
    headlineOnly: true,
  },
  {
    category: 'policy',
    importance: 2,
    headlineEn: 'Woodgrove University limits automated grading to practice quizzes',
    summaryEn:
      'Woodgrove University says automated grading may be used only for practice quizzes, not for marks that count.',
    whyEn: '',
    headlineZh: 'Woodgrove 大学将自动评分限于练习测验',
    summaryZh: 'Woodgrove 大学表示，自动评分只能用于练习测验，不能用于计入成绩的评分。',
    whyZh: '',
    vocabulary: [],
    sources: ['Example Gazette'],
    headlineOnly: true,
  },
  {
    category: 'infrastructure',
    importance: 2,
    headlineEn: 'Compiler update speeds up attention kernels on laptop chips',
    summaryEn:
      'A new release of an open-source machine-learning compiler generates faster attention code for the integrated GPUs in recent laptops. The maintainers report 1.6 times faster generation for a 3-billion-parameter model on two popular chips.',
    whyEn: 'Local models on ordinary laptops get a little more usable.',
    headlineZh: '编译器更新加快笔记本芯片上的注意力计算',
    summaryZh:
      '一款开源机器学习编译器发布新版，可为近期笔记本的集成 GPU 生成更快的注意力计算代码。维护者称，在两款常见芯片上，30 亿参数模型的生成速度提升到原来的 1.6 倍。',
    whyZh: '在普通笔记本上跑本地模型，又顺畅了一些。',
    vocabulary: [
      { term: 'kernel', definitionEn: 'A small, highly optimised program that runs on a GPU', glossZh: '计算内核' },
    ],
    sources: ['Northwind Engineering Blog'],
  },
  {
    category: 'models',
    importance: 2,
    headlineEn: 'Wingtip opens the weights of a translation model covering 40 languages',
    summaryEn:
      'Wingtip published the weights of its translation model, which covers 40 languages and runs on a single server GPU. The company reports quality close to its paid service on news text, but weaker results on informal chat messages.',
    whyEn: 'Smaller companies can translate in-house without paying per word.',
    headlineZh: 'Wingtip 开放覆盖 40 种语言的翻译模型权重',
    summaryZh:
      'Wingtip 公开了旗下翻译模型的权重。该模型覆盖 40 种语言，可在一块服务器 GPU 上运行。公司称，在新闻文本上，其质量接近自家付费服务，但在非正式聊天消息上表现较弱。',
    whyZh: '小公司可以自建翻译，不必按字数付费。',
    vocabulary: [{ term: 'weights', definitionEn: 'The learned numbers that make up a model', glossZh: '权重' }],
    sources: ['量子位'],
  },
  {
    category: 'agents',
    importance: 2,
    headlineEn: 'Splitting planner and worker agents cut token use by a third in a public test',
    summaryEn:
      'An engineer at Tailspin published results from a planner agent that writes a short plan and cheaper worker agents that carry it out. Across 50 coding tasks, the split used 34 percent fewer tokens and finished as many tasks as a single large agent.',
    whyEn: 'Agent systems can get cheaper without getting less capable.',
    headlineZh: '规划与执行分离，公开测试中节省三分之一用量',
    summaryZh:
      'Tailspin 的一名工程师公布了实验结果：由一个规划智能体写出简短计划，再交给更便宜的执行智能体完成。在 50 个编程任务上，这种分工比单个大型智能体少用了 34% 的 token，完成的任务数量相同。',
    whyZh: '智能体系统可以更省钱，而能力不打折扣。',
    vocabulary: [
      { term: 'planner', definitionEn: 'The part of an agent system that decides the steps', glossZh: '规划器' },
    ],
    sources: ['Hacker News'],
  },
  {
    category: 'research',
    importance: 1,
    headlineEn: 'A new test checks whether summaries invent numbers',
    summaryEn:
      'Researchers released a test that compares every number in a machine-written summary with the source text. Across 2,000 news summaries from five systems, between 3 and 11 percent contained at least one number that did not appear in the source.',
    whyEn: 'A cheap check can catch one of the most common summary errors.',
    headlineZh: '新测试检查摘要是否编造数字',
    summaryZh:
      '研究人员发布了一项测试，把机器摘要中的每个数字与原文逐一比对。在五个系统生成的 2000 篇新闻摘要中，有 3% 到 11% 至少包含一个原文中没有的数字。',
    whyZh: '一项低成本检查，就能发现摘要中最常见的错误之一。',
    vocabulary: [
      {
        term: 'hallucination',
        definitionEn: 'Text a model presents as fact that its source does not support',
        glossZh: '幻觉',
      },
    ],
    sources: ['Contoso Research'],
  },
  {
    category: 'other',
    importance: 1,
    headlineEn: 'Local-model meetup opens registration for January',
    summaryEn: 'A community meetup about running models locally has opened registration for its January session.',
    whyEn: '',
    headlineZh: '本地模型社区聚会开放一月场报名',
    summaryZh: '一个关于在本地运行模型的社区聚会，已开放一月场次的报名。',
    whyZh: '',
    vocabulary: [],
    sources: ['Hacker News'],
    headlineOnly: true,
  },
];

/** How one sample edition differs from a plain full day. */
interface DayPlan {
  count: number;
  missing?: string[];
  /** Seeds forced to headline-only on this day (a degraded edition). */
  headlineOnly?: number;
  episodes?: ('en' | 'zh')[];
}

const SPECIAL: Record<string, DayPlan> = {
  '2026-12-18': { count: 20, episodes: ['en', 'zh'] },
  '2026-12-17': { count: 12, missing: ['qbitai'], episodes: ['en'] },
  '2026-12-16': { count: 5, headlineOnly: 3 },
  '2026-12-15': { count: 3 },
  '2026-12-14': { count: 20, episodes: ['zh'] },
  '2026-12-11': { count: 15, missing: ['verge-ai', 'techcrunch-ai'] },
};
const FIRST_DATE = '2026-10-19';
const LAST_DATE = '2026-12-18';

/** Weekdays from first to last, oldest first. */
function weekdays(first: string, last: string): string[] {
  const dates: string[] = [];
  for (let t = Date.parse(`${first}T12:00:00Z`); t <= Date.parse(`${last}T12:00:00Z`); t += 86_400_000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

/** A deterministic shuffle by date, so neighbouring days lead with different stories. */
function seedsFor(date: string, plan: DayPlan): Seed[] {
  const shift = Number(date.slice(8, 10)) % SEEDS.length;
  const rotated = [...SEEDS.slice(shift), ...SEEDS.slice(0, shift)].slice(0, plan.count);
  return rotated.map((seed, i) => {
    // Each day leads with its own story: the first of its rotation.
    const ranked = { ...seed, importance: i === 0 ? 5 : i < 3 ? 4 : Math.min(seed.importance, 3) };
    return i < (plan.headlineOnly ?? 0)
      ? { ...ranked, headlineOnly: true, whyEn: '', whyZh: '', vocabulary: [] }
      : ranked;
  });
}

const HOSTS = { en: ['Mia', 'Leo'], zh: ['小雨', '阿哲'] } as const;

/** A short invented episode over the day's first stories, with a transcript a reader can follow. */
function sampleEpisode(date: string, language: 'en' | 'zh', stories: { id: number; seed: Seed }[]): EpisodeMeta {
  const zh = language === 'zh';
  const [a, b] = HOSTS[language];
  const covered = stories.filter((s) => !s.seed.headlineOnly).slice(0, 3);
  type Line = { speaker: string; kind: TurnKind; text: string; storyId?: number };
  const parts: { title: string; storyId?: number; lines: Line[] }[] = [
    {
      title: zh ? '开场' : 'Opening',
      lines: zh
        ? [
            { speaker: a, kind: 'greeting', text: '早上好，我是小雨。' },
            { speaker: b, kind: 'greeting', text: '我是阿哲。今天先从一台笔记本说起。' },
          ]
        : [
            { speaker: a, kind: 'greeting', text: "Morning, I'm Mia." },
            { speaker: b, kind: 'greeting', text: "And I'm Leo. Today starts on a laptop, of all places." },
          ],
    },
    ...covered.map(({ id, seed }, i) => ({
      title: zh ? seed.headlineZh : seed.headlineEn,
      storyId: id,
      lines: [
        { speaker: i % 2 ? b : a, kind: 'news' as const, text: zh ? seed.summaryZh : seed.summaryEn, storyId: id },
        { speaker: i % 2 ? a : b, kind: 'observe' as const, text: zh ? seed.whyZh : seed.whyEn, storyId: id },
      ],
    })),
    {
      title: zh ? '结束语' : 'Closing',
      lines: zh
        ? [
            { speaker: a, kind: 'reflect', text: '今天就到这里，明天见。' },
            { speaker: b, kind: 'signoff', text: '再见。' },
          ]
        : [
            { speaker: a, kind: 'reflect', text: "That's the day. See you tomorrow." },
            { speaker: b, kind: 'signoff', text: 'Bye for now.' },
          ],
    },
  ];
  const seconds = (text: string) => Math.max(3, Math.round(zh ? text.length / 4.5 : text.split(' ').length / 2.6));
  let clock = 0;
  const chapters: EpisodeMeta['chapters'] = [];
  const transcript: EpisodeMeta['transcript'] = [];
  for (const part of parts) {
    chapters.push({ startSeconds: clock, title: part.title, ...(part.storyId ? { storyId: part.storyId } : {}) });
    for (const line of part.lines) {
      transcript.push({ startSeconds: clock, ...line });
      clock += seconds(line.text);
    }
  }
  return {
    schemaVersion: 1,
    date,
    language,
    title: zh ? `Cicada 通勤版 · ${date}` : `Cicada on the Commute · ${date}`,
    description: zh
      ? '两位主播聊今天的 AI 新闻（示例节目）。'
      : "Two hosts talk through the day's AI news (a sample episode).",
    hosts: [a, b],
    audioKey: `audio/${date}-${language}-sample.mp3`,
    bytes: 0,
    durationSeconds: clock,
    publishedAt: `${date}T12:00:00.000Z`,
    chapters,
    transcript,
    transcriptTiming: 'estimated',
  };
}

/** A quiet tone of the episode's length, so the player has real audio to play and seek. */
function writeAudio(out: string, key: string, seconds: number): number {
  const path = join(out, key);
  mkdirSync(dirname(path), { recursive: true });
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=196:duration=${seconds}`,
    '-af',
    'volume=0.03',
    '-ac',
    '1',
    '-b:a',
    '24k',
    path,
  ]);
  return statSync(path).size;
}

async function main() {
  const out = process.argv[2];
  if (!out) {
    console.error('Usage: node apps/worker/scripts/sample-site.ts <out-dir>');
    process.exit(1);
  }
  const root = resolve(out);
  mkdirSync(root, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), 'cicada-sample-'));
  const db = openDb(join(scratch, 'sample.db'));

  const sourceIds = new Map<string, string>();
  for (const name of new Set(SEEDS.flatMap((s) => s.sources))) {
    const id = `sample-${sourceIds.size + 1}`;
    sourceIds.set(name, id);
    db.insert(schema.sources)
      .values({
        id,
        name,
        feedUrl: `https://example.com/feeds/${id}.xml`,
        language: /\p{Script=Han}/u.test(name) ? 'zh' : 'en',
      })
      .run();
  }

  const dates = weekdays(FIRST_DATE, LAST_DATE);
  for (const date of dates) {
    // Older days vary between 8 and 20 stories; the special days are set above.
    const plan = SPECIAL[date] ?? { count: 8 + ((Number(date.slice(5, 7)) * 7 + Number(date.slice(8, 10)) * 5) % 13) };
    const seeds = seedsFor(date, plan);
    db.insert(schema.editions)
      .values({ date, status: 'published', missingSources: plan.missing ?? [], storyCount: seeds.length })
      .run();
    const stored: { id: number; seed: Seed }[] = [];
    seeds.forEach((seed, i) => {
      const story = db
        .insert(schema.stories)
        .values({ editionDate: date, headline: seed.headlineEn })
        .returning()
        .get();
      seed.sources.forEach((name, j) => {
        const article = db
          .insert(schema.articles)
          .values({
            sourceId: sourceIds.get(name) as string,
            canonicalUrl: `https://example.com/${date}/${i + 1}-${j + 1}`,
            title: seed.headlineEn,
            excerpt: seed.headlineOnly ? '' : seed.summaryEn,
            firstSeenAt: `${date}T10:00:00.000Z`,
          })
          .returning({ id: schema.articles.id })
          .get();
        db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
      });
      db.insert(schema.summaries)
        .values({
          storyId: story.id,
          promptVersion: PROMPT_VERSION,
          headlineEn: seed.headlineEn,
          summaryEn: seed.summaryEn,
          whyEn: seed.whyEn,
          headlineZh: seed.headlineZh,
          summaryZh: seed.summaryZh,
          whyZh: seed.whyZh,
          category: seed.category,
          importance: seed.importance,
          vocabulary: seed.vocabulary,
          vocabularyState: 'legacy',
          model: 'sample',
        })
        .run();
      stored.push({ id: story.id, seed });
    });
    // Ordered as the page orders them, so the episode covers the leading stories.
    stored.sort((x, y) => y.seed.importance - x.seed.importance || x.id - y.id);
    for (const language of plan.episodes ?? []) {
      const meta = sampleEpisode(date, language, stored);
      meta.bytes = writeAudio(root, meta.audioKey, meta.durationSeconds);
      db.insert(schema.episodes).values({ date, language, status: 'ready', meta }).run();
    }
  }

  const acts = publishActivities({ db, exportUploader: createDirectoryUploader(root) });
  for (const date of dates) await acts.exportEdition({ editionDate: date });
  rmSync(scratch, { recursive: true, force: true });
  console.log(`Sample site: ${dates.length} editions in ${root}\nServe it with: pnpm preview:site ${out} [port]`);
}

await main();
