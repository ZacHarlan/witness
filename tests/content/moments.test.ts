import { describe, expect, it } from 'vitest';
import { chapterSource } from '@/content';
import manifest from '@/features/portraits/portrait-manifest.json';

/**
 * A turning point (`moment` on a dialogue line, ZT-4) shows the
 * conversation's character larger, with the moment's face: the conversation
 * must have a character, and that face must be rendered.
 */
const rendered = manifest as Record<string, { expressions?: string[] }>;

describe('turning points', () => {
  it('each shows a character whose face for the moment is rendered', async () => {
    const found: string[] = [];
    for (const { id } of chapterSource.list()) {
      const chapter = await chapterSource.load(id);
      for (const dialogue of chapter.dialogues)
        for (const node of dialogue.nodes) {
          if (!node.moment) continue;
          const where = `${id}/${dialogue.id}/${node.id}`;
          found.push(where);
          const subject = dialogue.characterId;
          expect(subject, `${where}: the conversation names its character`).toBeDefined();
          if (!subject) continue;
          expect(
            chapter.characters.some((c) => c.id === subject),
            where,
          ).toBe(true);
          const face = node.moment.expression;
          if (face !== 'neutral')
            expect(rendered[subject]?.expressions ?? [], `${where}: ${subject} ${face}`).toContain(
              face,
            );
        }
    }
    // Chapter 1's traveler decision is the first.
    expect(found).toContain('road-to-jericho/d-menashe-road/decide');
  });
});
