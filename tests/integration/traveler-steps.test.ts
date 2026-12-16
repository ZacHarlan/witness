import { beforeAll, describe, expect, it } from 'vitest';
import { ChapterSchema, type Chapter } from '@/domain/chapter';
import { DialogueSchema } from '@/domain/dialogue';
import type { Effect } from '@/domain/effects';
import type { GameState } from '@/domain/state/game-state';
import { TRAVELER_DECISION_BEFORE } from '../fixtures/traveler-decision-before';
import { createHarness, flush, loadJericho, Player, type Harness } from '../support/harness';

/**
 * ZT-4: the care for the injured traveler is played (wash, bind, soothe,
 * cover, lift), not read, and its consequences are exactly what they were
 * when it was read. Every option at the decision, with every packing that
 * matters to it and every choice inside it, is played on the conversation
 * as it was before (tests/fixtures/traveler-decision-before.ts) and as it is
 * now; the effects applied, in order, and the state after must be the same.
 * Only the conversation's own log of lines (and the replay snapshots taken
 * of the moments a choice is put, which hold that log) may differ.
 */

/** The steps the player now performs; everything else is a choice the old conversation also had. */
const STEPS = [
  'wash',
  'bind-linen',
  'bind-satchel',
  'bind-tunic',
  'soothe-oil',
  'soothe-none',
  'cover-shade',
  'lift-walk',
  'wait-caravan',
  'lift-donkey',
];

interface Picks {
  option: string;
  bandage: 'cut' | 'tunic';
  cloak: 'give' | 'keep';
  malik: 'robbed' | 'remind';
}

interface Run {
  effects: Effect[];
  state: GameState;
  /** Every choice made, in order. */
  chose: string[];
  /** Choices shown unavailable along the way, with their reasons. */
  unavailable: string[];
  /** Every choice shown (available or not) at each line that offered any, in order. */
  shown: Array<{ node: string; choices: string[] }>;
}

async function reachDecision(): Promise<GameState> {
  const h = await createHarness();
  const p = new Player(h);
  await p.choose('c-yes');
  await p.choose('c-go');
  await p.finish();
  await p.exit('house-door');
  await p.interact('shimon');
  for (const c of ['advice', 'water', 'weight', 'bye']) await p.choose(c);
  await p.finish();
  await p.interact('hadassah');
  for (const c of ['rivka', 'thanks', 'bye']) await p.choose(c);
  await p.finish();
  await p.exit('to-house');
  await p.interact('satchel');
  h.puzzles.submitPacking('p-satchel', { remedy: 1, 'linen-bundle': 1, 'water-skin': 1 });
  h.controller.closePuzzle();
  await flush();
  await p.exit('house-door');
  await p.exit('east-gate');
  await p.step(12, 13);
  await p.finish();
  for (const id of ['cairn', 'wadi-edge', 'crossroads']) await p.interact(id);
  h.puzzles.submitDeduction('p-route', 'ridge', ['clue-cairn', 'clue-mud-line']);
  h.controller.closePuzzle();
  await flush();
  await p.step(38, 9);
  await p.finish();
  for (const id of ['broken-jar', 'many-prints', 'drag-marks']) await p.interact(id);
  await p.step(40, 14);
  await p.choose('now');
  await p.finish();
  const puzzle = h.puzzles.find('p-what-happened');
  if (puzzle?.type !== 'sequence') throw new Error('expected the sequence puzzle');
  h.puzzles.submitSequence('p-what-happened', puzzle.correctOrder);
  h.puzzles.submitConclusion('p-what-happened', 'left');
  h.controller.closePuzzle();
  await flush();
  await p.interact('menashe-road');
  await p.advance();
  expect(p.dialogueView?.nodeId).toBe('decide');
  // Put the conversation away: each run resumes it at the decision.
  return h.state();
}

async function play(chapter: Chapter, state: GameState, picks: Picks): Promise<Run> {
  const h: Harness = await createHarness({ chapter, restore: structuredClone(state) });
  const effects: Effect[] = [];
  const dispatch = h.session.dispatch.bind(h.session);
  h.session.dispatch = (list) => {
    effects.push(...list);
    return dispatch(list);
  };
  const chose: string[] = [];
  const unavailable: string[] = [];
  const shown: Run['shown'] = [];
  expect(h.dialogue.resumeAt('d-menashe-road', 'decide')).toBe(true);
  await flush();
  const decide = h.ui.getState().dialogue;
  if (!decide?.choices.find((c) => c.id === picks.option)?.available) return null as never;
  for (let i = 0; i < 60; i++) {
    const view = h.ui.getState().dialogue;
    if (!view || view.dialogueId !== 'd-menashe-road') break;
    if (view.choices.length === 0) {
      h.dialogue.advance();
      await flush();
      continue;
    }
    shown.push({ node: view.nodeId, choices: view.choices.map((c) => c.id) });
    for (const c of view.choices)
      if (!c.available) unavailable.push(`${view.nodeId}/${c.id}: ${c.unavailableText ?? ''}`);
    const ids = view.choices.filter((c) => c.available).map((c) => c.id);
    const pick =
      ids.find((id) => id === picks.option) ??
      ids.find((id) => STEPS.includes(id)) ??
      ids.find((id) => id === picks.bandage || id === picks.cloak || id === picks.malik);
    if (!pick) throw new Error(`No pick in ${view.nodeId}: ${ids.join(', ')}`);
    chose.push(pick);
    h.dialogue.choose(pick);
    await flush();
  }
  return { effects, state: h.state(), chose, unavailable, shown };
}

/** The state without what only the conversation's lines change. */
function consequences(state: GameState): Partial<GameState> {
  const { dialogueLog: _log, decisions: _snapshots, ...rest } = state;
  return rest;
}

const ITEMS = ['linen', 'linen-bundle', 'oil', 'cloak', 'bread'] as const;

function packings(): Record<string, number>[] {
  const out: Record<string, number>[] = [];
  for (let water = 0; water <= 2; water++)
    for (let bits = 0; bits < 1 << ITEMS.length; bits++) {
      const inv: Record<string, number> = { remedy: 1 };
      if (water > 0) inv['water-skin'] = water;
      ITEMS.forEach((item, k) => {
        if (bits & (1 << k)) inv[item] = 1;
      });
      out.push(inv);
    }
  return out;
}

describe('the traveler decision, played (ZT-4)', () => {
  let base: GameState;
  let before: Chapter;
  let after: Chapter;

  beforeAll(async () => {
    base = await reachDecision();
    after = loadJericho();
    const old = DialogueSchema.parse(TRAVELER_DECISION_BEFORE);
    before = ChapterSchema.parse({
      ...after,
      dialogues: after.dialogues.map((d) => (d.id === old.id ? old : d)),
    });
  }, 60_000);

  it('every option, packing and choice inside it has the same effects, in the same order, and the same outcome', async () => {
    let compared = 0;
    const options = ['tend-walk', 'tend-caravan', 'send-help', 'hurry-on'];
    for (const inventory of packings())
      for (const malikWatching of [false, true])
        for (const trust of [0, 1, 2]) {
          const state: GameState = {
            ...base,
            inventory,
            flags: { ...base.flags, 'malik-watching': malikWatching },
            trust: { ...base.trust, menashe: trust },
          };
          for (const option of options) {
            const tending = option.startsWith('tend');
            const variants: Picks[] = tending
              ? (['cut', 'tunic'] as const).flatMap((bandage) =>
                  (['give', 'keep'] as const).flatMap((cloak) =>
                    (option === 'tend-caravan'
                      ? (['robbed', 'remind'] as const)
                      : (['robbed'] as const)
                    ).map((malik) => ({ option, bandage, cloak, malik })),
                  ),
                )
              : [{ option, bandage: 'cut', cloak: 'give', malik: 'robbed' }];
            for (const picks of variants) {
              const old = await play(before, state, picks);
              const now = await play(after, state, picks);
              const label = `${JSON.stringify(inventory)} malik-watching=${malikWatching} trust=${trust} ${JSON.stringify(picks)}`;
              if (!old) {
                expect(now, `${label}: offered only now`).toBeNull();
                continue;
              }
              expect(now, `${label}: offered only before`).not.toBeNull();
              expect(now.effects, label).toEqual(old.effects);
              expect(consequences(now.state), label).toEqual(consequences(old.state));
              // Every choice made before is made now, in the same order; the rest are the steps.
              expect(
                now.chose.filter((c) => !STEPS.includes(c)),
                label,
              ).toEqual(old.chose);
              compared++;
            }
          }
        }
    // 3 water × 32 packings × 2 × 3, every option offered; tending branches out.
    expect(compared).toBeGreaterThan(2000);
  }, 600_000);

  it('shows each step’s options by what was packed and which help was chosen, and hides the rest', async () => {
    // What the player should be offered, worked out from the packing alone
    // (not from the content): an option hidden here must not be shown at all.
    const SOOTHE_NODES = ['linen', 'no-linen', 'bundle-cut'];
    let runs = 0;
    for (const inventory of packings().filter((inv) => (inv['water-skin'] ?? 0) > 0))
      for (const option of ['tend-walk', 'tend-caravan'] as const)
        for (const bandage of ['cut', 'tunic'] as const) {
          const state: GameState = {
            ...base,
            inventory,
            flags: { ...base.flags, 'malik-watching': true },
          };
          const run = await play(after, state, {
            option,
            bandage,
            cloak: 'keep',
            malik: 'robbed',
          });
          const label = `${JSON.stringify(inventory)} ${option} ${bandage}`;
          const at = (node: string) => run.shown.filter((s) => s.node === node);
          const linen = 'linen' in inventory;
          const satchelLinen = 'linen-bundle' in inventory;
          const oil = 'oil' in inventory;

          // Bind: your own linen is always offered (unavailable without it); the
          // satchel only with Rivka's linen and none of your own; the tunic only
          // with no linen of either kind.
          expect(at('bind'), label).toEqual([
            {
              node: 'bind',
              choices: linen
                ? ['bind-linen']
                : satchelLinen
                  ? ['bind-linen', 'bind-satchel']
                  : ['bind-linen', 'bind-tunic'],
            },
          ]);
          // Soothe: "Leave the cut as it is" only when no oil was packed.
          const soothe = run.shown.filter((s) => SOOTHE_NODES.includes(s.node));
          expect(
            soothe.map((s) => s.choices),
            label,
          ).toEqual([oil ? ['soothe-oil'] : ['soothe-oil', 'soothe-none']]);
          // Lift: waiting for the caravan only on the caravan choice, walking only otherwise.
          expect(
            at('care-end').map((s) => s.choices),
            label,
          ).toEqual([option === 'tend-caravan' ? ['wait-caravan'] : ['lift-walk']]);
          // Nowhere is a hidden option shown on another line.
          const everywhere = run.shown.flatMap((s) => s.choices);
          if (oil) expect(everywhere, label).not.toContain('soothe-none');
          if (linen || satchelLinen) expect(everywhere, label).not.toContain('bind-tunic');
          if (option !== 'tend-caravan') expect(everywhere, label).not.toContain('wait-caravan');
          else expect(everywhere, label).not.toContain('lift-walk');
          runs++;
        }
    // 2 water counts × 32 packings × 2 options × 2 bandage picks.
    expect(runs).toBe(256);
  }, 300_000);

  it('the world holds still on Menashe while the decision is put, and moves again after', async () => {
    const h = await createHarness({ chapter: after, restore: structuredClone(base) });
    expect(h.dialogue.resumeAt('d-menashe-road', 'decide')).toBe(true);
    await flush();
    expect(h.ui.getState().dialogue?.moment).toMatchObject({
      subject: { id: 'menashe', name: 'Menashe' },
      expression: 'worried',
    });
    expect(h.world.conversations.at(-1)).toEqual({
      with: 'menashe-road',
      speaking: null,
      moment: true,
    });
    h.dialogue.choose('hurry-on');
    await flush();
    expect(h.ui.getState().dialogue?.moment).toBeNull();
    expect(h.world.conversations.at(-1)?.moment).toBeUndefined();
  });

  it('the player performs each step, and a step whose thing was not packed is shown unavailable with the reason', async () => {
    const all = { remedy: 1, 'water-skin': 1, linen: 1, oil: 1, cloak: 1 };
    const full = await play(
      after,
      { ...base, inventory: all },
      {
        option: 'tend-walk',
        bandage: 'cut',
        cloak: 'give',
        malik: 'robbed',
      },
    );
    expect(full.chose).toEqual([
      'tend-walk',
      'wash',
      'bind-linen',
      'soothe-oil',
      'give',
      'lift-walk',
    ]);
    expect(full.unavailable).toEqual([]);

    const bare = await play(
      after,
      { ...base, inventory: { remedy: 1, 'water-skin': 1 } },
      {
        option: 'tend-walk',
        bandage: 'tunic',
        cloak: 'give',
        malik: 'robbed',
      },
    );
    expect(bare.chose).toEqual([
      'tend-walk',
      'wash',
      'bind-tunic',
      'soothe-none',
      'cover-shade',
      'lift-walk',
    ]);
    expect(bare.unavailable).toEqual([
      'bind/bind-linen: You didn’t pack any linen strips.',
      'no-linen/soothe-oil: You didn’t pack any oil.',
      'no-cloak/cover-cloak: You didn’t pack a spare cloak.',
    ]);

    const caravan = await play(
      after,
      {
        ...base,
        inventory: { remedy: 1, 'water-skin': 1, 'linen-bundle': 1 },
        flags: { ...base.flags, 'malik-watching': true },
      },
      { option: 'tend-caravan', bandage: 'cut', cloak: 'keep', malik: 'remind' },
    );
    expect(caravan.chose).toEqual([
      'tend-caravan',
      'wash',
      'bind-satchel',
      'cut',
      'soothe-none',
      'cover-shade',
      'wait-caravan',
      'remind',
      'lift-donkey',
    ]);
  }, 60_000);
});
