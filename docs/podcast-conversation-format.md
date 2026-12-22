# The podcast as a conversation: English and Mandarin formats

Why this exists: the owner heard the weekly show as "separate news readings rather than a
coherent conversation" (2026-12-21). This note records what we measured, what the research
supports for each language, the format each show bible now follows, and what is still unproven.
The bibles (`content/podcast/show-bible.en.md`, `show-bible.zh.md`) are the rules the writer
reads; this is the reasoning behind them.

## What the published episodes showed

Measured over every published episode (2026-11-27 to 2026-12-19, English and Mandarin), from
the stored transcripts:

- **No roles.** Both hosts read facts: in the 12-19 English episode, Mia had 10 news turns and
  Leo 12. In one Mandarin daily, 小雨 had 9 and 阿哲 3.
- **Opinions instead of answers.** 47–63% of all turns were `observe` (opinion) turns, often
  six to eight in a row. Explanations were rare: one to six a show.
- **Questions deferred or dodged** in both languages ("I'll get to that" and "I'd want that
  answered" shapes, and the Mandarin equivalents).
- **Openings on a statistic** before any welcome, and the date said the same way every time.
- **Closings that list every story**, then a goodbye.
- **Mandarin read like a script**: sentence-final particles in 0.02–0.19 of turns, and one
  episode with a 51-character median turn.
- **The audio threw away what the script did write.** Every pause, laugh and backchannel was
  deleted before synthesis. Every line kept the provider's own silence, and lines were joined
  with one of four fixed gaps.

Replaying the new structural gates over two published episodes finds these problems without
help. The 12-19 English episode gets seven findings: three opinion runs, two questions answered
with a question, a nine-name list, and a goodbye with no "next week". The 11-29 Mandarin daily
gets three: two opinion runs, and the host reading most of the facts. Dodged questions are
checked separately, question by question (below).

## What the research supports (both languages)

Strongly supported, with several independent sources:

- **Asymmetric roles beat two co-equal readers.** One host is the listener's stand-in: they
  guide, ask and check. The other explains. Examples: NPR two-ways, NotebookLM and NotebookLlama
  (host plus expert), Podcastfy, MoonCast's Chinese prompt (the host controls the rhythm by
  asking; the guest explains), and 豆包 AI播客 (the female host runs the rhythm and questions;
  the male host carries the content).
- **Spontaneous script style matters as much as the voice.** MoonCast's ablation measured
  spontaneity 3.21 for a written script against 4.03 for a spontaneous one.
- **Per-utterance synthesis loses cross-turn cues**, so it sounds like separate readings. The
  dedicated podcast models all render the dialogue as a whole. With a line-by-line provider, the
  mixer has to put back what it can: trimmed clips, gaps that follow the exchange, matched
  levels, and backchannels from the listener's voice.

Judgment, not measured: the exact gap lengths, the backchannel level, and how often a particle
or backchannel should appear.

## The format, by language

The two shows share the roles and the shape: welcome, the week's stories in an order that tells
the week, the quick round, and a deliberate close. They differ in how a turn is built.

| | English | Mandarin |
|---|---|---|
| Turn length | counted in words; at least one in four ≤10, most <25 | counted in characters; at least one in four ≤16, most ≤40 |
| Sentence shape | plain subject-first; contractions always | **topic first, then the point** ("Contoso 那个云函数啊，冷启动快了不少。"); break long 的-chains |
| Questions | short, often a guess to confirm ("So one edit is cheap?") | elliptical **那……呢？**, confirming **……吧？**, an echo of a key word ("三百毫秒？") |
| Restating | "so in other words…", varied | vary 也就是说 / 等于 / 那意思是 / a bare restatement; at most once a story |
| Backchannels | about one every three or four turns | **fewer**: about one every four or five turns (Mandarin uses fewer reactive tokens than English: Clancy et al. 1996) |
| Particles and fillers | light disfluency, rare | 啊/呢/吧 on questions, topic pauses and reactions, roughly every second or third turn; no 呃; no 省略号 or 破折号 (the voice misreads them) |
| Register traps | announcer phrases, "welcome back to…", clichés | 书面语 and 翻译腔: 此外、然而、因此、值得注意的是、对于……来说、进行了/实现了 |
| Explaining a term | Mia asks once, Leo answers in two or three short sentences | the same; one analogy at most, with where it stops ("差不多。不过……"); 小雨 may guess slightly wrong once an episode and 阿哲 corrects |

### How a story is introduced

English, rigid: Mia reads the headline, Leo reads the next fact, Mia reads the third.
English, natural: Mia leads in with why it matters to the listener, and Leo gives the first
fact in plain words. Mia's question is the listener's, and Leo answers.

> **Rigid** (invented topic)
> **Mia:** Contoso announced that its serverless functions now start in about 300 milliseconds, down from two seconds.
> **Leo:** The improvement comes from keeping a pool of pre-warmed instances.
> **Mia:** The feature is available only on paid plans.
> **Leo:** This will improve latency for many applications.
> **Mia:** Next, let's turn to Northwind.

> **Natural**
> **Mia:** If you've ever watched a function sit there on its first call, Contoso has news for you.
> **Leo:** Cold starts. They used to take about two seconds, and now it's around three hundred milliseconds.
> **Mia:** Cold start being that first call after nobody's used it for a while?
> **Leo:** Right. The function gets packed away when it's idle, so the next request waits while it's set up again.
> **Mia:** So where did the time go?
> **Leo:** They keep a few instances warm and waiting, so a request lands on one that's already running.
> **Mia:** On every plan?
> **Leo:** Paid plans only.
> **Mia:** Then on the free tier, that first call is as slow as ever.

The rigid version has each host reading a separate fact, a promise of "many applications" that
the material doesn't make, and an announcement as the transition. In the natural version the
term comes up in Leo's fact, Mia asks a short confirming question, Leo explains in two
sentences, and the consequence is drawn only from "paid plans only".

Mandarin, the same facts:

> **播报式**
> **小雨：** 今天的第一条新闻，Contoso 宣布其云函数服务的冷启动时间从约 2 秒缩短至 300 毫秒。
> **阿哲：** 是的。冷启动是指函数在长时间未被调用后，首次请求时需要重新初始化运行环境所产生的延迟。
> **小雨：** 此外，据介绍，该改进是通过预先保留一批已预热的实例来实现的。
> **阿哲：** 值得注意的是，该功能目前仅面向付费档用户开放。
> **小雨：** 好的，接下来我们来看下一条新闻。

> **对话式**
> **小雨：** Contoso 那个云函数啊，冷启动这回快了不少。
> **阿哲：** 以前第一下大概要等两秒，现在说是三百毫秒左右。
> **小雨：** 冷启动，就是隔一阵没人调用，第一下特别慢那个？
> **阿哲：** 对，就那个。函数闲久了，运行环境会被收回去，下一个请求进来得先重新搭一遍。
> **小雨：** 那三百毫秒是从哪儿省出来的？
> **阿哲：** 他们提前留着一批已经热好的实例，请求一来直接接上。
> **小雨：** 等于门口一直有人候着。
> **阿哲：** 差不多。不过这个只给付费档开。
> **小雨：** 那用免费档的，第一下该慢还是慢。

The 播报式 version has a definition read as a dictionary entry, 此外 / 据介绍 / 值得注意的是,
and 报幕. In the 对话式 version the topic comes first with 啊, the follow-up is a short
confirming guess, the explanation stays with 阿哲 in two sentences, and the one analogy is
accepted with its limit (差不多。不过……). Particles fall on questions and reactions only.

### Connecting two stories

A transition says why the next story belongs. The plan licenses each one in code
(`runningOrder`): a kept connection may be stated as a connection; two stories with the same
topic may be bridged by naming that subject; otherwise the transition names the new subject or
who it matters to and claims no link.

> **Rigid:** "Moving on. Fabrikam is raising long-context prices." / "接下来我们来看下一条新闻。"
> **Natural, same subject:** "Still on what AI costs: Fabrikam went the other way this week." / "还是钱的事，Fabrikam 这周倒是往另一个方向走了一步。"
> **Natural, new subject:** "If you ship anything on Northwind, this one's for you." / "用 Northwind 的人，下面这条跟你有关。"

### Opening and close

The welcome is the host's own: it says this is the weekly briefing and gives the listener one
useful piece of context about the week. A date appears only when it helps, and the writer sees
the last two welcomes so it can open another way. The close is deliberate. The host signals the
wrap, gives one takeaway with a short recap of the two or three stories that mattered, the
explainer answers once, and the goodbye says back next week, with no day or time.

## What is checked in code, and what isn't

- **Structural gates** (`scriptProblems`, `flowProblems`): opinion runs, questions left hanging
  at a segment's end or answered with a question, the host reading more facts than the
  explainer, an interview-shaped story, a transition frame reused, numbers per turn, list
  length, the close's shape, and a weekly goodbye that never says next week.
- **Each question gets its answer** (`podcast-answers.ts`): code lists each question put to the
  other host outside the close, a separate check must quote the words that answer each one,
  and code looks those words up near the start of the reply. A dodge named only in the checker's prose was let
  through: 6 of 8 questions in the published 12-19 English episode had no direct answer.
- **The cast as a pair** (`voice-cast.test.ts`): both voices measured on the same lines, 4 to 12 semitones
  apart, neither moving more than 1.5 times as much as the other or reading more than 1.1 times
  as fast. The limits are a judgement from one rejected pair, not a standard.
- **The model checker**: unsupported claims, and a transition that claims more
  than a shared subject.
- **Not checked, on purpose:** particle density, written-register words, and filler counts.
  These are word lists, which recurring error 17 forbids, and their thresholds are unmeasured.
  The bible guides them; listening decides.

## Why the hosts sounded like two narrations (2026-12-22)

Three causes, each measured or read from the code:

1. **The engine stopped hearing the other host.** Until 2026-12-01 Gemini's two-speaker speech
   rendered a whole exchange in one request. MiniMax reads one line per request and gets no
   style, mood or earlier line. In six rendered episodes a line's pitch, melody, pace and
   level had no measurable relation to the line before it (|r| at most 0.23 over about 50 pairs each,
   within chance). Reading the earlier line to MiniMax first, then cutting it off, changed the
   first half second of the answer and little else.
2. **The voices did not fit.** The English pair sat 14.8 semitones apart, one voice moving 1.7
   times as much as the other. Leo is now `English_DecentYoungMan` at speed 0.9: at his own speed
   he read the same words 10 to 15% faster than Mia. The Mandarin pair had the opposite problem,
   3.5 semitones apart, so 阿哲 is now `Chinese (Mandarin)_Gentle_Youth` (7.4 semitones, same pace).
3. **Replies did not answer.** See the check above.

Causes 2 and 3 are fixed and gated. Cause 1 is not.

### Staying on MiniMax (owner's decision, 2026-12-22)

No Gemini 4 model produces speech, and the owner chose not to go back to
`gemini-3.8-flash-tts`, which renders both hosts in one request. It was never compared with
MiniMax on the same script. What MiniMax offers per line was measured on seven real lines, four of them Leo's:

| Control | Effect | Used |
|---|---|---|
| `speed` | the only one that did what it says every time | yes, once per host |
| `emotion` happy, surprised | Mia barely changes; Leo jumps 3 to 7 semitones (happy) or 7 to 8 (surprised), so he would sound like someone else | no |
| `emotion` calm, fluent | close to what two readings of the same line differ by, except that fluent is faster | no |
| the previous line in the same request | the first half second of the reply moves, the rest does not | no |

So the pair is matched as a pair, and each line is still read on its own.

**Heard 2026-12-22: still disconnected.** The owner listened to both weekly episodes with matched
voices and answered questions, and the hosts still did not sound like one conversation. Matching
the pair was needed but not enough, so voices are not to be tuned further for this. The
same story was then rendered four ways, with the script rewritten, the replies overlapping, both,
and neither. The owner, not told which was which: none sounds like one conversation.

**Rhythm (owner, 2026-12-22): "the pacing is too uniform", the emotion "performed rather than
genuine", worse in Mandarin.** Measured over both episodes:

- Pauses are nearly all one size: 0.9 s or longer 1% of the time in English and never in
  Mandarin.
- 77 to 97% of each host's lines end on a falling pitch, so each sounds like a finished statement.
- The Mandarin explainer runs through about two thirds of his punctuation with no audible pause.
- The script's delivery notes never reach MiniMax.

What moves MiniMax, on sixteen lines: a comma instead of a final full stop keeps an English line
open (6 to 7 falling ends of 8 became 3) and does nothing in Mandarin; an ellipsis does little;
`speech-2.8-hd` measures the same as turbo.

A **delivery pass** was tried outside the pipeline: a model read the exchange and said where a
line stops, how fast it goes and how soon the reply comes in, from what the line does to the other
host. It could not change a word (code compared them). Asked for numbers, it put the same 0.25 s
pause in most lines, one uniform rhythm for another. Asked what each moment is, with most lines
required to stay plain, it placed them by meaning, and pauses of 0.6 s or longer went from 10 to
19% in English and from 6 to 21% in Mandarin.

**Heard 2026-12-22, both full episodes: "still sounds performed".** The pass is not in the
pipeline and should not be added.

**Where this leaves MiniMax.** Three rounds of listening failed: matched voices with answered
questions, script and timing, and delivery by meaning. Each measured better than the one before.
What they share is that MiniMax picks the tone of each line without the other host's line, and it
offers no control over that beyond a mood setting that moves one host 3 to 8 semitones. So:

- Do not tune pauses, speed, gaps, punctuation or voices again to fix this complaint.
- These numbers can reject a render; they cannot accept one. Only a listener can.
- What is left to try changes the engine or the format: one that voices both hosts in the same
  request, or a show with one narrator. Neither has been tested, and the choice is the owner's.

**Paused 2026-12-22 by the owner**, who is not yet confident this is the right direction. The
prototypes are in [`podcast-experiments/`](podcast-experiments/README.md). What is known, right or wrong, so nobody starts over:

- *Measured, holds:* the pitch and pace mismatch between the hosts, and the questions left
  unanswered. Both are fixed and gated. Neither made the show sound like a conversation.
- *Believed, not proven:* that the cause is each line being voiced alone. It fits every render, but
  no engine that voices both hosts together has been heard, so it could be wrong; the script's own
  shape may matter as much.
- *Planned, never run:* the same two full scripts through ElevenLabs' two-host dialogue endpoint
  (`/v1/text-to-dialogue`, `eleven_v4`), whole segments per request (up to 1,900 characters in English
  and 950 in Mandarin; the docs advise 2,000 at most), without the scripted backchannels, about
  $0.80 at list price. Voices were shortlisted from descriptions and preview pitch, not by ear:
  Jessica and Chris in English, Yating Lin and Xin in Mandarin.
- *Its one obstacle was the key:* it must be saved for the host `api.elevenlabs.io` alone, with the
  header `xi-api-key`. Entries saved with a path or as `Authorization` never reached the endpoint.
- *To resume:* run that test, have the owner hear both full episodes, and only then choose between
  a new engine, one narrator, or leaving it. The December 13 to 19 backfill waits for that.

## Not yet validated

- Any engine that voices both hosts in one request, and a one-narrator show (above).
- Whether standalone backchannel clips ("Mm-hmm.", "嗯。") sound like reactions or like read
  words. If they sound read, turn them off (`backchannels: false` in `lineByLineVoice`).
