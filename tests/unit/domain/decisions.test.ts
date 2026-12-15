import { describe, expect, it } from 'vitest';
import { captureDecision, choicesPutBy, replayFrom, snapshotOf } from '@/domain/decisions';
import type { DialogueNode } from '@/domain/dialogue';
import { createInitialState, GameStateSchema, type GameState } from '@/domain/state/game-state';

const start = (): GameState =>
  createInitialState({
    chapterId: 'c',
    sceneId: 's',
    spawn: { x: 1, y: 2, facing: 'down' },
  });

const at = (state: GameState, patch: Partial<GameState>): GameState => ({ ...state, ...patch });
const made = (choiceId: string, optionId: string) => ({
  choiceId,
  optionId,
  sceneId: 's',
  atMs: 0,
});
const talk = { kind: 'dialogue', dialogueId: 'd', nodeId: 'n' } as const;

describe('decision snapshots', () => {
  it('keeps the game as it stood, with no snapshots inside the snapshot', () => {
    const first = captureDecision(at(start(), { counters: { hour: 9 } }), 'choice-a', talk);
    expect(first.decisions['choice-a']?.state.counters.hour).toBe(9);
    const second = captureDecision(first, 'choice-b', talk);
    expect(Object.keys(second.decisions)).toEqual(['choice-a', 'choice-b']);
    expect(second.decisions['choice-b']?.state).not.toHaveProperty('decisions');
    expect(snapshotOf(second)).not.toHaveProperty('decisions');
    expect(GameStateSchema.safeParse(second).success).toBe(true);
  });

  it('lets the newest presentation of a choice win, and ignores a choice already made', () => {
    const a = captureDecision(at(start(), { counters: { hour: 8 } }), 'choice-a', talk);
    const b = captureDecision(at(a, { counters: { hour: 10 } }), 'choice-a', talk);
    expect(b.decisions['choice-a']?.state.counters.hour).toBe(10);
    const done = at(b, { choices: [made('choice-a', 'x')] });
    expect(captureDecision(done, 'choice-a', talk)).toBe(done);
  });

  it('replays from a snapshot without touching the finished state', () => {
    let state = captureDecision(at(start(), { counters: { hour: 8 } }), 'choice-a', talk);
    state = at(state, { counters: { hour: 9 }, choices: [made('choice-a', 'x')] });
    state = captureDecision(at(state, { counters: { hour: 11 } }), 'choice-b', {
      kind: 'puzzle',
      puzzleId: 'p',
    });
    state = at(state, {
      choices: [made('choice-a', 'x'), made('choice-b', 'y')],
      chapterComplete: true,
    });
    const before = JSON.stringify(state);

    const replay = replayFrom(state, 'choice-a');
    expect(replay?.resume).toEqual(talk);
    expect(replay?.state.counters.hour).toBe(8);
    expect(replay?.state.choices).toEqual([]);
    expect(replay?.state.chapterComplete).toBe(false);
    // Only this moment's snapshot comes along: the later choice will be taken afresh.
    expect(Object.keys(replay?.state.decisions ?? {})).toEqual(['choice-a']);
    expect(JSON.stringify(state)).toBe(before);

    const later = replayFrom(state, 'choice-b');
    expect(later?.resume).toEqual({ kind: 'puzzle', puzzleId: 'p' });
    expect(later?.state.choices.map((c) => c.choiceId)).toEqual(['choice-a']);
    // The snapshot taken before choice A was made is not part of a run that has made it.
    expect(Object.keys(later?.state.decisions ?? {}).sort()).toEqual(['choice-a', 'choice-b']);
    expect(GameStateSchema.safeParse(later?.state).success).toBe(true);
  });

  it('never copies the reflection into a snapshot, and a replay starts without one', () => {
    const written = at(start(), {
      reflection: { text: 'Private words about the road.', savedAtMs: 5 },
    });
    const kept = captureDecision(written, 'choice-a', talk);
    expect(JSON.stringify(kept.decisions)).not.toContain('Private words');
    expect(snapshotOf(written)).not.toHaveProperty('reflection');
    const replay = replayFrom(kept, 'choice-a');
    expect(replay?.state.reflection).toBeNull();
    expect(GameStateSchema.safeParse(replay?.state).success).toBe(true);
  });

  it('has nothing to replay for a choice that was never put to the player', () => {
    expect(replayFrom(start(), 'choice-a')).toBeNull();
  });

  it('finds the choices a dialogue node puts by what its options record', () => {
    const node = {
      id: 'n',
      speaker: 'narrator',
      text: 't',
      expression: 'neutral',
      kind: 'fiction',
      effects: [],
      branches: [],
      choices: [
        {
          id: 'a',
          label: 'A',
          effects: [{ type: 'recordChoice', choice: 'choice-x', option: 'a' }],
        },
        {
          id: 'b',
          label: 'B',
          effects: [
            { type: 'recordChoice', choice: 'choice-x', option: 'b' },
            { type: 'setFlag', flag: 'f', value: true },
          ],
        },
        { id: 'c', label: 'C', effects: [{ type: 'setFlag', flag: 'f', value: true }] },
      ],
    } as unknown as DialogueNode;
    expect(choicesPutBy(node)).toEqual(['choice-x']);
  });
});
