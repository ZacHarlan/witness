import { describe, expect, it } from 'vitest';
import { parseChapter } from '@/content';
import { JOURNEY_TO_BETHLEHEM } from '@/content/chapters/journey-to-bethlehem';
import { LETTER_FROM_PAUL } from '@/content/chapters/letter-from-paul';
import { ROAD_TO_JERICHO } from '@/content/chapters/road-to-jericho';
import { STORM_ON_GALILEE } from '@/content/chapters/storm-on-galilee';
import type { Chapter } from '@/domain/chapter';
import { MAX_DISTRACTORS, validateChapterIntegrity } from '@/domain/chapter-integrity';
import { reliabilityRevealed } from '@/domain/clue-reliability';
import { createInitialState } from '@/domain/state/game-state';

/**
 * ZT-3: the game does not give the story away. The "Go to…" list, the
 * deduction puzzles and the how-to-play text are checked here for every chapter.
 */
const inputs = [ROAD_TO_JERICHO, STORM_ON_GALILEE, JOURNEY_TO_BETHLEHEM, LETTER_FROM_PAUL];
const chapters = inputs.map((c) => parseChapter(c));

const issuesOf = (chapter: Chapter) => validateChapterIntegrity(chapter).map((i) => i.message);

describe.each(chapters.map((c) => [c.id, c] as const))('%s', (_id, chapter) => {
  const deductions = chapter.puzzles.filter((p) => p.type === 'deduction');

  it('offers each deduction puzzle only the clues that bear on it, plus a few distractors', () => {
    expect(deductions.length).toBeGreaterThan(0);
    for (const p of deductions) {
      const withEvidence = new Set(p.evidence.map((e) => e.clueId));
      expect(
        p.evidence.every((e) => p.offered.includes(e.clueId)),
        p.id,
      ).toBe(true);
      expect(p.offered.filter((c) => !withEvidence.has(c)).length, p.id).toBeLessThanOrEqual(
        MAX_DISTRACTORS,
      );
      // Never everything the chapter has: that was the bug.
      expect(p.offered.length, p.id).toBeLessThan(chapter.clues.length);
    }
  });

  it('never describes a clue’s reliability in the words of the clue itself', () => {
    for (const clue of chapter.clues) {
      expect(clue.text, clue.id).not.toMatch(/\b(unreliable|questionable|weak evidence)\b/i);
    }
  });

  it('keeps reliability back until every deduction puzzle offering a clue is solved', () => {
    const state = createInitialState({
      chapterId: chapter.id,
      sceneId: chapter.start.scene,
      spawn: { x: 0, y: 0, facing: 'down' },
    });
    for (const p of deductions)
      for (const clueId of p.offered) {
        expect(reliabilityRevealed({ id: clueId }, chapter.puzzles, state), clueId).toBe(false);
        const solved = {
          ...state,
          puzzles: {
            ...state.puzzles,
            [p.id]: { status: 'solved' as const, attempts: 1, hintsUsed: 0, solution: null },
          },
        };
        const others = deductions.filter((o) => o.id !== p.id && o.offered.includes(clueId));
        expect(reliabilityRevealed({ id: clueId }, chapter.puzzles, solved), clueId).toBe(
          others.length === 0,
        );
      }
  });

  it('tells the player to use the floating stick, never the on-screen pad that was replaced', () => {
    const words = JSON.stringify(chapter.dialogues);
    expect(words).not.toMatch(/on-screen pad|d-pad|dpad/i);
  });

  it('names where every required objective is, and every one of those places exists', () => {
    expect(issuesOf(chapter).filter((m) => /goTo|greets/.test(m))).toEqual([]);
    for (const quest of chapter.quests)
      for (const stage of quest.stages)
        for (const o of stage.objectives)
          if (!o.optional) expect(o.goTo, `${quest.id}/${o.id}`).toBeDefined();
  });
});

describe('the chapter 1 wording', () => {
  const [one] = chapters;
  it('does not hint at the twist when packing', () => {
    const packing = one?.puzzles.find((p) => p.id === 'p-satchel');
    expect(packing?.intro).not.toMatch(/someone else/i);
  });

  it('keeps the cloak puzzle to the cloak’s own clues (not the 16 the player has by then)', () => {
    const cloak = one?.puzzles.find((p) => p.id === 'p-cloak');
    if (cloak?.type !== 'deduction') throw new Error('p-cloak is a deduction');
    expect(cloak.offered.length).toBeLessThanOrEqual(8);
    for (const advice of ['clue-bend-watchers', 'clue-cairn', 'clue-wadi-fastest'])
      expect(cloak.offered).not.toContain(advice);
  });
});

describe('integrity checks for the new content rules', () => {
  const broken = (change: (c: Chapter) => void): string[] => {
    const copy = structuredClone(chapters[0] as Chapter);
    change(copy);
    return issuesOf(copy);
  };
  const cloak = (c: Chapter) => {
    const p = c.puzzles.find((x) => x.id === 'p-cloak');
    if (p?.type !== 'deduction') throw new Error('p-cloak');
    return p;
  };

  it('rejects evidence that is not offered', () => {
    expect(broken((c) => (cloak(c).offered = ['clue-cloak-hem']))).toContainEqual(
      expect.stringContaining('is not offered to the player'),
    );
  });

  it('rejects an offered clue that does not exist, and one offered twice', () => {
    expect(broken((c) => cloak(c).offered.push('clue-nope'))).toContainEqual(
      expect.stringContaining("offers unknown clue 'clue-nope'"),
    );
    expect(broken((c) => cloak(c).offered.push('clue-cloak-hem'))).toContainEqual(
      expect.stringContaining('twice'),
    );
  });

  it('rejects a long list of distractors', () => {
    expect(
      broken((c) =>
        cloak(c).offered.push('clue-bend-watchers', 'clue-cistern', 'clue-caravan', 'clue-map'),
      ),
    ).toContainEqual(expect.stringContaining('distractors'));
  });

  it('rejects a goTo that leads nowhere, and a required objective that says nothing', () => {
    const objective = (c: Chapter) => {
      const o = c.quests[0]?.stages[0]?.objectives[0];
      if (!o) throw new Error('no objective');
      return o;
    };
    expect(broken((c) => (objective(c).goTo = ['nobody-here']))).toContainEqual(
      expect.stringContaining("goTo 'nobody-here'"),
    );
    expect(broken((c) => (objective(c).goTo = undefined))).toContainEqual(
      expect.stringContaining('must say where to go'),
    );
  });

  it('rejects a greeting trigger for someone who is not there', () => {
    expect(
      broken((c) => {
        const trigger = c.scenes
          .find((s) => s.id === 'jericho-road')
          ?.triggers.find((t) => t.id === 'eli');
        if (trigger) trigger.greets = 'nobody';
      }),
    ).toContainEqual(expect.stringContaining('greets'));
  });
});
