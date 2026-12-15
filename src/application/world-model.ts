import type { Chapter } from '@/domain/chapter';
import type { Appearance } from '@/domain/characters';
import { evaluate } from '@/domain/conditions';
import { weatherOf } from '@/domain/weather';
import { playerMarks, resolveLook } from '@/domain/looks';
import type { GameState } from '@/domain/state/game-state';
import { blockedFn, nearestOpen } from '@/domain/navigation';
import { parseGoTo, pointedAt } from '@/domain/quests';
import { sightedNow, sightKey } from '@/domain/sight';
import { parseLayout, type Entity, type Scene } from '@/domain/world';
import type { SceneMood, WorldEntityView, WorldLighting, WorldSceneModel } from './ports';

/**
 * Translates content + state into the render model the world adapter draws.
 * The adapter never evaluates conditions itself — it just shows what it is
 * given — so all visibility rules stay testable here.
 */
export const VERB_LABELS: Record<NonNullable<Entity['interaction']>['verb'], string> = {
  talk: 'Talk to',
  examine: 'Examine',
  read: 'Read',
  open: 'Open',
  take: 'Take',
  use: 'Use',
  enter: 'Enter',
};

export function findScene(chapter: Chapter, sceneId: string): Scene {
  const scene = chapter.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`Unknown scene '${sceneId}'`);
  return scene;
}

export function visibleEntities(
  chapter: Chapter,
  scene: Scene,
  state: GameState,
): WorldEntityView[] {
  return scene.entities
    .filter((e) => evaluate(e.visibleWhen, state))
    .map((e) => {
      const character = e.characterId
        ? chapter.characters.find((c) => c.id === e.characterId)
        : undefined;
      const look = resolveLook({ pose: e.pose, facing: e.facing }, e.looks, state);
      return {
        id: e.id,
        kind: e.kind,
        label: e.label,
        x: e.x,
        y: e.y,
        facing: look.facing,
        solid: e.solid,
        appearance: character?.appearance ?? null,
        sprite: e.sprite ?? null,
        interactive: e.interaction !== undefined,
        verb: e.interaction?.verb ?? null,
        pose: look.pose,
        marks: look.marks,
      };
    });
}

/** The scene's art direction; when content doesn't name one it follows the ambience. */
export function moodOf(scene: Pick<Scene, 'mood' | 'ambience' | 'kind'>): SceneMood {
  if (scene.mood) return scene.mood;
  if (scene.kind === 'indoor' || scene.ambience === 'indoor') return 'home';
  if (scene.ambience === 'wind') return 'wilderness';
  if (scene.ambience === 'oasis') return 'oasis';
  return 'city';
}

export function lightingOf(chapter: Chapter, state: GameState): WorldLighting {
  const hour = chapter.timeCounter ? (state.counters[chapter.timeCounter] ?? null) : null;
  const lamp = chapter.lightItem ? (state.inventory[chapter.lightItem] ?? 0) > 0 : false;
  return { hour, lamp };
}

export function buildSceneModel(
  chapter: Chapter,
  state: GameState,
  playerAppearance: Appearance,
): WorldSceneModel {
  const scene = findScene(chapter, state.sceneId);
  const grid = parseLayout(scene);
  const entities = visibleEntities(chapter, scene, state);
  // Never start inside something solid (e.g. an old save after a map was re-dressed).
  const open = nearestOpen(
    { x: state.player.x, y: state.player.y },
    blockedFn(
      grid,
      entities.filter((e) => e.solid).map((e) => ({ x: e.x, y: e.y })),
    ),
  );
  return {
    sceneId: scene.id,
    name: scene.name,
    kind: scene.kind,
    ambience: scene.ambience,
    mood: moodOf(scene),
    lighting: lightingOf(chapter, state),
    weather: weatherOf(scene, state),
    grid,
    baseTile: scene.baseTile,
    entities,
    exits: scene.exits.map(({ id, label, x, y, w, h }) => ({ id, label, x, y, w, h })),
    player: {
      ...state.player,
      x: open.x,
      y: open.y,
      appearance: playerAppearance,
      marks: playerMarks(chapter.playerLooks, state),
    },
  };
}

export interface Destination {
  id: string;
  label: string;
  action: string;
  kind: 'entity' | 'exit';
}

/**
 * Where a quest objective's `goTo` reference leads, as ids in the current
 * scene: the person, thing or exit itself when it is here, otherwise the
 * exit that starts the way toward the place it is in.
 */
export function pointedIds(chapter: Chapter, state: GameState): Set<string> {
  const here = findScene(chapter, state.sceneId);
  const owns = (scene: Scene, id: string): boolean =>
    scene.entities.some((e) => e.id === id) || scene.exits.some((x) => x.id === id);
  const pointed = new Set<string>();
  for (const ref of pointedAt(state, chapter.quests)) {
    const { scene: wanted, id } = parseGoTo(ref);
    if ((wanted === null || wanted === here.id) && owns(here, id)) {
      pointed.add(id);
      continue;
    }
    const target = chapter.scenes.find((s) => (wanted === null || s.id === wanted) && owns(s, id));
    const exit = target ? exitToward(chapter, here, target.id) : null;
    if (exit) pointed.add(exit);
  }
  return pointed;
}

/** The id of the exit in `from` that starts the shortest way to scene `to` (null if none). */
function exitToward(chapter: Chapter, from: Scene, to: string): string | null {
  const first = new Map<string, string>();
  const queue: Scene[] = [from];
  const visited = new Set([from.id]);
  while (queue.length > 0) {
    const scene = queue.shift() as Scene;
    for (const exit of scene.exits) {
      const next = chapter.scenes.find((s) => s.id === exit.to.scene);
      if (!next || visited.has(next.id)) continue;
      visited.add(next.id);
      first.set(next.id, scene.id === from.id ? exit.id : (first.get(scene.id) as string));
      if (next.id === to) return first.get(next.id) ?? null;
      queue.push(next);
    }
  }
  return null;
}

/**
 * The accessible "Go to…" list: the interactive things and exits in the
 * scene that the player knows of. A person, thing or exit is offered once the
 * player has *seen* it (it has been within sight, `GameState.sighted`), once
 * the story *points* to it (it is where an open quest objective sends them,
 * `QuestObjective.goTo`), or when content says it is *known* (`knownWhen`).
 * Everything else stays off the list, so the list never gives away what the
 * player has not found.
 */
export function destinations(chapter: Chapter, state: GameState): Destination[] {
  const scene = findScene(chapter, state.sceneId);
  const seen = new Set([...state.sighted, ...sightedNow(scene, state)]);
  const pointed = pointedIds(chapter, state);
  const known = (id: string, knownWhen: Entity['knownWhen']): boolean =>
    seen.has(sightKey(scene.id, id)) ||
    pointed.has(id) ||
    (knownWhen !== undefined && evaluate(knownWhen, state));
  const entities: Destination[] = visibleEntities(chapter, scene, state)
    .filter((e) => e.interactive)
    .flatMap((e) => {
      const def = scene.entities.find((x) => x.id === e.id);
      if (!known(e.id, def?.knownWhen)) return [];
      const verb = def?.interaction?.verb ?? 'examine';
      return [
        {
          id: e.id,
          label: e.label,
          action: `${VERB_LABELS[verb]} ${e.label}`,
          kind: 'entity' as const,
        },
      ];
    });
  const exits: Destination[] = scene.exits
    .filter((x) => known(x.id, x.knownWhen))
    .map((x) => ({
      id: x.id,
      label: x.label,
      action: `Go to ${x.label}`,
      kind: 'exit' as const,
    }));
  return [...entities, ...exits];
}
