# Podcasts and the reading app: design (draft)

**Updated:** 2026-11-27 · **Status:** draft for owner approval · **Builds on:** `docs/news-publish-podcast-phase-plan.md` (Phase Four). Section 10 lists what this replaces there. Step 12 (editions on Cloudflare) is unchanged.

Evidence labels, as in the rest of the plan:
- *verified*: read on an official page, or measured in this repo;
- *viable*: consistent secondary sources, or an official page read only in part;
- *uncertain*: one source, or sources that conflict;
- *estimate*: our own arithmetic.

---

## 0. The short version

- **Two podcasts, not one.** An English show lives in the English tab and a Mandarin show in the 中文 tab. Each runs about 10 minutes, with two hosts (one woman, one man) who talk *with* each other. NotebookLM's Audio Overviews are the reference.
- **The voice: Gemini 3.8 Flash TTS for both shows, on Google's free tier, for a two-month trial.**
  - It's the only option found that is free, renders two-speaker dialogue natively in one pass, and supports Chinese *(verified)*.
  - Moving to the paid tier would cost about $8 per show per month at the January 2027 price *(estimate)*.
- **An audition decides, and it can say no.** Before anything is built, you listen to the same 2½-minute script on Gemini and on one challenger per language: ElevenLabs for English, MiniMax for Mandarin. A language that fails the audition gets no podcast, as you asked; the reading app ships either way.
- **Providers are swappable.** There's one `DialogueVoice` interface, and each provider is an adapter picked per language in config. Changing provider means changing config, not code, the way OpenFeature lets a team move from LaunchDarkly to Harness without touching flag-reading code.
- **A stronger model writes the script, under explicit rules.**
  - A hosted model writes the dialogue; the local model keeps writing the daily summaries.
  - Hosts may briefly explain a term, add a clearly framed observation, and close with an uplifting thought drawn from that day's news.
  - They never add facts about the news, never invent personal experiences, and never do arithmetic on the numbers.
- **The app puts a one-tap Listen card above the headlines.** On a phone, both reading and listening fit on the first screen. Around that sit a sticky mini-player, lock-screen controls, a transcript to read along with, and a private feed per language for a podcast app, which downloads episodes for offline listening on the commute.
- **What the system learns lives in small, curated files:** a show bible, a pronunciation lexicon, and a lessons playbook. Later, a weekly Temporal review workflow proposes changes for you to approve. Knowledge doesn't live in Temporal histories or in an ever-growing notes file.
- **Start with the audition (Section 9).** It costs $0, it's the go/no-go for half of this phase, and all it needs from you is a Google account for AI Studio's speech playground (plus a free API key if you'd like me to render the samples).

---

## 1. Requirements, restated

| Area | Requirement (from the owner, 2026-11-27) |
|---|---|
| Podcasts | Separate English and Mandarin podcasts, under their own tabs, with no combined bilingual episode |
| Hosts | Two distinct voices per show, one male and one female. Warm, natural, conversational and suited to a podcast; never formal or announcer-like |
| Quality bar | Natural pauses and intonation. **If that can't be achieved, don't make the podcast.** The prototype's macOS voices are "uncomfortable to listen to" |
| Content | Make the daily news easier to follow, not read it out like announcements. Hosts may briefly explain complicated topics and add a short observation. Fixed transitions and pauses are welcome. _(Superseded 2026-12-20: fixed transitions and the phrase library are gone. The owner's goals now ask for brief, natural transitions shaped by the week's content, with no item-by-item announcements; see the show bibles.)_ End each episode with a brief, uplifting thought based on that day's news |
| Budget | About $15 a month is acceptable for a couple of months, then reduce. Cheaper options with comparable quality are preferred |
| Integration | As generic as possible: switching provider changes the implementation, not the interface |
| App | The news app is a product you use: read headlines in quiet time and listen on the commute. A web app for you and a few close friends now; maybe iOS later |
| Console | The operator console stays intentionally simple |
| Learning | Keep useful findings so future podcast agents improve instead of repeating the same process. Learn from industry practice |

---

## 2. What makes synthetic speech sound human

These three points drive every choice below.

1. **Dialogue rendered in one pass beats lines stitched together.**
   - When a model renders a whole exchange, it shapes each turn's timing and intonation against the previous one: questions rise, answers settle, and reactions overlap. Stitching separately synthesized lines is where choppiness comes from *(viable: practitioner reports and Google's own "native two-speaker scene staging")*.
   - Gemini 3.8 Flash TTS (two speakers per request) and ElevenLabs' Text to Dialogue do this. Most Mandarin specialists synthesize one line at a time.
2. **The script is half of it.** Google's TTS guide asks for "a real spoken transcript", with natural disfluencies and hesitations; the listener's short reactions written in pipes inside the speaker's turn (`|mhm|`, `|no way|`) rather than as turns of their own; and direction in a per-turn style field such as "warm and enthusiastic" *(verified: Gemini speech-generation docs)*.
   - Summaries read back to back sound like a bulletin in any voice.
3. **Why the prototype sounded robotic.** Its macOS voices (Samantha and Tingting) are single-speaker system voices reading prose. They have none of the three: no dialogue context, no conversational script, no style direction.

---

## 3. Voice options (researched 2026-11-27)

### 3.1 Volume the costs are based on *(estimate)*

| | Per 10-minute episode | Per month (×30.4) |
|---|---|---|
| English | about 9,600 characters (160 words a minute) | about 290,000 characters |
| Mandarin | about 2,600 characters (260 characters a minute) | about 80,000 characters |
| Gemini (billed by audio, about 25 tokens per second; *viable*) | about 15,000 audio tokens | about 456,000 audio tokens per show |

### 3.2 The options

| Option | Two hosts in one pass | Mandarin | List price | Our cost a month | Free | Ecosystem | Evidence |
|---|---|---|---|---|---|---|---|
| **Gemini 3.8 Flash TTS** (Google) | **Yes**, 2 speakers per request | Chinese (Hans) is listed among 130+ languages | Audio out $9 per 1M tokens to Dec 31, 2026, then **$18** from Jan 1, 2027. Text in $0.50, then $1 | **≈ $4 a show now, ≈ $8 from January** | **Free tier: yes**. Limits unpublished; free-tier content is used to improve Google's products | AI Studio playground; AI SDK `google` provider; 30 voices | Free tier, two speakers and languages *verified*; prices *viable* (pricing page read in part); cost *estimate* |
| Gemini 3.8 Flash-Lite TTS | Check (two-speaker support per model not confirmed) | Yes | $6, then $12 per 1M audio tokens | ≈ $3, then ≈ $5.5 a show | Yes | Same | *viable* |
| **ElevenLabs** v4 / v4 Turbo | **Yes** (Text to Dialogue) | Listed among 90+ languages; no independent Mandarin test found | $0.08 / $0.04 per 1,000 characters | English ≈ $23 (v4) or **≈ $12 (Turbo)**; Mandarin ≈ $6 or $3 | 10,000 credits a month (about one 10-minute episode) | Largest TTS-specific community; AI SDK provider; tops the public leaderboard (v4 Turbo 1343, v4 1340) | Prices *viable*; ranking *viable* |
| Inworld Realtime TTS-2 / TTS-2 Flash | Line by line | Leads Artificial Analysis' Mandarin board (1,185) in one write-up | $25 / $15 per 1M characters | English ≈ $7 / $4.4; Mandarin ≈ $2 / $1.2 | A free plan; amount unclear | Smaller developer community; no AI SDK provider | Price *viable*; Mandarin rank *uncertain* |
| Fish Audio S2.1 Pro | Line by line | Yes; Chinese costs 3× English (billed per UTF-8 byte) | $15 per 1M UTF-8 bytes | English ≈ $4.4; Mandarin ≈ $3.6 | `s2.1-pro-free` at $0, with no latency or availability guarantee | Large open-source community; AI SDK provider | *verified* (official docs) |
| **MiniMax** Speech 2.8 HD / Turbo | Line by line (no native dialogue mode found) | Strong reputation for Mandarin tones in Chinese-language guides | $100 / $60 per 1M characters | Mandarin ≈ $7.9 / **$4.7** | Small trial credits only; amount unconfirmed | Large in China; English console; no AI SDK provider | Price *viable*; free credits *uncertain* |
| Qwen-Audio 3.1 TTS Plus (Alibaba) | Line by line | Native | $0.30 per 10,000 characters (Singapore region) | Mandarin ≈ $2.4 | 10,000 characters for 90 days | Huge open-model community; no AI SDK speech provider | *viable* (official table, about 5 months old) |
| StepAudio 3 TTS (StepFun) | Line by line | Yes | $0.36 per 10,000 characters before a Nov 23 price change | Mandarin ≈ $2.8 | — | Small outside China; OpenAI-compatible endpoint | *uncertain* (current price unknown) |
| Cartesia Sonic 3.6 | Line by line | 44 languages; second on the Mandarin board in one write-up, though no Mandarin voice was confirmed | Credits: Pro plan $5 a month for 100,000, then $65 per 1M | Mandarin $5 (fits Pro); English ≈ $17 (Pro plus overage) | Some free credits | Voice-agent developers; AI SDK provider | *uncertain* (sources disagree on the plans) |
| Google Chirp 3: HD | Line by line | Yes | 1M characters a month free, then $30 per 1M | $0 | Yes | Google | *verified* (phase plan, Appendix A) |
| Open-weight models on the Mac (VibeVoice-1.5B, MOSS-TTSD, Qwen3-TTS via mlx-audio) | VibeVoice and MOSS-TTSD: yes | Yes (both EN and ZH) | $0 | $0 | — | Active open source. VibeVoice has a research-only licence; speed on a fanless MacBook Air is **unmeasured** | *uncertain* |
| Deepgram Aura-2 | Line by line | Not found | $0.030 per 1,000 characters | English ≈ $8.8 | — | Built for voice agents | Not a fit |
| iFlytek (global platform) | — | Yes | Per API call | — | 100,000 calls for 3 months | Hard to navigate from abroad; the most human-sounding voices weren't confirmed on the global platform | Skip |
| Doubao / Seed Speech (ByteDance) | A podcast model exists in China *(uncertain)* | Yes | CNY, Volcengine | — | — | Needs a Volcengine or BytePlus Speech account; access from abroad unclear | Skip for now |
| macOS voices (prototype) | No | Yes | $0 | $0 | — | — | **Rejected**: robotic, by your own listening |

### 3.3 Your three questions, answered

1. **Cheaper paid options with comparable quality:**
   - **Gemini 3.8 Flash TTS on the paid tier** costs about $4–8 a show a month, a third to two-thirds of ElevenLabs v4 Turbo at our volume, and it renders dialogue natively.
   - Within ElevenLabs, **v4 Turbo** costs half of v4 and ranks at the top of the public leaderboard, just above v4.
   - For Mandarin specifically, **Qwen-Audio, Inworld, Fish Audio and MiniMax Turbo** each cost $2–5 a month at our volume. All of them render line by line, so they need the stitching path described in Section 5.2.
2. **The best free option:**
   - **Gemini 3.8 Flash TTS on the free tier** is the highest-quality free option and the only free one with native two-host dialogue *(verified free; quality ranking uncertain)*.
   - Then come Fish Audio's free variant (no guarantees) and Chirp 3: HD's 1M free characters a month (single-speaker, stable).
   - Open-weight models are free and private, but unmeasured on this Mac.
   - The free tier has two catches. Google uses free-tier content to improve its products, which is acceptable here because the input is public news. And Google may change or tighten the limits, which is why the paid fallback and the code budget cap exist.
3. **Community and adoption:**
   - Google (Gemini) and ElevenLabs have by far the largest developer communities around speech. Fish Audio has a large open-source following, and MiniMax is big in China with an English console.
   - Inworld, StepFun and Alibaba's speech APIs have smaller English-speaking developer communities.
   - The Vercel AI SDK, which this repo already uses, has built-in speech providers for **OpenAI, Mistral, ElevenLabs, LMNT, Hume, Google, xAI, Cartesia and Fish Audio** *(viable: AI SDK speech docs)*. Those plug into our design with no adapter code. The installed `ai@7.0.179` exports `experimental_generateSpeech` *(verified locally)*.

### 3.4 Mandarin: what to test, and the MiniMax facts

- **Test two, in one sitting:**
  - **Gemini 3.8 Flash TTS:** female *Sulafat* ("Warm") or *Vindemiatrix* ("Gentle"); male *Achird* ("Friendly") or *Sadaltager* ("Knowledgeable").
  - **MiniMax Speech 2.8 HD**, line by line: female `Chinese (Mandarin)_Warm_Girl` or `Chinese (Mandarin)_IntellectualGirl`; male `Chinese (Mandarin)_Gentleman` or `Chinese (Mandarin)_Sincere_Adult`.
  - Avoid MiniMax's `_Male_Announcer` and news-anchor voices: they're the formal register you don't want.
  - Voice names come from the official lists; the genders come from Google's Chirp 3: HD list, which reuses these names, and from a third-party MiniMax reference *(viable; confirm by ear)*.
- **If neither passes,** listen to Inworld TTS-2 as a third option: it has the best Mandarin preference score found *(uncertain)*.
- **Is MiniMax free?** Not for daily use. Sign-up comes with small trial credits, and its consumer audio app has a free plan (reportedly about 10,000 credits a month), but production use is pay-as-you-go *(uncertain on the amounts)*.
- **Signing up from abroad:** use the international platform, `platform.minimax.io`, which bills in USD and is pay-as-you-go. `platform.minimaxi.com` is the China site, billed in RMB *(viable)*.
- **iFlytek and Doubao:** skip both for now. iFlytek's global platform bills per call, and the voices that would matter here weren't confirmed there. Doubao's podcast voice model sits behind Volcengine, and its overseas route through BytePlus Speech is unclear.

### 3.5 Recommendation

| Choice | Pick | Why | Challenger in the audition |
|---|---|---|---|
| English voice | Gemini 3.8 Flash TTS: *Sulafat* (F, "Warm") + *Achird* (M, "Friendly") | Native two-host dialogue, free, huge ecosystem | ElevenLabs v4 Turbo, Text to Dialogue (≈ $12 a month; the English quality leader) |
| Mandarin voice | Gemini 3.8 Flash TTS: the same two voices, or *Vindemiatrix* + *Sadaltager* | Native dialogue; Chinese supported | MiniMax Speech 2.8 HD, line by line (≈ $5–8 a month) |
| Tier | Free tier for the two-month trial | $0. Paid becomes a config switch that you approve | — |
| Paid fallback, if you move off the free tier | Gemini Flash TTS for English plus Flash-Lite or MiniMax Turbo for Mandarin | ≈ $13 a month at 2027 prices, under a **$15 cap enforced in code** *(estimate)* | — |

You leaned toward two providers. I recommend starting with one and letting the audition earn the second.
- Most of the warmth you're after comes from rendering dialogue in one pass, which the Mandarin specialists don't do.
- If MiniMax still wins Mandarin by ear, moving the Mandarin show to it is one config line, because the voice interface is per language (Section 5.2).

---

## 4. The show

### 4.1 Episode shape: about 10 minutes, per language

| Part | Length | What happens |
|---|---|---|
| Cold open | ~20 s | Greeting, the date, and a one-line tease of the top story |
| Deep stories (top 3) | ~2 min each | One host brings the story (facts from the summary). The other asks the listener's question ("wait, why Southeast Asia?"). A short explainer if a term needs one, then a one-line observation, then a transition |
| In brief | ~1.5 min | The rest of the top 6–8 stories, one or two lines each, alternating hosts |
| Word of the day | ~30 s | One vocabulary item from the edition (in the Mandarin show, an English term explained in Mandarin) |
| Closing | ~30 s | A one-breath recap, then a thread that connects stories, an open question, or a builder's takeaway |
| Outro | ~5 s | A fixed sign-off |

The number of deep stories and the target length are config (`PODCAST_DEEP_STORIES=3`, `PODCAST_TARGET_MINUTES=10`). If 10 minutes doesn't fit your commute, it's a one-line change.

### 4.2 Hosts

- **Two hosts per show, one woman and one man, with names you choose** (Decision 14). The audition scripts use placeholders: Mia and Leo in English, 小雨 and 阿哲 in Mandarin.
- **The roles rotate by story,** so neither host is always the expert and neither is always the one asking.
- **The Mandarin show is written in Mandarin, not translated from English:** colloquial 口语, not 新闻联播-style broadcast prose. Names follow the stored Chinese summary: an established Chinese name where it uses one (英伟达), English otherwise (Quickwit, DeepSeek).
- **Disclosure:** the show description, the app and the first episode say that the hosts are AI voices reading an AI-written digest. Gemini also watermarks its audio with SynthID *(verified: Google blog)*.

### 4.3 Turn rules (written into the show bible)

- Turns are short: one to three sentences.
- Reactions go in as backchannels inside the other host's turn (`|mhm|`, `|right|`, `|对|`), sparingly: about one every two or three turns.
- Light disfluency is allowed ("so—", "I mean"), with at most one per turn.
- Pauses use the provider's markup (`<short pause>` in Gemini). Fixed transitions come from a phrase library of templates, with slots for the date, the story count and the source name. For example:
  - English: "Next up, from {source}…", "Switching gears…", "A quick one…";
  - Mandarin: "接下来看一条来自{source}的消息", "换个话题", "再快速过两条".
- _Superseded 2026-12-20: there is no transition library. Transitions are a short line of conversation, never the same twice, and announcing each item is a guard finding (`podcast-flow.ts`)._
- Banned:
  - an announcer register ("Breaking news", "据报道" as an opener);
  - lists read aloud;
  - "as an AI";
  - talking about "the source" or "the excerpt" (the meta-summary problem from Proposal 1).

### 4.4 What the script may add: the faithfulness rules, version 2

This replaces the phase plan's rule that the script invents nothing. Every turn carries a type, and each type has a rule:

| Turn type | Allowed | Checked by |
|---|---|---|
| `news` | Only facts in that story's stored summary or excerpt | The deterministic guards below, plus a model check against the sources |
| `explain` | A general definition or background for a term or concept, at most two sentences (the code guard allows three counted sentences). No claims about the specific event: no new numbers, dates, names, quotes or outcomes | Guards, plus a model check that it says nothing new about the event |
| `observe` | An opinion framed as one ("What I like here is…"), with no new facts | Guards, plus the model check |
| `react` / `transition` | Reactions, and a short connecting line (superseded 2026-12-20: no fixed library; links between stories only through a checked plan connection) | The guards |
| `reflect` (closing) | A one-breath recap, then whichever the day supports: a thread two stories really share, a sharp open question, or one thing a builder could check. No new facts, no adoption advice, no prediction stated as fact, no motivational line (revised 2026-11-29 at the owner's request; replaces the "uplifting thought") | Guards, plus the model check |

**Rules for every turn:**
- No invented personal experiences: no "I tried it yesterday".
- No arithmetic on the numbers in the sources. "350 experiments in four days" may not become "about 88 a day".
- No claims about what a source didn't say ("no answer yet").

**Deterministic guards** (cheap, in code, run before the model check):
- Every number in any turn, written as digits or as words, must match a numeric value in one of that day's stories, or be episode metadata from the edition record (the date, the story count). Code checks *numeric value existence* only — natural-language qualifiers ("over", "nearly", "about", "超过", "近") are not regex-enumerated; instead, code extracts each claimed number alongside its source clause so the model checker judges qualifier accuracy semantically.
- The Proposal 1 `sourceMaterialProblems` phrases are rejected.
- Banned phrases, turn length, and the total length of the episode are checked.

**Failure policy:**
- A failed script is repaired with the problems as feedback (up to two revisions). When all findings point to specific turns, a surgical turn-level repair edits only those turns while code keeps untouched turns byte-for-byte identical; whole-show findings or incomplete patches fall back to a full rewrite.
- If it still fails, that language has **no episode that day**: the edition and the other language's episode are unaffected, and the console shows why.
- There's no robotic fallback, as you asked.

**Found while writing this design** *(verified)*: on 2026-11-27 the local model's vocabulary card defined ClickBench as a benchmark "for generating click-worthy headlines". It's actually a database benchmark. The Step 8 self-check covers headlines and summaries, but not vocabulary.
- So a word of the day is chosen only from vocabulary items that pass a check.
- Extending the self-check to vocabulary is a small follow-up (Section 9, P1).

### 4.5 Pronunciation

- **One lexicon file per language** (`content/podcast/lexicon.json`). It maps a term to a respelling for that language, with an optional per-provider override, for example:
  - `llama.cpp` → "llama dot C P P";
  - `Hy3D` → "H Y 3D";
  - `Quickwit` read as English inside Mandarin.
- **Applied as text substitution before synthesis,** so it works with every provider.
- **Provider-native dictionaries are an optional adapter feature, used only where they exist** (ElevenLabs pronunciation dictionaries, Google custom pronunciations).
- **The audition seeds the first entries,** and every "mispronounced" report adds one (Section 8).

---

## 5. Architecture

### 5.1 The pipeline, in Temporal

The parent workflow starts one child per podcast language:

```
dailyEditionWorkflow (unchanged up to publish/export)
  └─ patched('episode'), only when the input carries podcastLanguages (e.g. ['en', 'zh']; replaces Step 14's podcast: true)
       ├─ episodeWorkflow({ editionDate, language: 'en' })   id episode-<date>-en
       └─ episodeWorkflow({ editionDate, language: 'zh' })   id episode-<date>-zh
```

Each child runs four activities in order:

| Activity | Queue | Does |
|---|---|---|
| `writeEpisodeScript` | `newsroom` | Calls a hosted LLM through the AI SDK, then a deterministic post-process: lexicon, guards |
| `checkEpisodeScript` | `newsroom` | Guards plus the model check. One rewrite with feedback, else `ScriptCheckFailed` (non-retryable) |
| `synthesizeEpisode` | new `audio` queue, one at a time | Works segment by segment (one per story block); heartbeats the last finished segment; caches each segment by hash; enforces the budget; uses ffmpeg to concatenate and normalize loudness |
| `exportEpisode` | `newsroom` | Uploads `audio/<date>-<lang>-v<n>.mp3` to R2; regenerates that language's feed; updates the day's page |

**Child options** (as in phase plan Step 14 item 4, with the workflow ID now per language):
- Parent-close policy ABANDON, so the edition completes while the audio carries on.
- ID reuse policy ALLOW_DUPLICATE_FAILED_ONLY.
- The parent treats "already started" as done.

**Queues:** the script activities run on `newsroom`, not `llm`. That queue exists to serialize the local model, and these call a hosted one; if the checker is ever pointed at the local model, its activity moves to `llm`.

**Gating:** `pnpm --filter @newsroom/worker schedule:upsert` adds a language to `podcastLanguages` only after it passes the audition, so the gate stays explicit and replay-safe.

**What this teaches about Temporal** beyond Step 14: two children running in parallel, with failures isolated from each other; a rewrite loop with a non-retryable exit; and, later, a human-in-the-loop update (Section 8).

### 5.2 One voice interface, providers as adapters

This is the same pattern as OpenFeature, the CNCF feature-flag standard: code depends on a small vendor-neutral interface, and a provider is registered at startup. No standard exists yet for *dialogue* speech, so we define the interface ourselves, and reuse the AI SDK's speech interface for single-voice providers.

```ts
// apps/worker/src/voice/port.ts — the only thing the pipeline knows about
export type Language = 'en' | 'zh';
export interface CastMember { voiceId: string; style?: string }
export interface DialogueTurn { speaker: string; text: string; style?: string }
export interface DialogueRequest {
  language: Language;
  cast: Record<string, CastMember>;     // speaker name → voice
  turns: DialogueTurn[];                // one segment (a story block), not a whole episode
  abortSignal?: AbortSignal;
}
export interface Usage { unit: 'characters' | 'utf8-bytes' | 'audio-tokens' | 'seconds'; amount: number }
export interface DialogueAudio { pcm: Uint8Array; sampleRate: number; usage: Usage; provider: string; model: string }
export interface DialogueVoice {
  readonly id: string;                  // 'gemini-dialogue', 'line-by-line:minimax', ...
  readonly limits: { maxTurns: number; maxChars: number };
  synthesize(req: DialogueRequest): Promise<DialogueAudio>;
}
```

| Adapter | How it works | Code |
|---|---|---|
| `gemini-dialogue` | Native two-speaker request: speakers mapped to voices, with a per-turn style | Direct REST call, about 100 lines. Use the AI SDK's Google provider only if it passes the multi-speaker config through *(check when building)* |
| `elevenlabs-dialogue` | Native Text to Dialogue | Built only if ElevenLabs wins the English audition |
| `line-by-line` | Wraps **any** AI SDK speech model (`experimental_generateSpeech`): ElevenLabs, Fish Audio, Cartesia, Google, Hume and the rest. Synthesizes each turn, then joins them with ffmpeg using 150–350 ms gaps that vary with the turn type | Generic, written once |
| `minimax` / `inworld` / `qwen` | Small HTTP adapters that implement the AI SDK speech-model shape, so they plug into `line-by-line` | About 60 lines each, written only for the provider that wins |
| `openai-compatible` | A local open-weight model served with an OpenAI-style speech endpoint (for example an mlx-audio server). Uses the same `line-by-line` path | Optional, for experiments |
| `fake` | Deterministic silence, for tests and CI | Kept from the phase plan |

Configuration lives in the repo, not in code:

```yaml
# Built as config/podcast.json (same shape). Non-secret; API keys stay in the secrets file
languages:
  en:
    voice: { adapter: gemini-dialogue, model: gemini-3.8-flash-lite-tts }
    cast:  { Mia: { voiceId: Sulafat }, Leo: { voiceId: Achird } }
  zh:
    voice: { adapter: gemini-dialogue, model: gemini-3.8-flash-lite-tts }   # or: { adapter: line-by-line, provider: minimax, model: speech-2.8-hd }
    cast:  { 小雨: { voiceId: Sulafat }, 阿哲: { voiceId: Achird } }
budget: { monthlyCapUsd: 5 }   # speech only; was 15 before the weekly show
prices:   # USD per unit, used by the budget guard; free tier = 0
  gemini-3.8-flash-lite-tts: { unit: audio-tokens, perMillion: 0 }
```

### 5.3 The script writer and the checker

- **Writer:** a hosted model called through the AI SDK's language-model interface, the same seam `deps.model` already gives the summarizer. The pick is the current Gemini Flash text model, on the same free AI Studio key; pin the exact model ID when building.
  - Why not the local model? Its 8 meta-summaries out of 18 on 2026-11-27 show where its limits are.
  - Cost: $0 on the free tier, and well under $1 a month paid *(estimate)*.
- **Input:** the day's stored stories, the show bible for that language, the lexicon, the transition library, and up to two recent episode topics for grounded callbacks ("we covered this on Tuesday", only when the database says so).
- **Output:** a typed JSON script `{ language, turns: [{ speaker, kind, text, storyId?, style? }] }`, stored in SQLite and keyed on (date, language, script version).
- **Checker:** the deterministic guards from Section 4.4, then a strict model check that receives each turn together with its sources and a side-by-side list of every claimed number paired with its matching source clause. The daily summary pipeline uses the same split between deterministic code rules and semantic model verification.

```mermaid
flowchart TD
    subgraph Core["Shared Pure Rules (Deterministic Code)"]
        direction LR
        ValGate["Numeric Value Checker - catches invented numbers & math"]
        Aligner["Number Context Aligner - pairs claim & source snippets"]
        Patcher["Surgical Script Patcher - locks untouched turns byte-for-byte"]
    end

    subgraph News["Daily News Summary Agent (Local Model)"]
        SW["Summary Writer - writes & auto-fixes numeric faults"]
        SC["Summary Fact-Checker - judges general facts & qualifier meaning"]
    end

    subgraph Podcast["Podcast Script Agent (Hosted Model)"]
        PW["Script Writer & Repairer - drafts show or patches flagged turns"]
        PC["Script Fact-Checker - flags turn-level or whole-show issues"]
    end

    SW -- "1. Checks numeric values" --> ValGate
    SC -- "2. Gets paired number snippets" --> Aligner
    PW -- "3. Merges targeted turn edits" --> Patcher
    PC -- "4. Gets value faults & paired snippets" --> ValGate
    PC --> Aligner
```

```mermaid
flowchart TD
    Start["Checker flags script problems"] --> CheckScope{"All issues tied to specific turns?"}

    CheckScope -- "No (Whole-show issue)" --> FullRewrite["Full Rewrite - regenerate whole script"]
    CheckScope -- "Yes (Turn-scoped issues)" --> Surgical["Surgical Turn Repair - edit flagged turns only"]

    Surgical --> Apply["Pure Code Patcher - lock untouched turns byte-for-byte"]
    Apply --> PatchOK{"Valid & complete patch applied?"}

    PatchOK -- "No (Empty, partial, or bad JSON)" --> FullRewrite
    PatchOK -- "Yes" --> Guards["Run Deterministic Guards & Save"]
    FullRewrite --> Guards
```

### 5.4 Budget, cache, resume

- **Usage:** each provider call records a row in `tts_calls` (provider, model, unit, amount, cost in USD, ok). Cost comes from the price table in config, because providers bill in different units: characters, bytes, audio tokens.
- **Cap:** before each paid call, the month's cost is summed. Above the cap, the call is refused with `TtsBudgetExceeded`.
- **Free tier:** costs are recorded as $0, and a quota error (429) retries with backoff and then fails the episode. It **never silently switches to paid**: going paid is a config change you approve.
- **Cache:** finished segments are cached by hash (text, cast, adapter, model, bible version). A retry resumes from the activity's heartbeat details, as in the phase plan.

### 5.5 Storage and feeds

- **New SQLite tables:**
  - `episode_scripts`: date, language, version, JSON, verdict;
  - `episodes`: date, language, status, duration, bytes, R2 key, adapter, model, voices, cost;
  - `tts_calls`;
  - later, `podcast_feedback`.
- **Audio files:** one MP3 per language per day, 64 kbps mono, loudness-normalized to −16 LUFS. That's about 4.8 MB per episode, or about 0.29 GB a month for both, so R2's free 10 GB lasts about 34 months *(estimate)*.
- **Feeds:** two private feeds, `/pub/<token>/feeds/podcast-en.xml` and `podcast-zh.xml`.
- **Listener tokens:** one token per listener instead of Step 15's single `PODCAST_TOKEN`, so you can revoke one friend's access without re-issuing everyone else's.
  - The tokens are a small list in a Worker secret.
  - A feed's enclosure URLs carry the token, so the Worker writes the requesting listener's token into them as it serves the feed. One stored feed serves everyone.
  - This builds Decision 2's deferred per-subscriber upgrade in its simplest form, because friends are now listeners.

---

## 6. The reading app (revises Step 13)

### 6.1 Shape

- **A web app that installs on the home screen,** for you and a few friends behind Cloudflare Access (free for up to 50 users).
- **Two top-level tabs: English | 中文.** Each tab is a complete experience with its own podcast. The tab you last used is remembered, and the first visit follows the browser's language.
- **The bilingual learning feature stays,** in a simpler form: every story has a "中文 / English" toggle that shows the other language underneath it. Vocabulary cards stay too, collapsed by default.
- **Dropped from Step 13, to keep it simple:**
  - the three-way language control;
  - side-by-side columns;
  - the Paper theme (Auto, Light and Dark remain).

### 6.2 The phone's first screen serves both modes

```
┌───────────────────────────────┐
│ AI News · Fri 27 Nov      ⚙︎ │
│ [ English ][ 中文 ]           │
│ ┌───────────────────────────┐ │
│ │ ▶  Today's podcast · 10 min│ │  ← one tap on the commute
│ │    Mia & Leo · 3 stories   │ │
│ └───────────────────────────┘ │
│ 1 Nvidia pauses chip shipme…  │  ← headlines start immediately
│ 2 20 AI agents beat ClickBe…  │
│ 3 DeepSeek shows chat bills…  │
│ 4 LingBot-Map 2.0 corrects…   │
│ 5 …                           │
└───────────────────────────────┘
```

- The Listen card is about 72 px tall, so five or six headlines are visible at 375 × 812 (a Verify item).
- The header scrolls away on phones, as Step 13 item 1 already decided (a pinned header took 110 px in the prototype). Only the mini-player stays pinned.
- If an episode is still being generated, the card says so. If a language has no episode that day, the card shows that without explaining at length.
- Tapping a headline expands the story in place: summary, then sources, then "Show 中文", then vocabulary. These are `<details>` elements, so they work without JavaScript.
- Stories that are discussed in the podcast show a small ▶ that plays from that story's chapter.

### 6.3 The player

- **While playing, a mini-player sticks to the bottom:** play/pause, ±15 s, speed (1×, 1.25×, 1.5×) and the current story.
- **Tapping it opens the full player** with chapters and the **transcript**. The transcript is the script itself, with speaker names, highlighted chapter by chapter as it plays. It's useful for reading along, especially in the other language.
- **The web player plays from the gated `/audio/` path,** as in Step 15 item 3, so a page never carries a podcast token.
- **Lock-screen and headphone controls** come from the Media Session API, with the title, artwork and chapter shown *(viable on iOS Safari; Verify)*.
- **Playback position is remembered** per episode.
- **For the commute, the reliable path is a podcast app.** Each tab has an "Add to your podcast app" link that copies that language's private feed. Apple Podcasts or Overcast download episodes automatically, play offline underground, and work in CarPlay. The web player is for home and quick listens.

### 6.4 Data for later (iOS)

- The export writes JSON next to the HTML: `editions/<date>.json` and `episodes/<date>-<lang>.json`.
- The pages are pre-rendered from it (fast, and they work without JavaScript), and a future iOS app reads the same files.
- No backend is needed until feedback arrives (Section 8).

### 6.5 Everything else from Step 13 stands

These carry over unchanged: the fluid single-column layout (no horizontal scroll from 320 px, reflow at 200% zoom, safe-area insets), system fonts with the Han fallback stack, `lang` attributes, AA contrast, 44 px touch targets, a 60 KB budget per page, no third-party requests, and the device matrix in the Verify list.

---

## 7. The console

It stays simple. Later it gains one **Podcast panel** per day:
- each language's episode status and the script check verdict (with reasons, like dropped stories);
- play and download;
- a "Regenerate" button. Because of the ID reuse policy, it works only when the episode failed.

---

## 8. Keeping what we learn

The goal is that a future script writer, or a future coding agent, starts from what already worked instead of re-deriving it from Temporal every morning. What the industry does, and what fits here:

| Practice | What it is | Here |
|---|---|---|
| **Curated "playbooks"** (ACE: Agentic Context Engineering, Stanford and SambaNova, 2025) | Lessons kept as itemized bullets, each added or updated by a reflect-then-curate step, never rewritten wholesale. The paper reports gains of +10.6% on agent tasks, and shows that repeated whole-document rewrites "collapse" accumulated knowledge (18,282 tokens shrank to 122 and accuracy fell) | `content/podcast/lessons.<lang>.md`: bullets with an evidence date and a helpful/harmful count. The script writer reads it daily |
| **A show bible and a pronunciation lexicon** (standard in production audio) | The personas, register, structure, banned phrases and transitions; and term → pronunciation | `show-bible.<lang>.md` and `lexicon.json` (Section 4). Versioned in git; changing them bumps the script version |
| **Agent Skills** (`SKILL.md`, an open standard donated to the Linux Foundation's Agentic AI Foundation; adopted by Claude Code, Codex, Gemini CLI, GitHub Copilot and others) | Packaged procedures that coding agents load when relevant | `.claude/skills/` in this repo, for example `podcast-audition`, `add-voice-provider` and `debug-episode`. These are for agents that *build* the system, not for the daily writer |
| **Golden eval sets** | A few frozen inputs with a rubric, re-run before a change | `evals/podcast/`: 5 past editions, run on demand before a bible, prompt or provider change. The rubric is warmth, accuracy and turn length |
| **Grounded episode memory** | The show remembers what it covered | The `episodes` table; callbacks only when the database confirms them |
| **Human-in-the-loop review** | People approve what agents propose | A weekly `podcastReviewWorkflow` (Temporal): it gathers the week's feedback, check failures and mispronunciations, drafts *bullet-level* edits to the lessons and the lexicon, waits for your approve or reject update, then opens a PR |

**What not to do:**
- Treat Temporal histories as a knowledge base: they record what ran, not what was learned.
- Let any agent append to a notes file without curation.
- Fine-tune a model.

**Staging:**
- The bible and the lexicon start with the audition (P0).
- Lessons and feedback start once the podcast is live (P4).
- The weekly review workflow comes after 2–4 weeks of real listening (P5), when there's something to learn from.

This area is still open, as you said; the playbook format is the part most likely to change.

---

## 9. Plan: where to start

**Start with P0, the audition.**
- It's the go/no-go for the whole podcast half of this phase.
- It costs $0, and it needs no build.
- Everything in Sections 4–5 depends on what it finds.

Meanwhile the existing gates run on their own track: tomorrow's second unattended morning, the reboot check, Step 11's `LEARNING.md`, and then Step 12.

| Phase | Do | Verify | Needs |
|---|---|---|---|
| **P0 Audition** (this week, ~1 evening) | Listen to Appendix A's two scripts on Gemini (AI Studio's speech playground, two speakers), ElevenLabs (free account) and MiniMax (trial credits). Or, once a key is in the secrets file, I render them all with one script. Score them with the rubric; record the voices, the host names and the first lexicon entries | A pass or fail per language, recorded in docs/plan-archive.md Section 7.3 | A free Google AI Studio key (yours). Optional: ElevenLabs and MiniMax accounts |
| **P1 Small fixes** | Extend the self-check to vocabulary. Review and merge the article-text fetch (it gives title-only stories real text, which the podcast needs too) | Tests; the next morning's `edition:report` | — |
| **P2 = Step 12** | Unchanged, plus the JSON export (Section 6.4) | Step 12's own Verify list | Step 11 done; your Cloudflare dashboard setup |
| **P3 = Step 13, revised** | The reading app in Section 6 | Step 13's device matrix, plus the first-screen check | P2 |
| **P4 = Steps 14–15, revised** | The podcast pipeline for the languages that passed, the voice interface, two feeds, the player and transcript, and owner feedback in the console | A kill-and-resume test; a full scheduled morning under the LaunchAgent; budget-guard refusal; both feeds playing in a real podcast app | P0 pass, P2, Decision 6's gate (two mornings) |
| **P5 Learning loop** | Feedback buttons for friends (a Worker plus D1, which is free), the lessons playbook, `podcastReviewWorkflow`, and the first eval set | One reviewed and approved lessons PR | 2–4 weeks of listening |

---

**P1 update (2026-11-29):** the vocabulary check and the article-text fetch are built. The overhaul also moved summary writing and checking to Gemini Flash-Lite with the local model as fallback, superseding "the local model keeps writing the daily summaries" (Section 0 and Decision 9). Results: `docs/plan-archive.md` Section 0.7.

---

**P3 update (2026-11-29):** the reading app in Section 6 is built. On a phone, four headlines (not five or six) fit below the Listen card, and the page is about 80 KB rather than 60 KB because both languages share one page. Results: `docs/plan-archive.md` Section 0.7.

---

**P4 update (2026-11-29):** the podcast pipeline in Sections 4–5 is built with the Gemini dialogue voice for both languages. No language is scheduled until the owner passes the listening audition. Results: `docs/plan-archive.md` Section 0.7.

---

## 10. Decisions for the owner, and what this replaces

| # | Decision | Recommendation |
|---|---|---|
| 7 | Two separate podcasts (English, Mandarin), two hosts each, about 10 minutes | Adopt |
| 8 | Voice stack: Gemini 3.8 Flash TTS for both on the free tier for two months; the audition can swap in ElevenLabs (English) or MiniMax (Mandarin); paid only with your approval, under a $15/month cap in code | Adopt |
| 9 | Script writer: a hosted Gemini Flash text model through the AI SDK; the local model keeps the summaries | Adopt |
| 10 | Faithfulness rules version 2 (Section 4.4), replacing "the script invents nothing" | Adopt |
| 11 | App shape (Section 6): language tabs, Listen card above the headlines, mini-player and transcript, a private feed per language, per-listener tokens; drop Paper, side-by-side and the three-way control | Adopt |
| 12 | Episode length and depth: 10 minutes, 3 deep stories | Adopt; tune after a week |
| 13 | Learning loop, staged (Section 8) | Adopt |
| 14 | Host names, two per show | Yours to choose, at the audition |

On approval, this design changes these parts of `docs/news-publish-podcast-phase-plan.md`:
- **Replaced:** Decision 4 (episode shape), Decision 5 (the text-to-speech ladder), Step 14 items 1–3 (a local voice first, the assembled script, the audition) and Step 14 item 8 (two hosts deferred).
- **Changed in part:**
  - Step 13: item 1's side-by-side columns and item 3's language modes give way to the tabs, item 4 loses the Paper theme, and item 5's second language and vocabulary move behind toggles. Item 6's front page gains the Listen card.
  - Step 14: item 4 starts one child per language (`episode-<date>-<lang>`, input `podcastLanguages` instead of `podcast: true`) and splits `buildEpisodeScript` into `writeEpisodeScript` and `checkEpisodeScript`. Item 6's character cap becomes the USD cap (Section 5.4), and item 7's keys gain the language.
  - Step 15: item 1's single feed becomes one per language, item 2's single token becomes per-listener tokens (Section 5.5), and item 3's player gains the mini-player and transcript (Section 6.3).
- **Unchanged:** Decisions 1, 3 and 6; Decision 2, apart from the per-listener tokens; all of Step 12; and the rest of Steps 13–15, including Step 14's timeouts, retries, cache, ffmpeg setup, loudness target and chapters.

The checklist in that document's Appendix C still applies when this is folded into `plan.md`.

## 11. Costs (Section 6 format)

| Item | Expected | Cap | Approval |
|---|---|---|---|
| Gemini TTS + script model, free tier | $0 | Free-tier limits; never switches to paid by itself | Free AI Studio key (not a Section 6 item: no card) |
| Gemini paid tier, if chosen later | ≈ $8 a show a month at 2027 prices (≈ $4 now) *(estimate)* | $15 a month in code | Section 6 item, per your approval |
| ElevenLabs (only if it wins English) | ≈ $12 a month (v4 Turbo) | Same cap | Section 6 item |
| MiniMax (only if it wins Mandarin) | ≈ $5–8 a month | Same cap | Section 6 item |
| Cloudflare (R2, Access, Workers, D1 for feedback) | $0 within free plans | Phase plan Decision 1's $1 alert | Already covered |

## 12. Risks

- **Free tiers are someone else's decision.**
  - Gemini's free limits are unpublished, and Google states that limits "are not guaranteed".
  - The defence is structural: the voice interface, the per-language config, the paid fallback behind a cap, and an episode that fails loudly instead of degrading.
- **Gemini's Mandarin is untested by any independent listening test.** The audition exists for exactly this.
- **Explanations are where faithfulness slips.** The ClickBench vocabulary error shows it can. The mitigations: turn types, deterministic number guards, the model check, one rewrite and then no episode, and you listening during the trial.
- **Two-host chatter can drift into filler.** The mitigations: turn rules, the length cap, deep stories limited to 3, and the eval set.
- **The Mac is still the newsroom.** If it sleeps through 06:30, the episodes arrive after the catch-up run, as the edition does.
- **Friends' access.** Pages stay login-private. Feeds are unguessable token URLs, with per-listener tokens so access can be revoked.

---

## Appendix A: audition scripts (from the 2026-11-27 edition)

Both scripts use only facts from that day's stored summaries, plus marked `explain`, `observe` and `reflect` turns that follow Section 4.4. Each runs about 2½ minutes.
- **Gemini:** set two speakers with these names and voices, and use the style line.
- **ElevenLabs and MiniMax:** paste turn by turn, or use ElevenLabs' dialogue mode.
- **Other providers:** the `|…|` backchannels, `<laugh>` and `<short pause>` are Gemini markup; delete them elsewhere.
- **If AI Studio doesn't pick up the Chinese speaker names,** rename the speakers Xiaoyu and Azhe, in the speaker settings and in the script.

**Style for both hosts:** a warm, relaxed morning conversation between two friends who follow tech news. Natural pace, light smiles, never an announcer.

### A.1 English: Mia (*Sulafat*) and Leo (*Achird*)

```
Mia: Good morning, it's Friday, November twenty-seventh. I'm Mia.
Leo: And I'm Leo. Four stories today, and in one of them, twenty AI agents team up for four days of experiments.
Mia: <laugh> We'll get there. First, chips. TechCrunch reports that Nvidia has told its manufacturing partners to stop shipping server chips to four countries: Malaysia, Singapore, Thailand and Indonesia.
Leo: Wait, Southeast Asia? Not the countries I'd have guessed.
Mia: The timing is the clue. |mhm| It lines up with the United States tightening its efforts to keep AI chips from flowing into China.
Leo: And server chips are the big data-center parts, right? Not the ones in your laptop.
Mia: Right, the report is specifically about server chips.
Leo: Export rules used to feel like something on a policy page. This one changes actual shipping plans.
Mia: <short pause> Next up, from QbitAI. Leo, your agents.
Leo: Twenty AI agents teamed up and ran three hundred and fifty experiments in four days, and their results beat the best public scores on ClickBench.
Mia: Quick explainer: ClickBench is a public benchmark that times how fast databases answer the same set of analytical queries.
Leo: And the system in question is Quickwit, an open-source search engine. Total query time dropped thirty-one percent, and the biggest reduction reached eighty-seven percent.
Mia: What I like is the shape of it. Lots of small tries, kept honest by a public scoreboard.
Leo: <short pause> A couple of quick ones. DeepSeek's web and mobile apps suddenly started showing chat billing statements, and people online are asking whether that means charges are coming.
Mia: Fair question. We'll keep an eye on it. And Ant Group's LingBot released LingBot-Map 2.0, a streaming 3D reconstruction model that lets an AI system correct its own "spatial memory," so its maps come out more precise.
Leo: An AI that fixes its own mental map. I'm into it.
Mia: Word of the day: export controls.
Leo: Government rules that restrict which goods and technologies can be exported, and to whom. In Chinese, 出口管制.
Mia: One thought before we go?
Leo: Twenty agents, three hundred and fifty tries, one better result. Progress often looks like that: many small attempts that add up.
Mia: Small attempts that add up. Good note for a Friday. See you tomorrow.
```

### A.2 Mandarin: 小雨 (*Sulafat*, or MiniMax `Warm_Girl`) and 阿哲 (*Achird*, or MiniMax `Gentleman`)

```
小雨: 早上好，今天是 11 月 27 号，星期五。我是小雨。
阿哲: 我是阿哲。今天聊四条，其中一条是 20 个 AI Agent 组队，4 天狂跑实验。
小雨: <laugh> 这个待会儿说。先聊芯片。TechCrunch 报道，英伟达已经让制造合作伙伴暂停向四个国家发货服务器芯片：马来西亚、新加坡、泰国和印度尼西亚。
阿哲: 诶，怎么是东南亚这几个国家？
小雨: 时间点很关键。|嗯| 这正好赶上美国收紧限制，不让 AI 芯片流入中国。
阿哲: 顺便说一句，服务器芯片就是数据中心里用的那种，不是你笔记本里的。
小雨: 对，报道说的就是服务器芯片。
阿哲: 以前总觉得出口管制离我们挺远，现在直接影响到发货了。
小雨: <short pause> 接下来看一条来自量子位的消息。
阿哲: 20 个 AI Agent 组队，4 天跑了 350 次实验，结果超过了 ClickBench 上最好的公开成绩。
小雨: 简单解释一下，ClickBench 是一个公开的基准测试，比的是数据库回答同一批分析查询有多快。
阿哲: 对象是开源搜索引擎 Quickwit，查询总耗时降了 31%，最高降幅到了 87%。
小雨: 我喜欢这个思路：大量小尝试，再拿公开成绩来检验。
阿哲: <short pause> 再快速过两条。DeepSeek 的网页版和 App 突然出现了聊天账单，网友在问是不是要开始收费了。
小雨: 这个问题问得好，我们会继续关注。还有，蚂蚁灵波发布了流式三维重建模型 LingBot-Map 2.0，能让 AI 自己修正“空间记忆”，地图画得更准。
阿哲: AI 自己给地图纠错，这个我喜欢。
小雨: 今日词汇：export controls，出口管制。
阿哲: 就是政府限制哪些商品和技术能出口、能卖给谁的规定。
小雨: 走之前说一句？
阿哲: 20 个 Agent、350 次尝试，换来一个更好的结果。进步很多时候就是这样，一点一点攒出来的。
小雨: 一点一点攒出来的。周五快乐，我们明天见。
```

### A.3 Rubric (score 1–5, per candidate and per language)

| | What to listen for |
|---|---|
| Warmth | Does it sound like two people who like each other, not two announcers? |
| Naturalness | Pauses, intonation, turn-taking, the backchannels |
| Pronunciation | English: names and numbers. Mandarin: tones, and English names inside Chinese sentences (TechCrunch, Quickwit, ClickBench, LingBot-Map, DeepSeek) |
| Fatigue | Would ten minutes of this be pleasant? |
| **Commute test** | Would you choose to play this on your commute? Yes or no |

**Pass:** "yes" on the commute test and no score below 3. The best passing candidate per language wins, and a language with no passing candidate gets no podcast.

---

## Appendix B: sources (checked 2026-11-27)

**Google (official):**
- [Gemini API speech generation](https://ai.google.dev/gemini-api/docs/speech-generation): two speakers, 130+ languages including Chinese (Hans), the 30 voices, style, `<short pause>` and `|mhm|` markup.
- [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing): free tier, prices and the Jan 1, 2027 change. Read in part, so the prices are *viable*.
- [Gemini 3.8 text-to-speech announcement](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-3-8-text-to-speech/): podcasts, two-speaker staging, SynthID.

**Leaderboards and comparisons:**
- Artificial Analysis: [TTS leaderboard](https://artificialanalysis.ai/text-to-speech/leaderboard) and [Controlled Voice, including Mandarin](https://artificialanalysis.ai/text-to-speech/leaderboard/controlled-voice). Mandarin figures come from a secondary summary.
- [A 2026 Chinese-language TTS guide](https://peihuachen.github.io/ai-tools-hub/posts/tts-commercial-open-source-comparison-guide-2026.html), [Telnyx: MiniMax vs ElevenLabs](https://telnyx.com/resources/minimax-speech-2-6-vs-elevenlabs-tts-benchmarks), [Fish Audio blind test](https://fish.audio/blog/blind-tts-provider-comparison-2026/) (a vendor's own test).

**Providers:**
- ElevenLabs: [plans](https://elevenlabs.io/pricing), [API pricing](https://elevenlabs.io/pricing/api), [Eleven v4 pricing summary](https://www.eesel.ai/blog/eleven-v4-pricing).
- Inworld: [TTS](https://inworld.ai/tts), [pricing summary](https://texttolab.com/blog/inworld-pricing).
- Fish Audio: [pricing and rate limits](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits).
- MiniMax: [system voice IDs](https://platform.minimax.io/docs/faq/system-voice-id), [pricing](https://platform.minimax.io/docs/guides/pricing), [pricing summary](https://www.usagepricing.com/blueprint/minimax).
- Alibaba: [Model Studio pricing](https://www.alibabacloud.com/help/en/model-studio/model-pricing).
- StepFun: [StepAudio 3 TTS](https://platform.stepfun.ai/docs/en/guides/models/stepaudio-3-tts).
- [Cartesia pricing](https://cartesia.ai/pricing), [Deepgram pricing](https://deepgram.com/pricing), [iFlytek global pricing](https://global.xfyun.cn/doc/platform/pricing.html), [Volcengine / BytePlus speech access](https://docs.openclaw.ai/providers/volcengine), [Azure Speech pricing](https://azure.microsoft.com/en-us/pricing/details/speech/).

**Open-weight models:** [MOSS-TTSD](https://github.com/OpenMOSS/MOSS-TTSD), [open-source TTS overview, VibeVoice licence](https://www.tryspeakeasy.io/blog/open-source-text-to-speech-2026), [mlx-audio-swift](https://github.com/Blaizzy/mlx-audio-swift).

**Script practice:** [two hosts with Gemini](https://thegrowthproject.com/blog/ai-podcast-with-gemini/), [tts-podcast](https://github.com/obeone/tts-podcast).

**Learning loop:** [ACE: Agentic Context Engineering](https://arxiv.org/abs/2510.04618), [Agent Skills donated to the Agentic AI Foundation](https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation), [OpenFeature](https://openfeature.dev).

**This repo:** AI SDK speech providers ([docs](https://app.unpkg.com/ai@7.0.87/files/docs/03-ai-sdk-core/37-speech.mdx)); `ai@7.0.179` installed, exporting `experimental_generateSpeech` *(verified locally)*.
