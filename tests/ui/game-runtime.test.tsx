import { render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GameRuntime, type WorldLoader } from '@/app/game-runtime';
import type { WorldPort } from '@/application/ports';
import { GameViewport } from '@/features/game/GameViewport';
import type { GameRuntimeLike } from '@/features/game/types';
import { saveId } from '@/application/save-service';
import { replayFrom, snapshotOf } from '@/domain/decisions';
import { CURRENT_SAVE_VERSION } from '@/domain/save';
import { createHarness, FakeWorld, flush, loadJericho } from '../support/harness';
import { makeServices, makeRuntime, TEST_PROFILE } from './helpers';

/**
 * Regression tests for the "two canvases" bug: in development React mounts,
 * unmounts and re-mounts components (StrictMode). The first world must be
 * torn down, or a frozen duplicate canvas covers the live one — the player
 * appears unable to walk and scene changes never show.
 */
function fakeLoader() {
  const worlds: Array<FakeWorld & { destroyed: boolean }> = [];
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const loader: WorldLoader = async () => {
    await gate; // simulate the lazy Phaser download taking a while
    return async () => {
      const world = Object.assign(new FakeWorld(), { destroyed: false });
      world.destroy = () => {
        world.destroyed = true;
      };
      worlds.push(world);
      return world as WorldPort;
    };
  };
  return { loader, worlds, finishLoading: () => release?.() };
}

describe('GameRuntime world mounting', () => {
  it('keeps exactly one live world when mounted, released and re-mounted before loading finishes', async () => {
    const services = await makeServices();
    const runtime = new GameRuntime(services, loadJericho(), TEST_PROFILE, null, () => undefined);
    const el = document.createElement('div');
    const { loader, worlds, finishLoading } = fakeLoader();

    const first = runtime.mountWorld(el, loader);
    runtime.releaseWorld(); // StrictMode cleanup
    const second = runtime.mountWorld(el, loader);
    finishLoading();
    await Promise.all([first, second]);

    const live = worlds.filter((w) => !w.destroyed);
    expect(live).toHaveLength(1);
    expect(live[0]?.currentScene).toBe('miriam-house');

    runtime.releaseWorld();
    expect(worlds.every((w) => w.destroyed)).toBe(true);
    runtime.dispose();
  });

  it('destroys a world that finishes booting after its mount was cancelled', async () => {
    const services = await makeServices();
    const runtime = new GameRuntime(services, loadJericho(), TEST_PROFILE, null, () => undefined);
    const destroyed = vi.fn();
    let bootWorld: ((w: WorldPort) => void) | null = null;
    const loader: WorldLoader = async () => () =>
      new Promise<WorldPort>((resolve) => {
        bootWorld = resolve;
      });
    const mounting = runtime.mountWorld(document.createElement('div'), loader);
    await flush();
    runtime.releaseWorld();
    const world = Object.assign(new FakeWorld(), { destroy: destroyed });
    (bootWorld as unknown as (w: WorldPort) => void)(world);
    await mounting;
    expect(destroyed).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });
});

describe('GameRuntime replay from a choice', () => {
  it('puts the choice to the player again once the world is up, and saves only to the replay slot', async () => {
    const services = await makeServices();
    const chapter = loadJericho();
    // The finished run, saved in the autosave slot.
    const finished = await createHarness();
    finished.dialogue.end();
    finished.session.dispatch([
      { type: 'setFlag', flag: 'chapter:opened', value: true },
      { type: 'completeChapter' },
    ]);
    await services.saves.save(TEST_PROFILE.id, 'auto', chapter, finished.state());
    const before = JSON.stringify(
      await services.saves.load(saveId(TEST_PROFILE.id, chapter.id, 'auto')),
    );

    // A snapshot taken as the opening conversation began, replayed.
    const first = await createHarness();
    const state = first.state();
    const withPoint = {
      ...state,
      decisions: {
        'choice-x': {
          choiceId: 'choice-x',
          resume: { kind: 'conversation' as const, dialogueId: 'd-opening' },
          state: snapshotOf({ ...state, flags: {} }),
        },
      },
    };
    const run = replayFrom(withPoint, 'choice-x');
    if (!run) throw new Error('expected a replay');
    const save = services.saves.build(TEST_PROFILE.id, 'replay', chapter, run.state);
    const runtime = new GameRuntime(
      services,
      chapter,
      TEST_PROFILE,
      { save, fromVersion: CURRENT_SAVE_VERSION },
      () => undefined,
      run.resume,
    );
    const { loader, worlds, finishLoading } = fakeLoader();
    const mounting = runtime.mountWorld(document.createElement('div'), loader);
    finishLoading();
    await mounting;
    await flush();
    expect(worlds).toHaveLength(1);
    expect(runtime.ui.getState().dialogue?.dialogueId).toBe('d-opening');

    runtime.session.dispatch([{ type: 'setFlag', flag: 'x', value: true }]);
    await runtime.autosaver.write('replay');
    const slots = (await services.saves.list(TEST_PROFILE.id)).saves.map((s) => s.slot);
    expect(slots.sort()).toEqual(['auto', 'replay']);
    runtime.dispose();
    await runtime.autosaver.settled();
    expect(
      JSON.stringify(await services.saves.load(saveId(TEST_PROFILE.id, chapter.id, 'auto'))),
    ).toBe(before);
  });
});

describe('GameRuntime autosave slot', () => {
  const finishedAuto = async (services: Awaited<ReturnType<typeof makeServices>>) => {
    const finished = await createHarness();
    finished.session.dispatch([{ type: 'completeChapter' }]);
    await services.saves.save(TEST_PROFILE.id, 'auto', loadJericho(), finished.state());
    return JSON.stringify(
      await services.saves.load(saveId(TEST_PROFILE.id, 'road-to-jericho', 'auto')),
    );
  };

  it('autosaves a run loaded from the replay slot into that slot, never the finished autosave', async () => {
    const services = await makeServices();
    const chapter = loadJericho();
    const before = await finishedAuto(services);
    const h = await createHarness();
    const save = services.saves.build(TEST_PROFILE.id, 'replay', chapter, h.state());
    const runtime = new GameRuntime(
      services,
      chapter,
      TEST_PROFILE,
      { save, fromVersion: CURRENT_SAVE_VERSION },
      () => undefined,
    );
    // An ordinary save request, with no slot named: the debounced autosave decides.
    runtime.bus.emit({ type: 'SaveRequested', reason: 'scene-change' });
    await waitFor(async () =>
      expect((await services.saves.list(TEST_PROFILE.id)).saves.map((s) => s.slot)).toContain(
        'replay',
      ),
    );
    expect(
      JSON.stringify(await services.saves.load(saveId(TEST_PROFILE.id, chapter.id, 'auto'))),
    ).toBe(before);
    runtime.dispose();
    await runtime.autosaver.settled();
  });

  it('autosaves an ordinary run into the autosave slot', async () => {
    const services = await makeServices();
    const runtime = new GameRuntime(services, loadJericho(), TEST_PROFILE, null, () => undefined);
    runtime.bus.emit({ type: 'SaveRequested', reason: 'scene-change' });
    await waitFor(async () =>
      expect((await services.saves.list(TEST_PROFILE.id)).saves.map((s) => s.slot)).toEqual([
        'auto',
      ]),
    );
    runtime.dispose();
    await runtime.autosaver.settled();
  });
});

describe('GameViewport', () => {
  it('releases the world on unmount, so StrictMode never leaves a duplicate', async () => {
    const { runtime } = await makeRuntime();
    const releaseWorld = vi.fn();
    const mountWorld = vi.fn(async () => undefined);
    const stub: GameRuntimeLike = { ...runtime, mountWorld, releaseWorld };
    const { unmount } = render(
      <StrictMode>
        <GameViewport runtime={stub} />
      </StrictMode>,
    );
    await waitFor(() => expect(mountWorld).toHaveBeenCalledTimes(2));
    expect(releaseWorld).toHaveBeenCalledTimes(1); // between the two StrictMode mounts
    unmount();
    expect(releaseWorld).toHaveBeenCalledTimes(2);
  });
});
