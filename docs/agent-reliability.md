# Reliable model steps: structure, not word lists

How the newsroom keeps its model steps predictable on input nobody has seen yet,
and why. Written 2026-12-21, after the podcast's link check needed a new rule in
every review round.

## The failure

The podcast links two stories only where the reporting supports it. The producer
model proposed a link with a free-text quote from each story, and code decided
whether the quote was real evidence. A second piece of code read the plan's prose
to find sentences that still linked stories after a link was dropped.

Both jobs meant reading meaning out of text the model had already written: is
this quote a name or a clause, and which story does this sentence mean. Each
review round found a new input shape that the rules misread, and each fix added a
rule:

| Round | Miss | Rule added |
|---|---|---|
| PR 69 build (3e7ab3d) | "AI" accepted as evidence | `ABSTRACT_QUOTES` |
| PR 69 review (1652af3) | unchecked extra evidence reached the writer | one checked quote per story |
| PR 70 build (eeb3f5c) | a product name passed as evidence; dropped links leaked through prose | `quoteSaysSomething`; a name-based prose scrub |
| PR 70 review 1 (e4b2d37, 016abe9) | "the NovaModel" passed; "a script change" read as Fabrikam Script | function words; capitalised-only matching |
| PR 70 review 2 (not merged) | 阿里巴巴-shaped names: four Han characters passed as a clause, and a Chinese-named company slipped past the scrub | a Chinese verb list, a list of sentence starters, a list of relation words |

The news side shows the same pattern; see the audit below. `names.ts` puts it in
one line: "Add one when it is seen."

**Root cause.** The model was asked to express a structured fact (which sentence
supports this link; which story this sentence is about; "there was no material")
as free prose. Code then reverse-engineered that fact with lists, and a list
grows by one entry per miss. The lists were never wrong about what they listed.
They were incomplete by construction, because new names, languages and phrasings
keep arriving.

**Measured on held-out names.** The round-2 rules passed every test they were
written against. On five invented companies they had never seen
(`apps/worker/test/fixtures/podcast-links-heldout.ts`):
- They accepted 2 of 7 name-only quotes as evidence (`kestrel.ai`, `星河机器人`).
- They missed 14 of 40 links written with another story's company name.
- They misread the names themselves: `青禾智能` was cut to `青禾智` at "能", the
  "ø" in Nørdvik dropped the name, and "labs" and "gpus" were taken for names.

## What reliable teams do

- **Programmatic gates between steps, and simple patterns first.** Anthropic's
  [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
  recommends "programmatic checks … on any intermediate steps" and adding
  complexity "only when it demonstrably improves outcomes".
- **Poka-yoke the interface.** The same post says: "Change the arguments so that
  it is harder to make mistakes"; their example is requiring absolute paths.
  [Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
  recommends "enforcing with strict data models" and IDs such as `user_id`.
- **Cite by reference, not by quote.** Claude's
  [Citations](https://platform.claude.com/docs/en/build-with-claude/citations)
  return pointers into the source documents, and "citations are guaranteed to
  contain valid pointers". The docs also say citations cannot be combined with
  structured output, so a structured pipeline has to build the same idea itself,
  with numbered sentences.
- **A schema fixes the form, not the values.**
  [Structured Outputs](https://openai.com/index/introducing-structured-outputs-in-the-api/)
  "doesn't prevent all kinds of model mistakes". When the content is wrong, the
  post suggests "splitting tasks into simpler subtasks".
- **Deterministic graders where possible, model graders where necessary.**
  Anthropic's [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
  says to choose deterministic graders where possible and LLM graders where
  necessary, to test "both the cases where a behavior should occur and where it
  shouldn't", and to turn reported failures into test cases. Hamel Husain's
  [Your AI Product Needs Evals](https://hamel.dev/blog/posts/evals/) builds unit
  tests from observed failures and validates any model judge against human labels.
  [Who Validates the Validators?](https://arxiv.org/abs/2404.12272) warns that
  model judges "inherit all the problems of the LLMs they evaluate".
- **Layer rules-based and model-based guards.** OpenAI's
  [practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)
  treats regex filters as one layer for known threats, beside model-based guards.
  They are not the whole defence.

## The approach

1. **Make references structural.** When code must know which story, sentence or
   option the model means, the model gives an ID or an enum value that code looks
   up. It never gives text that code has to interpret.
2. **Order the steps so that a rejected output has nowhere to leak.** Write the
   parts that must not depend on an unchecked claim before that claim exists.
   Keep the claim's own words inside the claim, so they are dropped with it.
3. **Code checks structure and the model checks meaning.** Deterministic gates
   check what lookup can decide (does the ID exist, is the story planned, how
   many links). Whether a cited sentence really shows a link is meaning, and it
   goes to the script checker, with the cited sentences quoted next to the link.
4. **Word lists are pre-filters that do not grow.** The remaining regex guards
   (announcer phrases, sign-offs, show-bible copies) are cheap, high-precision
   catches for known surface forms, and the checker covers the rest. A miss
   becomes a test case and a structural fix, never a new entry. The gate is
   `packages/core/test/lexical-ratchet.test.ts`.
5. **Validate on inputs the fix was not built from.** Use held-out cases and
   metamorphic tests: rename every entity at random and check that the decisions
   don't change.

## Applied: podcast links (PR 70)

- **The producer works in two steps.** It plans first, with no links in view, and
  the plan schema (`ProducerPlan`) has no link fields. The links step then sees
  only the planned stories, with every sentence of their material numbered
  (`materialSentences`, at Unicode sentence boundaries, so no language needs a
  rule of its own).
- **A link cites a sentence number for each story** (`CitedSentence`).
  `checkConnections` looks the number up and copies the sentence text from the
  material. Name-only evidence can't be expressed, and the evidence is always a
  whole sentence of the story's own material, whatever language it is in.
- **A link's words live inside it.** Its label, its idea and its `close` request
  are dropped with it. The show closes on a link only when the link that asked
  for it is kept.
- **The prose scrub reads story IDs only.** IDs ("story 103", "第 103、104 条")
  are the form the prompts themselves use, so there is nothing to guess. A link
  written in words is the script checker's to judge: its rule now says a link
  must claim "no more than the sentences it quotes show".
- **Removed:** `ABSTRACT_QUOTES`, `quoteSaysSomething`, the function-word list,
  `GENERIC_NAMES`, `subjectTokens` and the name matcher, and the uncommitted
  round-2 lists. `PODCAST_PROMPT_VERSION` moved to p6, so every script is
  rewritten under the new contract.

## Trade-offs

- **One more model call per episode,** the links step: on the local model, about
  one extra prompt over the planned stories. It is skipped when fewer than two
  stories are planned. If the call fails, the activity fails and Temporal retries
  it. There is no silent "no links" fallback, which would hide an outage.
- **Words in prompts.** Numbered sentences add a few tokens per sentence to the
  links prompt only.
- **Spontaneous links move from code to the model checker.** Before, code tried
  to catch a plan sentence that related stories by name. It caught 26 of 40 on
  held-out names, and it could misfire on common words. Now the plan step is told
  not to relate stories, and it is written before any link exists, so nothing
  primes it. A link written in words that still reaches the script is judged by
  the checker, which already had that rule. The checker is a model: non-
  deterministic, and not yet measured on this. See below.
- **The cited sentence can be weak.** Code no longer judges evidence quality.
  The old rules judged only one surface form (a bare name). A full sentence that
  merely mentions the same product passed them as well.

## Validation

- **Held-out and metamorphic** (`apps/worker/test/podcast-links-heldout.test.ts`,
  written after the implementation):
  - All 7 held-out cases get the structural decision an editor would make.
  - Kept evidence is always a whole sentence of the cited story, including one
    from a Chinese-only article.
  - A dropped link leaves none of its words in the plan.
  - Across 200 random renamings of every company (Latin, Han, lowercase-dot,
    diacritic and digit forms), no decision or cited sentence changes.
- **Mutation:** turning off each rule fails its test. The rules are: lookup of
  the cited number, close only when kept, the ID scrub, a links-free producer
  prompt, and the separate links step.
- **Not validated here:** behaviour that depends on a real model. This covers
  whether the producer cites the right sentence, whether the plan step really
  avoids relating stories, and whether the checker flags over-claims. No model
  is reachable from the cloud sandbox. **Handoff:** on the Mac, run
  `pnpm podcast:make <date> en --week --fresh` and the same for `zh` over the
  last two published weeks. Then read the worker log line "Dropped plan links the
  material does not support" and each plan's `connections` in
  `plan-<version>.json`. Label every kept link supported or unsupported by its
  cited sentences, and count turns that link stories with no kept connection.
  Those labels are the first eval set for the checker, which should be judged on
  precision and recall against them.

## Audit: the same pattern elsewhere (handoff)

The read-only audit of the news side found these lists reading meaning out of
model prose. The ratchet freezes them now. Each needs its own structural change,
done one per PR with its own validation:

| Lists | What they infer | Structural replacement |
|---|---|---|
| `SOURCE_MATERIAL_PATTERNS`, `EMPTY_HEADLINE_PATTERNS` (summary.ts), `NO_CONTENT` (podcast-material.ts), source-talk entries in `BANNED` (podcast-guards.ts) | "the summary admits there was no material" (four overlapping lists; `SOURCE_MATERIAL_PATTERNS` grew from 7 to 19 patterns) | An explicit `insufficient` status in the summary schema, stored with the story; `storyDepth` reads it; legacy rows migrated once |
| `CLAIM_FRAMING`, `SOURCE_FRAMING`, `NO_MISMATCH`, `NOT_STATED_SOURCE`, `QUOTED_FRAGMENT` (summary.ts) | which field and words a checker finding is about, and whether it means "no difference" | Checker answer with a `field` enum, a verbatim `claim` span checked by lookup, and a `sourceQuotes` array |
| `NON_MODEL_PREFIXES`, `VERSIONED_ID_PATTERN`, `ALLOWED_TITLE_EXPANSIONS` (summary.ts) | is a token a model ID or an invented name | A writer `names[]` list, each name with a verbatim source span; any token with a digit must be grounded |
| `TRANSLITERATIONS` (names.ts) | known Chinese transliterations of Latin names | Every Latin name in the sources or the English summary must appear verbatim in the Chinese fields; a miss goes back to the writer |
| 百/千 exclusions (summary-numbers.ts) | is a bare 百/千 a number or part of a word | A hard gate only on digit figures; bare Han magnitudes go to the checker |

Closed grammars (numerals, units, URL tracking parameters, contractions) and the
show's style blocklists stay as they are.
