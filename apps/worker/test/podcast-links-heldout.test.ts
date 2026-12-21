// The link check on material it was not built from (docs/agent-reliability.md):
// held-out companies in new name shapes, and the same cases with every company
// renamed at random. A check that reads names would change its answers under
// the renaming; this one must not, because it only looks numbers up.
import {
  checkConnections,
  type EpisodeMaterial,
  materialSentences,
  type ProducerPlan,
  showShape,
} from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import { loadPodcastConfig, loadShowBible } from '../src/podcast/config.ts';
import type { ShowContext } from '../src/podcast/prompts.ts';
import { tidyPlanWithDrops } from '../src/podcast/script.ts';
import { HELDOUT_CASES, HELDOUT_NAMES, heldoutMaterial } from './fixtures/podcast-links-heldout.ts';

const config = loadPodcastConfig();

function decide(material: EpisodeMaterial) {
  return HELDOUT_CASES.map((c) => {
    const { kept } = checkConnections([c.proposal], material, new Set(c.planned));
    return { name: c.name, kept: kept.length === 1, evidence: kept[0]?.evidence ?? [] };
  });
}

describe('held-out material', () => {
  test('every held-out case gets the structural decision an editor would make', () => {
    const decisions = decide(heldoutMaterial());
    expect(decisions.map((d) => [d.name, d.kept])).toEqual(HELDOUT_CASES.map((c) => [c.name, c.keep]));
  });

  test('kept evidence is always one whole sentence of the cited story, in whatever language it was written', () => {
    const material = heldoutMaterial();
    for (const decision of decide(material).filter((d) => d.kept)) {
      for (const e of decision.evidence) {
        const story = material.stories.find((s) => s.storyId === e.storyId);
        expect(story && materialSentences(story).find((s) => s.n === e.sentence)?.text).toBe(e.quote);
      }
    }
    const chinese = decide(material).find((d) => d.name === 'a citation from a Chinese-only article');
    expect(chinese?.evidence[0]?.quote).toBe(
      '星河机器人周三表示，由于一批电池存在过热风险，公司暂停家用机器人的预订。',
    );
  });

  test('a dropped held-out link leaves no word of its own in the plan', () => {
    const material = heldoutMaterial();
    const context: ShowContext = {
      language: 'zh',
      show: config.languages.zh,
      bible: loadShowBible('zh').text,
      material,
      shape: showShape(material.stories, { targetMinutes: 4, deepStories: 0, briefStories: 5 }),
    };
    for (const c of HELDOUT_CASES.filter((h) => !h.keep)) {
      const plan: ProducerPlan = {
        coldOpen: '先说一个开源的语音模型',
        deep: [],
        brief: c.planned.map((storyId) => ({ storyId, point: '一句话' })),
        callbacks: '',
        closing: { strategy: 'takeaway', recap: '几条消息', idea: '看看自己的 GPU 账单' },
      };
      const { plan: tidy, dropped } = tidyPlanWithDrops(plan, context, [c.proposal]);
      expect({ name: c.name, connections: tidy.connections, dropped: dropped.length }).toEqual({
        name: c.name,
        connections: [],
        dropped: 1,
      });
      const written = JSON.stringify(tidy);
      expect(written).not.toContain(c.proposal.idea);
      expect(written).not.toContain(`"${c.proposal.label}"`);
    }
  });

  test('renaming every company at random changes no decision and no cited sentence', () => {
    // A small seeded generator, so a failure names the trial that broke.
    const random = (seed: number) => () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const HAN = '云岭川澜启明衡远栖若岚舟翎沐祁曜'.split('');
    const LATIN = 'bcdfghjklmnprstvwxz';
    const VOWELS = 'aeiouyæøå';
    const nameFor = (next: () => number): string => {
      const pick = (s: string | string[]) => s[Math.floor(next() * s.length)] as string;
      const syllables = (n: number) => Array.from({ length: n }, () => pick(LATIN) + pick(VOWELS)).join('');
      const shapes = [
        () => `${syllables(2).replace(/^./, (c) => c.toUpperCase())}`,
        () => `${syllables(2).replace(/^./, (c) => c.toUpperCase())} ${pick(['Labs', 'Systems', 'AI', 'Works'])}`,
        () => `${syllables(1)}${pick(LATIN)}.${pick(['ai', 'io', 'dev'])}`,
        () => Array.from({ length: 2 + Math.floor(next() * 3) }, () => pick(HAN)).join(''),
        () => `${pick('QXZ')}${Math.floor(next() * 90 + 10)} ${pick(['Robotics', 'Cloud'])}`,
      ];
      return (shapes[Math.floor(next() * shapes.length)] as () => string)();
    };
    const baseline = decide(heldoutMaterial());
    for (let trial = 1; trial <= 200; trial++) {
      const next = random(trial);
      const renames: [string, string][] = Object.values(HELDOUT_NAMES).flatMap((n) => {
        const fresh = nameFor(next);
        return [[n.en, fresh] as [string, string], ...(n.zh ? [[n.zh, nameFor(next)] as [string, string]] : [])];
      });
      const rename = (text: string) => renames.reduce((t, [from, to]) => t.split(from).join(to), text);
      const material = JSON.parse(rename(JSON.stringify(heldoutMaterial()))) as EpisodeMaterial;
      const renamed = decide(material);
      const expected = baseline.map((d) => ({
        ...d,
        evidence: d.evidence.map((e) => ({ ...e, quote: rename(e.quote) })),
      }));
      expect({ trial, renamed }).toEqual({ trial, renamed: expected });
    }
  });
});
