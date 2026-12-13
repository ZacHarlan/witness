import { evaluate } from './conditions';
import type { GameState } from './state/game-state';
import type { Scene } from './world';

/**
 * What the player has seen, for the "Go to…" list.
 *
 * A person, thing or exit is *seen* when it is within sight of the player:
 * inside a window around them a little larger than what the screen shows
 * (the standard framing is about 15 tiles across and 10 down; a wide screen
 * shows more, a phone less). Walls and hills do not hide anything. Once seen,
 * always seen: the key goes into `GameState.sighted` and is saved.
 */
export const SIGHT = { across: 8, down: 6 } as const;

/** The key a seen person, thing or exit is recorded under. */
export function sightKey(sceneId: string, id: string): string {
  return `${sceneId}/${id}`;
}

/** Does this footprint (a tile, or an exit's rectangle) lie within sight of a player on tile (px, py)? */
export function withinSight(
  player: { x: number; y: number },
  target: { x: number; y: number; w?: number; h?: number },
): boolean {
  const w = target.w ?? 1;
  const h = target.h ?? 1;
  const px = Math.floor(player.x);
  const py = Math.floor(player.y);
  return (
    target.x <= px + SIGHT.across &&
    target.x + w > px - SIGHT.across &&
    target.y <= py + SIGHT.down &&
    target.y + h > py - SIGHT.down
  );
}

/**
 * The keys of everything in this scene the player can see from where they
 * stand now: visible, usable people and things, and the exits.
 */
export function sightedNow(scene: Scene, state: GameState): string[] {
  const keys: string[] = [];
  for (const entity of scene.entities) {
    if (entity.interaction === undefined || !evaluate(entity.visibleWhen, state)) continue;
    if (withinSight(state.player, entity)) keys.push(sightKey(scene.id, entity.id));
  }
  for (const exit of scene.exits) {
    if (withinSight(state.player, exit)) keys.push(sightKey(scene.id, exit.id));
  }
  return keys;
}
