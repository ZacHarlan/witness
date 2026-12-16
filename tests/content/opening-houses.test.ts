import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chapterSource } from '@/content';
import { findPath, approachTiles, blockedFn } from '@/domain/navigation';
import { parseLayout } from '@/domain/world';

/**
 * ZT-4: Chapter 2 opens in Grandmother Shelomit's house, which must be
 * visibly a different room from Aunt Miriam's in Chapter 1 (it was the same
 * room with a different floor): another shape, another door, other things in
 * it, and art rendered from that layout.
 */
const ROOT = join(__dirname, '..', '..');

async function houses() {
  const jericho = await chapterSource.load('road-to-jericho');
  const storm = await chapterSource.load('storm-on-galilee');
  const miriam = jericho.scenes.find((s) => s.id === 'miriam-house');
  const shelomit = storm.scenes.find((s) => s.id === 'shelomit-house');
  if (!miriam || !shelomit) throw new Error('missing a house');
  return { miriam, shelomit };
}

const kinds = (scene: { layout: string[]; legend: Record<string, string> }) =>
  new Set(
    scene.layout
      .join('')
      .split('')
      .map((ch) => scene.legend[ch]),
  );

describe('the two opening houses are different rooms', () => {
  it('another shape, another door, and the oven in another corner', async () => {
    const { miriam, shelomit } = await houses();
    const a = parseLayout(miriam);
    const b = parseLayout(shelomit);
    expect(`${b.width}×${b.height}`).not.toBe(`${a.width}×${a.height}`);
    const door = (s: typeof miriam) => s.exits.find((e) => e.id === 'house-door');
    expect(door(shelomit)?.x).not.toBe(door(miriam)?.x);
    const oven = (s: typeof miriam) =>
      s.layout.findIndex((row) => row.includes('o')) * 100 +
      (s.layout.find((row) => row.includes('o'))?.indexOf('o') ?? -1);
    expect(oven(shelomit)).not.toBe(oven(miriam));
  });

  it('other furnishings: a fisher’s house on basalt pillars, not a healer’s room with a loom and rug', async () => {
    const { miriam, shelomit } = await houses();
    const a = kinds(miriam);
    const b = kinds(shelomit);
    expect(b.has('column')).toBe(true);
    expect(b.has('nets')).toBe(true);
    expect(a.has('column')).toBe(false);
    expect(b.has('loom')).toBe(false);
    expect(b.has('rug')).toBe(false);
  });

  it('Grandmother, her net, the fish baskets and the door can all be reached from where you start', async () => {
    const { shelomit } = await houses();
    const grid = parseLayout(shelomit);
    const blocked = blockedFn(
      grid,
      shelomit.entities.filter((e) => e.solid).map((e) => ({ x: e.x, y: e.y })),
    );
    for (const [id, spawn] of Object.entries(shelomit.spawns))
      for (const e of [...shelomit.entities, ...shelomit.exits]) {
        const at = { x: e.x, y: e.y };
        const path = findPath(
          { x: spawn.x, y: spawn.y },
          approachTiles(at, true, blocked),
          blocked,
        );
        expect(path, `${e.id} from ${id}`).not.toBeNull();
      }
  });

  it('its art was rendered from this layout (its own size, and its pillars)', async () => {
    const { shelomit } = await houses();
    const grid = parseLayout(shelomit);
    const manifest = JSON.parse(
      readFileSync(join(ROOT, 'public', 'art', 'shelomit-house', 'manifest.json'), 'utf8'),
    ) as {
      tiles: { w: number; h: number };
      variants: Record<string, { sprites: Array<{ id: string }> }>;
    };
    expect(manifest.tiles).toEqual({ w: grid.width, h: grid.height });
    for (const variant of Object.values(manifest.variants)) {
      const ids = variant.sprites.map((s) => s.id);
      expect(ids).toEqual(expect.arrayContaining(['pillar-6-4', 'pillar-11-4']));
    }
  });
});
