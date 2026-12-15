import type { Chapter } from './chapter';
import type { Dialogue, DialogueNode } from './dialogue';
import { type DecisionResume, type GameState, type GameStateSnapshot } from './state/game-state';

/**
 * Trying a moment again. When a choice is put to the player (a dialogue node
 * whose options record it, or the puzzle that records it), the engine keeps a
 * snapshot of the game as it stood. The summary can then replay the chapter from
 * that moment. Nothing here ranks the options: the others are only named.
 */

/** The choices a dialogue node puts to the player (those its options record). */
export function choicesPutBy(node: DialogueNode): string[] {
  const ids = new Set<string>();
  for (const option of node.choices)
    for (const effect of option.effects) if (effect.type === 'recordChoice') ids.add(effect.choice);
  return [...ids];
}

/**
 * The choices a conversation records in its own lines, never in a node's options
 * (one that is made by what the player did over the whole conversation, such as
 * tying the bag shut). The moment such a choice is put is the conversation's start.
 */
export function choicesRecordedByLines(dialogue: Dialogue): string[] {
  const put = new Set(dialogue.nodes.flatMap(choicesPutBy));
  const ids = new Set<string>();
  for (const node of dialogue.nodes)
    for (const effect of node.effects)
      if (effect.type === 'recordChoice' && !put.has(effect.choice)) ids.add(effect.choice);
  return [...ids];
}

/**
 * What a snapshot holds: the state without the decision snapshots (they never
 * nest) and without the reflection (the player's words are never copied).
 */
export function snapshotOf(state: GameState): GameStateSnapshot {
  const { decisions: _decisions, reflection: _reflection, ...rest } = state;
  return rest;
}

/**
 * Keep the game as it stands now as the moment `choiceId` is put to the player.
 * A choice already made is not put again, and the newest presentation wins.
 */
export function captureDecision(
  state: GameState,
  choiceId: string,
  resume: DecisionResume,
): GameState {
  if (state.choices.some((c) => c.choiceId === choiceId)) return state;
  return {
    ...state,
    decisions: { ...state.decisions, [choiceId]: { choiceId, resume, state: snapshotOf(state) } },
  };
}

export interface Replay {
  /** The state to play on from: the game as it stood when the choice was put. */
  state: GameState;
  resume: DecisionResume;
}

/**
 * The run to start in order to play a choice again, or null when the game kept
 * no snapshot of it (a save from before replay existed, or a choice no screen
 * puts to the player). The finished run is left as it is: this builds a new state.
 * Snapshots of the choices made before it come with it; later ones are dropped,
 * because that run is being played again and will take them afresh.
 */
export function replayFrom(state: GameState, choiceId: string): Replay | null {
  const point = state.decisions[choiceId];
  if (!point) return null;
  const madeBefore = new Set(point.state.choices.map((c) => c.choiceId));
  const kept = Object.fromEntries(
    Object.entries(state.decisions).filter(([id]) => madeBefore.has(id)),
  );
  return {
    // A replay starts before any reflection was written, as the run it came from did.
    state: { ...point.state, reflection: null, decisions: { ...kept, [choiceId]: point } },
    resume: point.resume,
  };
}

/** Does the chapter put this choice to the player anywhere the engine can snapshot? */
export function isPutToPlayer(chapter: Chapter, choiceId: string): boolean {
  return (
    chapter.puzzles.some((p) => 'choiceId' in p && p.choiceId === choiceId) ||
    chapter.dialogues.some(
      (d) =>
        d.nodes.some((n) => choicesPutBy(n).includes(choiceId)) ||
        choicesRecordedByLines(d).includes(choiceId),
    )
  );
}
