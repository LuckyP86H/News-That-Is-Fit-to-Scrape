// Synthetic weekly and daily podcast material and transcripts: invented
// companies, outlets and numbers only. The GOOD transcripts are the shape the
// show bibles ask for (a kept connection, a clarifying question with a plain
// answer, varied transitions, a goodbye that fits the calendar) and pass every
// deterministic guard; the tests derive one-mutation BAD cases from them.
import type {
  ConnectionProposal,
  EpisodeMaterial,
  EpisodeScript,
  EpisodeStory,
  ProducerPlan,
  ScriptTurn,
} from '@newsroom/core';

const story = (s: Omit<EpisodeStory, 'whyEn' | 'whyZh'> & Partial<EpisodeStory>): EpisodeStory => ({
  whyEn: '',
  whyZh: '',
  ...s,
});

export const CONTOSO = story({
  storyId: 101,
  editionDate: '2026-12-14',
  headlineEn: 'Contoso cuts NovaModel inference prices by 40 percent',
  summaryEn:
    'Contoso lowered the price of its NovaModel inference API by 40 percent for all customers, citing cheaper chips in its own data centers. The cut takes effect in January.',
  whyEn: 'Teams running large batch jobs on NovaModel pay less without changing code.',
  headlineZh: 'Contoso 将 NovaModel 推理价格下调 40%',
  summaryZh:
    'Contoso 把 NovaModel 推理 API 的价格下调 40%，适用于所有客户，理由是自家数据中心的芯片更便宜。降价从 1 月起生效。',
  whyZh: '在 NovaModel 上跑大批量任务的团队不用改代码就能少花钱。',
  sources: [
    {
      name: 'Example Wire',
      url: 'https://example.com/wire/contoso-prices',
      title: 'Contoso announces price cuts for NovaModel inference',
      excerpt:
        'Contoso said on Monday it will cut prices for NovaModel inference by 40 percent starting in January. The company said the price cuts follow a move to its own chips in two data centers, which lowered its cost per request. Batch customers will also get a longer time window for jobs, up to 24 hours. Contoso did not change the model itself.',
    },
  ],
});

export const NORTHWIND = story({
  storyId: 102,
  editionDate: '2026-12-16',
  headlineEn: 'Northwind halves the price of GPU hosting for small teams',
  summaryEn:
    'Northwind cut the hourly price of its smallest GPU hosting plan in half and added a free tier of 20 hours a month for new accounts.',
  whyEn: 'Small teams can try hosting their own models before committing to a bigger plan.',
  headlineZh: 'Northwind 小团队 GPU 托管价格减半',
  summaryZh: 'Northwind 把最小一档 GPU 托管套餐的小时价格砍掉一半，并为新账户增加每月 20 小时的免费额度。',
  whyZh: '小团队可以先试着托管自己的模型，再决定要不要换更大的套餐。',
  sources: [
    {
      name: 'Tailspin Daily',
      url: 'https://example.com/tailspin-daily/northwind',
      title: 'Northwind joins the price cuts with cheaper GPU hosting',
      excerpt:
        "Northwind is cutting the hourly price of its smallest GPU hosting plan in half, the second round of price cuts in the hosting market this month after Contoso's. New accounts get 20 free hours a month. Northwind said the larger plans keep their current prices, and customers who need more than one machine still pay the old rate.",
    },
  ],
});

export const FABRIKAM = story({
  storyId: 103,
  editionDate: '2026-12-17',
  headlineEn: "Fabrikam's compiler now rechecks only the files you changed",
  summaryEn:
    'Fabrikam released version 5 of its Fabrikam Script compiler with incremental type checking, which rechecks only changed files and their dependents. On a large test project, a check after a one-line edit fell from 90 seconds to 12 seconds.',
  whyEn: 'Large codebases get faster feedback in the editor and in CI.',
  headlineZh: 'Fabrikam 编译器现在只重新检查改动过的文件',
  summaryZh:
    'Fabrikam 发布 Fabrikam Script 编译器第 5 版，加入增量类型检查，只重新检查改动的文件及依赖它们的文件。在一个大型测试项目里，改一行代码后的检查时间从 90 秒降到 12 秒。',
  whyZh: '大型代码库在编辑器和 CI 里都能更快拿到反馈。',
  sources: [
    {
      name: 'Example Wire',
      url: 'https://example.com/wire/fabrikam-script-5',
      title: 'Fabrikam Script 5 brings incremental type checking',
      excerpt:
        'Fabrikam Script 5 keeps a record of which files depend on which, so after an edit the compiler rechecks only the changed files and the files that import them. On a large test project, a check after a one-line edit fell from 90 seconds to 12 seconds. The first full check is unchanged. The feature is on by default in the editor plugin and can be turned on in CI with one flag.',
    },
  ],
});

export const TAILSPIN = story({
  storyId: 104,
  editionDate: '2026-12-15',
  headlineEn: 'Tailspin opens its flight-delay dataset to researchers',
  summaryEn:
    'Tailspin published three years of anonymized flight-delay records for researchers under a non-commercial license.',
  headlineZh: 'Tailspin 向研究人员开放航班延误数据集',
  summaryZh: 'Tailspin 以非商业许可发布了三年的匿名航班延误记录，供研究人员使用。',
  sources: [
    { name: '示例日报', url: 'https://example.com/daily/tailspin', title: 'Tailspin 开放航班延误数据', excerpt: '' },
  ],
});

export const ACME = story({
  storyId: 105,
  editionDate: '2026-12-18',
  headlineEn: 'Acme adds offline mode to its note-taking app',
  summaryEn:
    "Acme's note-taking app can now run its built-in assistant offline on recent laptops, keeping notes on the device.",
  headlineZh: 'Acme 笔记应用新增离线模式',
  summaryZh: 'Acme 的笔记应用现在可以在较新的笔记本电脑上离线运行内置助手，笔记留在设备上。',
  sources: [
    { name: 'Example Wire', url: 'https://example.com/wire/acme-offline', title: 'Acme notes go offline', excerpt: '' },
  ],
});

export const INCREMENTAL = {
  storyId: 103,
  term: 'incremental type checking',
  definitionEn:
    'Checking only the code that changed since the last check, plus the code that depends on it, instead of the whole project.',
  glossZh: '增量类型检查：只检查上次之后改动的代码以及依赖它的代码，而不是整个项目。',
};

/** The week to Saturday 2026-12-19. */
export function weeklyMaterial(): EpisodeMaterial {
  return {
    date: '2026-12-19',
    fromDate: '2026-12-13',
    stories: structuredClone([CONTOSO, NORTHWIND, FABRIKAM, TAILSPIN, ACME]),
    words: [{ ...INCREMENTAL }],
    recentEpisodes: [],
    firstEpisode: false,
  };
}

/** A one-day edition with no link between its stories. */
export function dailyMaterial(date: string): EpisodeMaterial {
  const day = (s: EpisodeStory): EpisodeStory => {
    const { editionDate: _drop, ...rest } = structuredClone(s);
    return rest;
  };
  return {
    date,
    stories: [day(FABRIKAM), day(TAILSPIN), day(ACME)],
    words: [],
    recentEpisodes: [],
    firstEpisode: false,
  };
}

/**
 * The grounded link the producer would propose for the week, citing by number
 * a sentence of each story's material (`materialSentences`): Contoso's article
 * sentence 8 ("…the price cuts follow a move to its own chips…") and Northwind's
 * sentence 5 ("…the second round of price cuts…").
 */
export const PRICE_CUTS: ConnectionProposal = {
  kind: 'shared',
  storyIds: [101, 102],
  label: 'price cuts',
  evidence: [
    { storyId: 101, sentence: 8 },
    { storyId: 102, sentence: 5 },
  ],
  idea: 'Two providers cut prices in one month; only Contoso says why.',
  close: false,
};

export function weeklyPlan(hosts: readonly [string, string]): ProducerPlan {
  const [a, b] = hosts;
  return {
    coldOpen: 'Two price cuts in one week',
    deep: [
      {
        storyId: 101,
        why: 'price per request',
        lead: a,
        tension: 'who benefits',
        listenerQuestions: [],
        explain: '',
        disagreement: '',
      },
      {
        storyId: 103,
        why: 'faster checks',
        lead: a,
        tension: 'first check unchanged',
        listenerQuestions: [],
        explain: 'incremental type checking',
        disagreement: '',
      },
      {
        storyId: 102,
        why: 'cheaper start',
        lead: b,
        tension: 'only the small plan',
        listenerQuestions: [],
        explain: '',
        disagreement: '',
      },
    ],
    brief: [
      { storyId: 104, point: 'non-commercial license' },
      { storyId: 105, point: 'offline assistant' },
    ],
    callbacks: '',
    closing: { strategy: 'takeaway', recap: 'two cuts, one compiler', idea: 'check the January bill' },
  };
}

type T = [speaker: 0 | 1, kind: ScriptTurn['kind'], text: string, storyId?: number];

function build(
  language: 'en' | 'zh',
  date: string,
  hosts: readonly [string, string],
  title: string,
  description: string,
  segments: { kind: EpisodeScript['segments'][number]['kind']; title: string; storyId?: number; turns: T[] }[],
): EpisodeScript {
  return {
    language,
    date,
    title,
    description,
    segments: segments.map((s) => ({
      kind: s.kind,
      title: s.title,
      ...(s.storyId !== undefined ? { storyId: s.storyId } : {}),
      turns: s.turns.map(([speaker, kind, text, storyId]) => ({
        speaker: hosts[speaker],
        kind,
        text,
        ...(storyId !== undefined ? { storyId } : {}),
      })),
    })),
  };
}

export const EN_HOSTS = ['Mia', 'Leo'] as const;
export const ZH_HOSTS = ['小雨', '阿哲'] as const;

/** GOOD: the English weekly show. */
export function goodWeeklyEn(): EpisodeScript {
  return build(
    'en',
    '2026-12-19',
    EN_HOSTS,
    'Two price cuts and a faster compiler',
    'Contoso and Northwind both cut prices, in different ways, and Fabrikam Script 5 rechecks only what you changed.',
    [
      {
        kind: 'open',
        title: 'The week',
        turns: [
          [0, 'greeting', "Hi, I'm Mia. Leo's here too, and we've got the week to Saturday, December 19."],
          [1, 'greeting', 'Morning. Two price cuts landed this week, plus a compiler change I keep thinking about.'],
        ],
      },
      {
        kind: 'story',
        title: 'Cheaper NovaModel inference',
        storyId: 101,
        turns: [
          [
            1,
            'news',
            'Contoso is cutting what it charges for NovaModel inference by 40 percent, starting in January, for every customer.',
          ],
          [0, 'react', "Forty percent. That's a real cut."],
          [
            1,
            'news',
            "It really is. Example Wire says it comes from moving to its own chips in two data centers, which lowered Contoso's cost per request.",
          ],
          [0, 'observe', 'So nobody has to touch their code? Same model, smaller bill.'],
          [
            1,
            'news',
            "Right, the model itself didn't change. And batch jobs get a longer window for each run, up to 24 hours.",
          ],
          [0, 'react', "That part's easy to miss."],
          [
            1,
            'observe',
            "My read is the longer window could matter as much as the price if you run big batch jobs. That's a guess, though.",
          ],
        ],
      },
      {
        kind: 'story',
        title: 'Northwind halves small GPU plans',
        storyId: 102,
        turns: [
          [
            1,
            'news',
            "Contoso wasn't the only one. On Wednesday Northwind cut the hourly price of its smallest GPU hosting plan in half.",
          ],
          [0, 'react', 'In half? For which customers?'],
          [
            1,
            'news',
            "Anyone on that smallest plan, and new accounts get 20 free hours a month. Tailspin Daily called it the second round of price cuts in hosting this month, after Contoso's.",
          ],
          [0, 'observe', "So both stories are price cuts, but they're not the same kind of cheaper."],
          [
            1,
            'news',
            'No. Contoso cut the price per request for everyone. Northwind only cut the small plan; the larger plans keep their prices.',
          ],
          [
            0,
            'observe',
            "That's where the comparison stops, then. One makes the work you already run cheaper, the other makes it cheaper to start hosting your own model.",
          ],
          [1, 'news', 'And anyone who needs more than one machine still pays the old rate.'],
          [0, 'react', "Fair. So it's an on-ramp, not a discount for everybody."],
        ],
      },
      {
        kind: 'story',
        title: "Fabrikam Script's faster checks",
        storyId: 103,
        turns: [
          [
            1,
            'news',
            'Something different for anyone who waits on a compiler. Fabrikam shipped version 5 of Fabrikam Script on Thursday, with incremental type checking on by default in the editor plugin.',
          ],
          [0, 'react', "Okay, incremental type checking. What's actually new there?"],
          [
            1,
            'explain',
            'Instead of checking the whole project after every edit, it checks only what changed, plus the code that depends on it. It keeps a record of which files import which, so it knows where to look.',
          ],
          [0, 'react', "So one small edit doesn't mean rechecking everything."],
          [1, 'news', 'Right. On a large test project, a check after a one-line edit went from 90 seconds to 12.'],
          [0, 'react', "<chuckle> Ninety down to twelve. That's the gap between waiting and barely noticing."],
          [1, 'news', 'One catch, though. The very first full check is just as slow as before.'],
          [0, 'news', "And in CI it's one flag to turn it on."],
          [1, 'observe', "That's a guess, but CI might be where a big codebase feels it most."],
        ],
      },
      {
        kind: 'brief',
        title: 'Two quick ones',
        turns: [
          [
            1,
            'news',
            'Tailspin put three years of anonymized flight-delay records out for researchers, under a non-commercial license.',
            104,
          ],
          [0, 'react', "So it's for research, not for products.", 104],
          [
            0,
            'news',
            "And Acme's note-taking app can now run its built-in assistant offline on recent laptops, with the notes staying on the device.",
            105,
          ],
          [1, 'react', "Offline and on the device. I'd want that for notes.", 105],
        ],
      },
      {
        kind: 'close',
        title: 'Wrapping up',
        turns: [
          [
            0,
            'reflect',
            "So that was the week: two price cuts that help different people, and a compiler that stops rechecking what you didn't touch.",
          ],
          [
            1,
            'reflect',
            "If you pay for NovaModel inference, watch for the lower price in January. If you're on Fabrikam Script, the CI flag looks worth a try.",
          ],
          [0, 'signoff', "That's it from us. Have a good weekend, Leo."],
          [1, 'signoff', 'You too. Back next week, everyone.'],
        ],
      },
    ],
  );
}

/** GOOD: the Mandarin weekly show. */
export function goodWeeklyZh(): EpisodeScript {
  return build(
    'zh',
    '2026-12-19',
    ZH_HOSTS,
    '两次降价和一个更快的编译器',
    'Contoso 和 Northwind 这周都降了价，方式不一样；Fabrikam Script 第 5 版只重新检查你改过的代码。',
    [
      {
        kind: 'open',
        title: '这一周',
        turns: [
          [0, 'greeting', '嗨，我是小雨。这是到 12 月 19 号、星期六为止的一周，阿哲也在。'],
          [1, 'greeting', '早啊。这周有两次降价，还有一个编译器的改动，我一直惦记着。'],
        ],
      },
      {
        kind: 'story',
        title: 'NovaModel 推理降价',
        storyId: 101,
        turns: [
          [1, 'news', 'Contoso 要把 NovaModel 推理的价格下调 40%，1 月开始，所有客户都算。'],
          [0, 'react', '40%？这可不少。'],
          [1, 'news', 'Example Wire 说，原因是它在两个数据中心换上了自家的芯片，每次请求的成本降下来了。'],
          [0, 'observe', '那用的人不用改代码吧？模型还是那个模型，账单变小了。'],
          [1, 'news', '对，模型本身没动。另外批量任务的时间窗口也放宽了，最长 24 小时。'],
          [0, 'react', '这个细节挺容易漏掉的。'],
          [1, 'observe', '我的理解是，对跑大批量任务的人来说，这个时间窗口可能跟降价一样重要。当然，这只是我的猜测。'],
        ],
      },
      {
        kind: 'story',
        title: 'Northwind 小套餐减半',
        storyId: 102,
        turns: [
          [1, 'news', '降价的还不止 Contoso。周三，Northwind 把最小一档 GPU 托管套餐的小时价格砍了一半。'],
          [0, 'react', '砍一半？哪些客户能享受？'],
          [
            1,
            'news',
            '就是用最小那档的客户，新账户每个月还送 20 小时免费额度。Tailspin Daily 说，这是这个月托管市场的第二轮降价，前一轮就是 Contoso。',
          ],
          [0, 'observe', '所以这两条说的都是降价，但便宜的方式不太一样。'],
          [1, 'news', '嗯，Contoso 是给所有人降每次请求的价格；Northwind 只降了最小那档，大一点的套餐价格不变。'],
          [
            0,
            'observe',
            '那这个对比就到这儿了。一个是让你已经在跑的东西变便宜，一个是让你更便宜地开始托管自己的模型。',
          ],
          [1, 'news', '而且需要不止一台机器的客户，还是按原价付。'],
          [0, 'react', '懂了，更像是个入门的台阶，不是人人都打折。'],
        ],
      },
      {
        kind: 'story',
        title: 'Fabrikam Script 检查提速',
        storyId: 103,
        turns: [
          [
            1,
            'news',
            '等编译器的人可以听听这个。Fabrikam 周四发布了 Fabrikam Script 第 5 版，编辑器插件里默认打开了增量类型检查。',
          ],
          [0, 'react', '增量类型检查，具体新在哪儿？'],
          [
            1,
            'explain',
            '以前每改一次都要把整个项目查一遍；现在只查改动的部分，再加上依赖它的代码。它会记下哪些文件引用了哪些文件，所以知道该去哪儿查。',
          ],
          [0, 'react', '所以改一点点，不用全部重来。'],
          [1, 'news', '没错。在一个大型测试项目里，改一行代码之后，检查时间从 90 秒降到了 12 秒。'],
          [0, 'react', '<chuckle> 从 90 秒到 12 秒，差不多就是从干等到几乎没感觉。'],
          [1, 'news', '不过有个前提：第一次完整检查还是跟以前一样慢。'],
          [0, 'news', '在 CI 里也只要加一个参数就能打开。'],
          [1, 'observe', '我猜啊，大型代码库最能感觉到的可能是 CI，这只是猜测。'],
        ],
      },
      {
        kind: 'brief',
        title: '两条短消息',
        turns: [
          [1, 'news', 'Tailspin 公开了三年的匿名航班延误记录，给研究人员用，用的是非商业许可。', 104],
          [0, 'react', '也就是说做研究可以，做产品不行。', 104],
          [0, 'news', '还有 Acme 的笔记应用，现在能在较新的笔记本电脑上离线运行内置助手，笔记留在设备上。', 105],
          [1, 'react', '离线、数据不出设备，记笔记我就想要这样的。', 105],
        ],
      },
      {
        kind: 'close',
        title: '收个尾',
        turns: [
          [0, 'reflect', '这一周就是这样：两次降价，帮到的人不一样；还有一个编译器，不再重查你没动过的代码。'],
          [
            1,
            'reflect',
            '如果你在用 NovaModel 推理，1 月可以留意一下新价格；如果你在用 Fabrikam Script，CI 里那个参数值得试试。',
          ],
          [0, 'signoff', '这周就聊到这儿，周末愉快，阿哲。'],
          [1, 'signoff', '你也是。大家下周见。'],
        ],
      },
    ],
  );
}

/** GOOD: a Friday daily with no connection, in English. */
export function goodFridayEn(): EpisodeScript {
  return build(
    'en',
    '2026-12-18',
    EN_HOSTS,
    'Faster type checks in Fabrikam Script',
    'Fabrikam Script 5 rechecks only what changed; Tailspin opens flight-delay data and Acme goes offline.',
    [
      {
        kind: 'open',
        title: 'Friday',
        turns: [
          [0, 'greeting', "Hi, I'm Mia, with Leo. It's Friday, December 18."],
          [1, 'greeting', 'Hey. One compiler story and two short ones.'],
        ],
      },
      {
        kind: 'story',
        title: 'Fabrikam Script 5',
        storyId: 103,
        turns: [
          [0, 'news', 'Fabrikam Script 5 rechecks only the files you changed, plus the files that import them.'],
          [1, 'react', 'How much faster is that?'],
          [0, 'news', 'On a large test project, a check after a one-line edit went from 90 seconds to 12.'],
        ],
      },
      {
        kind: 'brief',
        title: 'Quick ones',
        turns: [
          [1, 'news', 'Tailspin opened three years of anonymized flight-delay records to researchers.', 104],
          [0, 'news', "Acme's note-taking app can now run its assistant offline on recent laptops.", 105],
        ],
      },
      {
        kind: 'close',
        title: 'Done',
        turns: [
          [0, 'reflect', 'A faster compiler, open flight data and an offline notes assistant.'],
          [1, 'signoff', 'Have a good weekend, everyone.'],
        ],
      },
    ],
  );
}

/** GOOD: a Friday daily with no connection, in Mandarin. */
export function goodFridayZh(): EpisodeScript {
  return build(
    'zh',
    '2026-12-18',
    ZH_HOSTS,
    'Fabrikam Script 检查提速',
    'Fabrikam Script 第 5 版只重新检查改过的文件；Tailspin 开放航班延误数据，Acme 笔记可以离线了。',
    [
      {
        kind: 'open',
        title: '周五',
        turns: [
          [0, 'greeting', '嗨，我是小雨，阿哲也在。今天是 12 月 18 号，星期五。'],
          [1, 'greeting', '嘿。今天一条编译器的消息，再加两条短的。'],
        ],
      },
      {
        kind: 'story',
        title: 'Fabrikam Script 第 5 版',
        storyId: 103,
        turns: [
          [0, 'news', 'Fabrikam Script 第 5 版只重新检查你改过的文件，再加上引用它们的文件。'],
          [1, 'react', '能快多少？'],
          [0, 'news', '在一个大型测试项目里，改一行代码之后，检查从 90 秒降到 12 秒。'],
        ],
      },
      {
        kind: 'brief',
        title: '短消息',
        turns: [
          [1, 'news', 'Tailspin 向研究人员开放了三年的匿名航班延误记录。', 104],
          [0, 'news', 'Acme 的笔记应用现在能在较新的笔记本电脑上离线运行助手。', 105],
        ],
      },
      {
        kind: 'close',
        title: '收尾',
        turns: [
          [0, 'reflect', '更快的编译器、开放的航班数据，还有能离线的笔记助手。'],
          [1, 'signoff', '大家周末愉快，拜拜。'],
        ],
      },
    ],
  );
}
