// Step 10: the deep-dive agent workflow.
//
// This file is the one deliberate exception to the workflow import guard
// (see the biome.json override for this path): Temporal's AI SDK plugin
// (@temporalio/vercel-ai-sdk) is designed for workflow code to call the AI
// SDK directly — the plugin turns every model call into an activity behind
// the scenes, and the tools below call ordinary activities for their I/O.
// Determinism still holds: the model call's result is recorded in history
// by the plugin's activity, and replay re-runs the tool wrappers against
// the recorded activity results.
import { type DeepDiveInput, type DeepDiveProgress, deepDiveQuery } from '@newsroom/core';
import { TemporalProvider } from '@temporalio/vercel-ai-sdk/workflow';
import { proxyActivities, setHandler } from '@temporalio/workflow';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import type { Activities } from '../activities/index.ts';

const research = proxyActivities<
  Pick<Activities, 'getStoryForDeepDive' | 'fetchArticlePage' | 'findRelatedStories' | 'saveDeepDiveResult'>
>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '2 minutes',
  retry: { maximumAttempts: 3 },
});

// Model calls go to the llm queue, like every other model call in the
// newsroom (plan Section 4.4: one model call at a time — the local model is
// the bottleneck). The plugin's default provider would schedule invokeModel
// on this workflow's own queue, letting a deep dive compete with the morning
// edition's summaries for Ollama. The timeouts mirror the llm proxy in
// workflows/index.ts; the plugin's activity heartbeats itself.
const llmProvider = new TemporalProvider({
  languageModel: { taskQueue: 'llm', startToCloseTimeout: '5 minutes', heartbeatTimeout: '30 seconds' },
});

export interface DeepDiveResult extends DeepDiveProgress {
  stage: 'done';
  /** Where the briefing was stored (the saveDeepDiveResult activity's file). */
  path: string;
}

/**
 * An on-demand research briefing for one story (Step 10). The agent loop is
 * the AI SDK's `generateText` with two tools — fetch the article page, find
 * related stories in SQLite — both of which are activities; the model calls
 * themselves become activities through the worker's AiSdkPlugin. Progress
 * (stage, tools invoked, steps) is exposed through `deepDiveQuery` while the
 * loop runs, and the finished briefing is both the workflow result and a
 * stored file the console can show.
 */
export async function deepDiveWorkflow(input: DeepDiveInput): Promise<DeepDiveResult> {
  const progress: DeepDiveProgress = { storyId: input.storyId, stage: 'starting', toolCalls: [], steps: 0 };
  setHandler(deepDiveQuery, () => ({ ...progress, toolCalls: [...progress.toolCalls] }));

  const story = await research.getStoryForDeepDive({ storyId: input.storyId });
  progress.stage = 'researching';
  const sourceUrls = new Set(story.sources.map((s) => s.url));

  const result = await generateText({
    model: llmProvider.languageModel(input.modelId ?? 'newsroom-qwen'),
    system:
      "You are a newsroom research assistant. Before writing, use BOTH tools: fetch at least one of the story's source article pages, and find related stories. Then write a short briefing (at most 200 words) that adds context to the story, using only facts from the story, the fetched page and the related stories. Say plainly when a source adds nothing.",
    prompt: [
      `Story: ${story.headline}`,
      `Summary (EN): ${story.summaryEn}`,
      `Summary (ZH): ${story.summaryZh}`,
      `Sources: ${story.sources.map((s) => `${s.name} <${s.url}>`).join('; ') || '(none)'}`,
    ].join('\n'),
    tools: {
      fetchArticlePage: tool({
        description: 'Fetch the readable text of one article page by URL',
        inputSchema: z.object({ url: z.string().describe('The article URL to fetch') }),
        execute: async ({ url }) => {
          progress.toolCalls.push('fetchArticlePage');
          // The model chooses the URL, so keep the tool inside the story's
          // own sources: fetched page text (or a hallucinated link) must not
          // steer the agent to arbitrary URLs. A refusal is returned in-band
          // so the model can pick a real source on its next step.
          if (!sourceUrls.has(url)) {
            return {
              url,
              text: `Not fetched: ${url} is not one of this story's source URLs. Fetch one of: ${[...sourceUrls].join(', ') || '(none)'}`,
            };
          }
          return research.fetchArticlePage({ url });
        },
      }),
      findRelatedStories: tool({
        description: 'Find stories in the newsroom database related to this story',
        inputSchema: z.object({}),
        execute: async () => {
          progress.toolCalls.push('findRelatedStories');
          return research.findRelatedStories({ storyId: input.storyId });
        },
      }),
    },
    stopWhen: stepCountIs(5),
    // Live step progress for the Query: the plugin invokes this in workflow
    // code each time a step's model-call activity completes, so the count
    // derives only from recorded activity results — no clocks, replay-safe.
    // (Tool calls already update live via the tool wrappers above.)
    onStepFinish: () => {
      progress.steps += 1;
    },
  });

  progress.steps = result.steps.length;
  progress.stage = 'writing';
  progress.result = result.text;
  const saved = await research.saveDeepDiveResult({ storyId: input.storyId, text: result.text });
  progress.stage = 'done';
  return { ...progress, stage: 'done', path: saved.path };
}
