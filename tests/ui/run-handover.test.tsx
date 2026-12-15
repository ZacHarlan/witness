import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GameRuntime } from '@/app/game-runtime';
import { leaveRun, prepareReplay } from '@/app/run-handover';
import { saveId } from '@/application/save-service';
import { PauseMenu } from '@/features/pause/PauseMenu';
import { loadJericho } from '../support/harness';
import { makeServices, renderWithServices, TEST_PROFILE } from './helpers';

/**
 * Leaving a finished run and replaying from a choice: the finished run's last write must
 * land in its own `auto` slot before anything else starts, and the replay's snapshot
 * goes to the `replay` slot only.
 */
async function finishedRun() {
  const services = await makeServices();
  // Storage that takes a moment, as IndexedDB does: a write only counts once it has landed.
  const put = services.repositories.saves.put.bind(services.repositories.saves);
  services.repositories.saves.put = async (save) => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return put(save);
  };
  const chapter = loadJericho();
  const runtime = new GameRuntime(services, chapter, TEST_PROFILE, null, () => undefined);
  runtime.session.captureDecision('choice-traveler', {
    kind: 'conversation',
    dialogueId: 'd-opening',
  });
  runtime.session.dispatch([
    { type: 'recordChoice', choice: 'choice-traveler', option: 'hurry-on' },
    { type: 'completeChapter' },
  ]);
  return { services, chapter, runtime };
}

const autoId = (chapterId: string) => saveId(TEST_PROFILE.id, chapterId, 'auto');
const replayId = (chapterId: string) => saveId(TEST_PROFILE.id, chapterId, 'replay');

describe('leaving a run', () => {
  it('has written the run’s last state to its autosave by the time it returns', async () => {
    const { services, chapter, runtime } = await finishedRun();
    // A change not yet written: only the flush on leaving can put it in the save.
    runtime.bus.emit({ type: 'SaveRequested', reason: 'scene-change' });
    await leaveRun(services, runtime);
    const loaded = await services.saves.load(autoId(chapter.id));
    expect(loaded.ok && loaded.save.state.chapterComplete).toBe(true);
  });
});

describe('trying a moment again', () => {
  it('lands the finished run in auto before the replay starts, and writes the snapshot to replay only', async () => {
    const { services, chapter, runtime } = await finishedRun();
    runtime.bus.emit({ type: 'SaveRequested', reason: 'scene-change' });
    const start = await prepareReplay(services, runtime, 'choice-traveler');
    if (!start) throw new Error('expected a replay');

    const auto = await services.saves.load(autoId(chapter.id));
    expect(auto.ok && auto.save.state.chapterComplete).toBe(true);
    expect(auto.ok && auto.save.state.choices.map((c) => c.choiceId)).toEqual(['choice-traveler']);

    const replay = await services.saves.load(replayId(chapter.id));
    expect(replay.ok && replay.save.slot).toBe('replay');
    expect(replay.ok && replay.save.state.chapterComplete).toBe(false);
    expect(replay.ok && replay.save.state.choices).toEqual([]);
    expect(start.restored.save.slot).toBe('replay');
    expect(start.resume).toEqual({ kind: 'conversation', dialogueId: 'd-opening' });

    const slots = (await services.saves.list(TEST_PROFILE.id)).saves.map((s) => s.slot).sort();
    expect(slots).toEqual(['auto', 'replay']);
  });

  it('starts nothing, and writes nothing, for a choice with no snapshot', async () => {
    const { services, chapter, runtime } = await finishedRun();
    expect(await prepareReplay(services, runtime, 'choice-malik')).toBeNull();
    const loaded = await services.saves.load(replayId(chapter.id));
    expect(loaded.ok).toBe(false);
  });
});

describe('saving from the pause menu during a replay', () => {
  /** Finish the chapter, try a moment again, and return the replay's own runtime. */
  async function replayRun() {
    const { services, chapter, runtime } = await finishedRun();
    const start = await prepareReplay(services, runtime, 'choice-traveler');
    if (!start) throw new Error('expected a replay');
    const replay = new GameRuntime(
      services,
      chapter,
      start.profile,
      start.restored,
      () => undefined,
      start.resume,
    );
    return { services, chapter, replay };
  }

  async function expectFinishedRunKept(services: Awaited<ReturnType<typeof makeServices>>) {
    const chapter = loadJericho();
    const auto = await services.saves.load(autoId(chapter.id));
    expect(auto.ok && auto.save.state.chapterComplete).toBe(true);
    expect(auto.ok && auto.save.state.choices.map((c) => c.choiceId)).toEqual(['choice-traveler']);
    const replay = await services.saves.load(replayId(chapter.id));
    expect(replay.ok && replay.save.slot).toBe('replay');
    expect(replay.ok && replay.save.state.chapterComplete).toBe(false);
  }

  it('Save and quit to title writes the replay slot and leaves the finished run’s auto save alone', async () => {
    const { services, replay } = await replayRun();
    expect(replay.slot).toBe('replay');
    const onQuit = vi.fn();
    await renderWithServices(
      <PauseMenu runtime={replay} onSettings={() => undefined} onQuit={onQuit} />,
      services,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save and quit to title' }));
    await waitFor(() => expect(onQuit).toHaveBeenCalledOnce());
    replay.dispose();
    await replay.autosaver.settled();
    await expectFinishedRunKept(services);
  });

  it('Save and update writes the replay slot and leaves the finished run’s auto save alone', async () => {
    const { services, replay } = await replayRun();
    services.notices.setState((n) => ({ ...n, updateAvailable: true }));
    const applyUpdate = vi.fn(async () => undefined);
    await renderWithServices(
      <PauseMenu runtime={replay} onSettings={() => undefined} onQuit={() => undefined} />,
      { ...services, applyUpdate },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save and update' }));
    await waitFor(() => expect(applyUpdate).toHaveBeenCalledOnce());
    replay.dispose();
    await replay.autosaver.settled();
    await expectFinishedRunKept(services);
  });
});
