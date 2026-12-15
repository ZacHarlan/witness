import { describe, expect, it } from 'vitest';
import { destinations } from '@/application/world-model';
import type { Chapter } from '@/domain/chapter';
import { SIGHT, withinSight } from '@/domain/sight';
import type { GameState } from '@/domain/state/game-state';
import { createHarness, flush, loadJericho, Player } from '../../support/harness';

/** Jericho's chapter, with the story standing where a test says (no rules run). */
function at(
  chapter: Chapter,
  patch: {
    scene: string;
    x: number;
    y: number;
    stage?: string;
    done?: string[];
    sighted?: string[];
  },
): GameState {
  const start = chapter.start;
  const base: GameState = {
    chapterId: chapter.id,
    sceneId: patch.scene,
    player: { x: patch.x, y: patch.y, facing: 'down' },
    flags: {},
    counters: { hour: 9 },
    inventory: {},
    quests: {},
    trust: {},
    choices: [],
    journal: { unlocked: [], seen: [] },
    clues: [],
    puzzles: {},
    visitedScenes: [start.scene],
    sighted: patch.sighted ?? [],
    metCharacters: [],
    conversations: [],
    dialogueLog: [],
    reflection: null,
    chapterComplete: false,
    playTimeMs: 0,
    decisions: {},
  };
  if (patch.stage)
    base.quests['q-remedy'] = {
      status: 'active',
      stageId: patch.stage,
      completedObjectives: patch.done ?? [],
      outcomeId: null,
      startedAtMs: 0,
    };
  return base;
}

const ids = (chapter: Chapter, state: GameState): string[] =>
  destinations(chapter, state).map((d) => d.id);

describe('the "Go to…" list shows only what the player has seen or been pointed to', () => {
  const chapter = loadJericho();

  it('does not give away the road below the bend on arrival', () => {
    const list = ids(chapter, at(chapter, { scene: 'jericho-road', x: 1, y: 13, stage: 'route' }));
    expect(list).toContain('back-sign'); // right beside you
    // The story points to the crossroads (the open objective).
    expect(list).toContain('crossroads');
    for (const spoiler of [
      'menashe-road',
      'broken-jar',
      'cut-purse',
      'torn-cloth',
      'drag-marks',
      'single-prints',
      'many-prints',
      'eli',
      'cistern',
      'to-jericho',
    ])
      expect(list, spoiler).not.toContain(spoiler);
  });

  it('offers what comes into sight, and keeps offering it after the player walks on', () => {
    const near = at(chapter, { scene: 'jericho-road', x: 38, y: 12, stage: 'traveler' });
    expect(ids(chapter, near)).toEqual(
      expect.arrayContaining(['single-prints', 'broken-jar', 'cut-purse', 'many-prints']),
    );
    // Walking back along the ridge: what was seen stays (it is saved), what was never in sight stays out.
    const away = at(chapter, {
      scene: 'jericho-road',
      x: 20,
      y: 4,
      stage: 'traveler',
      sighted: ['jericho-road/broken-jar'],
    });
    const list = ids(chapter, away);
    expect(list).toContain('broken-jar');
    expect(list).not.toContain('cut-purse');
  });

  it('points to where the open objective sends the player, even unseen', () => {
    expect(
      ids(chapter, at(chapter, { scene: 'jericho-road', x: 38, y: 5, stage: 'traveler' })),
    ).toContain('menashe-road');
    expect(
      ids(chapter, at(chapter, { scene: 'jericho-road', x: 20, y: 4, stage: 'descend' })),
    ).toEqual(expect.arrayContaining(['cistern', 'eli', 'ridge-descent']));
    // Nothing in the earlier stage's list mentions the traveler.
    expect(
      ids(chapter, at(chapter, { scene: 'jericho-road', x: 20, y: 4, stage: 'descend' })),
    ).not.toContain('menashe-road');
  });

  it('in another place, points to the way out toward the objective', () => {
    const list = ids(
      chapter,
      at(chapter, { scene: 'jericho-road', x: 20, y: 4, stage: 'deliver' }),
    );
    expect(list).toContain('to-jericho');
    expect(
      ids(chapter, at(chapter, { scene: 'miriam-house', x: 7, y: 5, stage: 'depart' })),
    ).toContain('house-door');
  });

  it('stops pointing once an objective is done', () => {
    const open = at(chapter, { scene: 'jerusalem-market', x: 26, y: 5, stage: 'prepare' });
    expect(ids(chapter, open)).toContain('hadassah'); // far away, but where the story sends you
    const done = at(chapter, {
      scene: 'jerusalem-market',
      x: 26,
      y: 5,
      stage: 'prepare',
      done: ['collect-linen'],
    });
    expect(ids(chapter, done)).not.toContain('hadassah');
  });

  it('offers what content says is known', () => {
    const copy = structuredClone(chapter);
    const scene = copy.scenes.find((s) => s.id === 'jericho-road');
    const jar = scene?.entities.find((e) => e.id === 'broken-jar');
    if (!jar) throw new Error('no jar');
    jar.knownWhen = { type: 'flag', flag: 'told-of-the-jar' };
    const state = at(copy, { scene: 'jericho-road', x: 1, y: 13, stage: 'route' });
    expect(ids(copy, state)).not.toContain('broken-jar');
    state.flags['told-of-the-jar'] = true;
    expect(ids(copy, state)).toContain('broken-jar');
  });

  it('records what the player sees as they walk, so it stays on the list', async () => {
    const h = await createHarness();
    const p = new Player(h);
    await p.exit('house-door').catch(() => undefined);
    expect(h.state().sighted.length).toBeGreaterThan(0);
    h.controller.handleWorldEvent({ type: 'playerMoved', x: 6, y: 4, facing: 'up' });
    await flush();
    expect(h.state().sighted).toContain('miriam-house/miriam');
  });
});

describe('sight', () => {
  it('is a window around the player a little bigger than the screen', () => {
    const player = { x: 20, y: 10 };
    expect(withinSight(player, { x: 20 + SIGHT.across, y: 10 })).toBe(true);
    expect(withinSight(player, { x: 20 + SIGHT.across + 1, y: 10 })).toBe(false);
    expect(withinSight(player, { x: 20, y: 10 - SIGHT.down })).toBe(true);
    expect(withinSight(player, { x: 20, y: 10 - SIGHT.down - 1 })).toBe(false);
    // An exit is a rectangle: seen when any of it is in the window.
    expect(withinSight(player, { x: 20 + SIGHT.across + 1, y: 10, w: 3, h: 1 })).toBe(false);
    expect(withinSight(player, { x: 20 - SIGHT.across - 2, y: 10, w: 3, h: 1 })).toBe(true);
  });
});
