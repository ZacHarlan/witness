import { describe, expect, it } from 'vitest';
import { buildChapterSummary } from '@/domain/chapter-summary';
import { replayFrom } from '@/domain/decisions';
import { GameStateSchema } from '@/domain/state/game-state';
import { LETTER_FROM_PAUL } from '@/content/chapters/letter-from-paul';
import { createHarness, flush, loadChapter, Player, type Harness } from '../support/harness';

/**
 * Replay from a decision, in the real application layer: play Chapter 1 as far
 * as the choices, keep what the game snapshots, then start a second run from a
 * snapshot and take another road. The first run must not change at all.
 */

async function toThePack(p: Player): Promise<void> {
  await p.choose('c-yes');
  await p.choose('c-go');
  await p.finish();
  await p.exit('house-door');
  await p.interact('shimon');
  await p.choose('advice');
  await p.choose('water');
  await p.choose('weight');
  await p.choose('bye');
  await p.finish();
  await p.interact('hadassah');
  await p.choose('rivka');
  await p.choose('thanks');
  await p.choose('bye');
  await p.finish();
  await p.exit('to-house');
  await p.interact('satchel');
}

async function packAndGoToTheRoad(p: Player): Promise<void> {
  const result = p.h.puzzles.submitPacking('p-satchel', {
    remedy: 1,
    'linen-bundle': 1,
    'water-skin': 2,
  });
  expect(result?.valid).toBe(true);
  p.h.controller.closePuzzle();
  await flush();
  await p.exit('house-door');
  await p.exit('east-gate');
}

async function toTheInjuredMan(p: Player): Promise<void> {
  await p.step(12, 13);
  await p.finish();
  await p.interact('cairn');
  await p.interact('wadi-edge');
  await p.interact('crossroads');
  p.h.puzzles.submitDeduction('p-route', 'ridge', ['clue-cairn', 'clue-mud-line']);
  p.h.controller.closePuzzle();
  await flush();
  await p.step(20, 4);
  await p.interact('cistern');
  await p.step(38, 9);
  await p.finish();
  await p.interact('broken-jar');
  await p.interact('many-prints');
  await p.interact('drag-marks');
  await p.step(40, 14);
  await p.choose('now');
  await p.finish();
  const puzzle = p.h.puzzles.find('p-what-happened');
  if (puzzle?.type !== 'sequence') throw new Error('expected sequence');
  p.h.puzzles.submitSequence('p-what-happened', puzzle.correctOrder);
  p.h.puzzles.submitConclusion('p-what-happened', 'left');
  p.h.controller.closePuzzle();
  await flush();
  await p.interact('menashe-road');
  await p.advance();
}

describe('replay from a decision (Chapter 1)', () => {
  it('snapshots each moment a choice is put, and replays from it without touching the first run', async () => {
    const h = await createHarness();
    const p = new Player(h);
    expect(p.dialogueView?.dialogueId).toBe('d-opening');
    await toThePack(p);
    await packAndGoToTheRoad(p);
    // The packing puzzle put its choice when it opened; nothing was made yet at that moment.
    const packing = h.state().decisions['choice-packing'];
    expect(packing?.resume).toEqual({ kind: 'puzzle', puzzleId: 'p-satchel' });
    expect(packing?.state.choices).toEqual([]);
    expect(packing?.state.inventory['water-skin']).toBe(2);

    await toTheInjuredMan(p);
    expect(p.dialogueView?.nodeId).toBe('decide');
    const decide = h.state().decisions['choice-traveler'];
    expect(decide?.resume).toEqual({
      kind: 'dialogue',
      dialogueId: p.dialogueView?.dialogueId,
      nodeId: 'decide',
    });
    expect(decide?.state.choices.map((c) => c.choiceId)).toEqual(['choice-packing']);
    await p.choose('hurry-on');
    await p.finish();
    expect(h.state().choices.map((c) => c.optionId)).toContain('hurry-on');

    // The finished-run side: the summary offers the other options and a way back in.
    const first = buildChapterSummary(h.chapter, h.state());
    const traveler = first.choices.find((c) => c.id === 'choice-traveler');
    expect(traveler?.canTryAgain).toBe(true);
    expect(traveler?.others.length).toBe(
      (h.chapter.choices.find((c) => c.id === 'choice-traveler')?.options.length ?? 0) - 1,
    );
    expect(traveler?.others.join(' ')).not.toContain(traveler?.chosen ?? '?');

    const finished = JSON.stringify(h.state());
    const replay = replayFrom(h.state(), 'choice-traveler');
    if (!replay) throw new Error('expected a replay');
    expect(JSON.stringify(h.state())).toBe(finished); // the first run is as it was
    expect(GameStateSchema.safeParse(replay.state).success).toBe(true);

    // A second run from that snapshot: put the same moment, take another road.
    const again = await createHarness({ restore: replay.state });
    again.controller.resumeDecision(replay.resume);
    await flush();
    expect(again.ui.getState().dialogue?.nodeId).toBe('decide');
    expect(again.state().choices.map((c) => c.choiceId)).toEqual(['choice-packing']);
    const q = new Player(again);
    await q.choose('send-help');
    await q.finish();
    expect(again.state().choices.find((c) => c.choiceId === 'choice-traveler')?.optionId).toBe(
      'send-help',
    );
    // Same first choice, different second one; and the first run still says what it said.
    expect(h.state().choices.find((c) => c.choiceId === 'choice-traveler')?.optionId).toBe(
      'hurry-on',
    );
    expect(JSON.stringify(h.state())).toBe(finished);
  });

  it('replays the packing puzzle: it opens again, unsolved, as it stood', async () => {
    const h = await createHarness();
    const p = new Player(h);
    await toThePack(p);
    await packAndGoToTheRoad(p);
    const replay = replayFrom(h.state(), 'choice-packing');
    if (!replay) throw new Error('expected a replay');
    expect(replay.state.puzzles['p-satchel']?.status).not.toBe('solved');
    const again = await createHarness({ restore: replay.state });
    again.controller.resumeDecision(replay.resume);
    await flush();
    expect(again.ui.getState().puzzleId).toBe('p-satchel');
    const result = again.puzzles.submitPacking('p-satchel', {
      remedy: 1,
      'linen-bundle': 1,
      'water-skin': 1,
      linen: 1,
      oil: 0,
    });
    expect(result?.valid).toBe(true);
    expect(again.state().choices.find((c) => c.choiceId === 'choice-packing')).toBeDefined();
  });
});

describe('replay of a choice made over a whole conversation (Chapter 4: the travel bag)', () => {
  it('keeps the moment the conversation began, and begins it again', async () => {
    const chapter = loadChapter(LETTER_FROM_PAUL);
    const h = await createHarness({ chapter });
    h.dialogue.end();
    await flush();
    expect(h.dialogue.start('d-bag')).toBe(true);
    const point = h.state().decisions['choice-packing'];
    expect(point?.resume).toEqual({ kind: 'conversation', dialogueId: 'd-bag' });
    // Taken before the conversation began: nothing is in the bag yet.
    expect(point?.state.counters['bag-load'] ?? 0).toBe(0);
    expect(point?.state.conversations).not.toContain('d-bag');

    const p = new Player(h);
    await p.choose('in-bread');
    await p.choose('tie');
    await p.finish();
    expect(h.state().choices.find((c) => c.choiceId === 'choice-packing')?.optionId).toBe('food');
    const replay = replayFrom(h.state(), 'choice-packing');
    if (!replay) throw new Error('expected a replay');
    expect(replay.state.inventory.bread).toBeUndefined();

    const again = await createHarness({ chapter, restore: replay.state });
    again.controller.resumeDecision(replay.resume);
    expect(again.ui.getState().dialogue?.dialogueId).toBe('d-bag');
    await new Player(again).choose('in-tablets');
    expect(again.state().inventory.tablets).toBe(1);
  });
});

describe('the summary on an older run', () => {
  it('offers no replay for a choice the game kept no snapshot of, and still lists the other options', async () => {
    const h: Harness = await createHarness();
    h.session.dispatch([{ type: 'recordChoice', choice: 'choice-traveler', option: 'hurry-on' }]);
    const choice = buildChapterSummary(h.chapter, h.state()).choices[0];
    expect(choice?.canTryAgain).toBe(false);
    expect(choice?.others.length).toBeGreaterThan(0);
  });
});
