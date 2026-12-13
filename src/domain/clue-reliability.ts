import type { Clue } from './journal';
import type { Puzzle } from './puzzles';
import type { GameState } from './state/game-state';

/**
 * A clue's reliability label ("Reliable", "Questionable"…) would give away a
 * deduction puzzle, so it is kept back while any deduction puzzle that offers
 * the clue is still unsolved. A clue no deduction puzzle offers is labelled
 * from the start. The checker's logic does not change: unreliable evidence
 * still spoils the answer.
 */
export function reliabilityRevealed(
  clue: Pick<Clue, 'id'>,
  puzzles: readonly Puzzle[],
  state: GameState,
): boolean {
  return puzzles.every(
    (p) =>
      p.type !== 'deduction' ||
      !p.offered.includes(clue.id) ||
      state.puzzles[p.id]?.status === 'solved',
  );
}
