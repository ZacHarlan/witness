import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ROAD_TO_JERICHO } from '@/content/chapters/road-to-jericho';
import type { GameRuntimeLike } from '@/features/game/types';
import { JournalOverlay } from '@/features/journal/JournalOverlay';
import { PuzzleHost } from '@/features/puzzles/PuzzleHost';
import { createHarness, flush, loadChapter } from '../support/harness';
import { expectNoAxeViolations, renderWithServices, TEST_PROFILE } from './helpers';

/**
 * A deduction puzzle must not tell the player which evidence to trust
 * (ZT-3): no "Reliable" or "Questionable" before it is solved, only the
 * clues that bear on its question, and in words what the player learned.
 */
async function open(puzzleId: string) {
  const harness = await createHarness({ chapter: loadChapter(ROAD_TO_JERICHO) });
  harness.dialogue.end();
  await flush();
  // Everything the player might have collected by the inn, from both puzzles' sources.
  harness.session.dispatch(
    harness.chapter.clues.map((c) => ({ type: 'discoverClue' as const, clue: c.id })),
  );
  harness.session.dispatch([{ type: 'setFlag', flag: 'tobiah-admitted', value: true }]);
  harness.puzzles.open(puzzleId);
  const runtime: GameRuntimeLike = {
    chapter: harness.chapter,
    profile: TEST_PROFILE,
    session: harness.session,
    ui: harness.ui,
    dialogue: harness.dialogue,
    puzzles: harness.puzzles,
    controller: harness.controller,
    autosaver: { flush: () => undefined },
    slot: 'auto',
    mountWorld: async () => undefined,
    releaseWorld: () => undefined,
    saveTo: async () => true,
  };
  const rendered = await renderWithServices(<PuzzleHost runtime={runtime} />);
  return { harness, runtime, ...rendered };
}

describe('deduction puzzle evidence', () => {
  it('offers only the clues that bear on the cloak question, not the route clues', async () => {
    const { container } = await open('p-cloak');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.length).toBe(7);
    expect(screen.queryByText(/Fresh mud in the wadi/)).toBeNull();
    expect(screen.queryByText(/Watchers at the bend/)).toBeNull();
    expect(screen.getByText(/A strip torn from the hem/)).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });

  it('shows where each clue came from but never how reliable it is', async () => {
    const { container } = await open('p-route');
    expect(container.textContent).toContain('(Tobiah)');
    expect(container.textContent).not.toMatch(/Reliable|Questionable|Uncertain|Conflicts/);
    // What the player learned, in words, in italics.
    const learned = screen.getByText(/Tobiah admitted he has only ever driven his cart/);
    expect(learned.tagName).toBe('EM');
    await expectNoAxeViolations(container);
  });

  it('still counts unreliable evidence against the answer', async () => {
    const user = userEvent.setup();
    const { container } = await open('p-route');
    await user.click(screen.getByRole('radio', { name: /shepherds’ ridge path/i }));
    for (const title of ['Three stones', 'Fresh mud in the wadi', '“The wadi is fastest”'])
      await user.click(screen.getByRole('checkbox', { name: new RegExp(title) }));
    await user.click(screen.getByRole('button', { name: 'Present my reasoning' }));
    expect(container.textContent).toMatch(/weak evidence/);
  });
});

describe('the journal keeps reliability back until the puzzle is solved', () => {
  it('names the source only, then adds the label and the reason once solved', async () => {
    const { harness, runtime } = await open('p-route');
    harness.puzzles.close();
    const user = userEvent.setup();
    const { container } = await renderWithServices(<JournalOverlay runtime={runtime} />);
    await user.click(screen.getByRole('tab', { name: /Clues/ }));
    expect(container.textContent).toContain('From: Tobiah');
    expect(container.textContent).not.toContain('Questionable');
    // A clue no deduction puzzle offers is labelled from the start.
    expect(container.textContent).toContain('From: Eli · Uncertain');
    harness.puzzles.submitDeduction('p-route', 'ridge', ['clue-cairn', 'clue-mud-line']);
    await flush();
    expect(await screen.findByText(/From: Tobiah · Questionable/)).toBeInTheDocument();
    expect(container.textContent).toContain('hearsay');
  });
});
