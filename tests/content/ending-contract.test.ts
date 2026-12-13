import { describe, expect, it } from 'vitest';
import { JOURNEY_TO_BETHLEHEM } from '@/content/chapters/journey-to-bethlehem';
import { LETTER_FROM_PAUL } from '@/content/chapters/letter-from-paul';
import { ROAD_TO_JERICHO } from '@/content/chapters/road-to-jericho';
import { STORM_ON_GALILEE } from '@/content/chapters/storm-on-galilee';
import { chapterSource } from '@/content';
import { buildChapterSummary } from '@/domain/chapter-summary';
import { isPutToPlayer } from '@/domain/decisions';
import { createInitialState } from '@/domain/state/game-state';
import { loadChapter } from '../support/harness';

/**
 * The ending contract the engine's chapter ending relies on (docs/chapter-authoring-guide.md §9):
 * the passage opens with its Scripture text, every choice names the options it did
 * not take, and a choice can be tried again wherever the game puts it to the player.
 */
const CHAPTERS = [ROAD_TO_JERICHO, STORM_ON_GALILEE, JOURNEY_TO_BETHLEHEM, LETTER_FROM_PAUL].map(
  (input) => loadChapter(input),
);

describe.each(CHAPTERS.map((c) => [c.id, c] as const))('ending contract: %s', (_id, chapter) => {
  it('opens the Scripture Connection with the passage: its first section holds Scripture text', () => {
    const first = chapter.scriptureConnection.sections[0];
    const kinds = (first?.recordIds ?? []).map(
      (id) => chapter.records.find((r) => r.id === id)?.kind,
    );
    expect(kinds).toContain('scripture');
  });

  it('puts every choice that had other options where the engine can keep the moment to try it again', () => {
    // A choice with a single option is a fact that was recorded (a favour asked, a cloak
    // given), and has no other option to name; the others are all decisions.
    for (const choice of chapter.choices.filter((c) => c.options.length > 1))
      expect(isPutToPlayer(chapter, choice.id), `${choice.id} is never put to the player`).toBe(
        true,
      );
  });

  it('shows no score, rank, grade or best ending in the summary', () => {
    const state = createInitialState({
      chapterId: chapter.id,
      sceneId: chapter.start.scene,
      spawn: { x: 0, y: 0, facing: 'down' },
    });
    const summary = buildChapterSummary(chapter, state);
    expect(JSON.stringify(summary)).not.toMatch(/\b(score|rank|grade|best ending|points)\b/i);
    for (const choice of chapter.choices)
      expect(JSON.stringify(choice)).not.toMatch(/\b(best|correct|wrong|score|points)\b/i);
  });
});

describe('the chapter registry', () => {
  it('numbers the chapters in the order they are played, each available, so a next chapter is found', () => {
    const list = chapterSource.list();
    expect(list.map((c) => c.number)).toEqual([...list.map((c) => c.number)].sort((a, b) => a - b));
    expect(list.filter((c) => c.available).map((c) => c.id)).toEqual(CHAPTERS.map((c) => c.id));
  });
});
