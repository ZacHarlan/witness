import { describe, expect, it } from 'vitest';
import {
  cameraBounds,
  FILL_MIN_HEIGHT,
  FILL_MIN_WIDTH,
  fillZoom,
  MOMENT_ZOOM,
  momentCentre,
  zoomFor,
} from '@/game/systems/camera';

/**
 * ZT-4: on a large landscape window a room fills the height (no bars above
 * and below it); phones, tablets and an ordinary 1280×720 window keep the
 * framing they had. A turning point brings the view closer, on the person it
 * is about.
 */
const ROOM = 11 * 32; // Aunt Miriam's house, 11 rows
const LONG_ROOM = 10 * 32; // Grandmother Shelomit's house, 10 rows

describe('a room fills a large window', () => {
  it('on 2560×1200 the room fills the height', () => {
    const zoom = zoomFor(2560, 1200, 'close');
    expect(ROOM * zoom).toBeLessThan(1200); // the bars this fixes
    expect(ROOM * fillZoom(zoom, 2560, 1200, ROOM, true)).toBeCloseTo(1200, 5);
    expect(LONG_ROOM * fillZoom(zoom, 2560, 1200, LONG_ROOM, true)).toBeCloseTo(1200, 5);
  });

  it('never zooms out, and never touches outdoor places', () => {
    const zoom = zoomFor(2560, 1200, 'close');
    expect(fillZoom(zoom, 2560, 1200, ROOM, true)).toBeGreaterThanOrEqual(zoom);
    expect(fillZoom(zoom, 2560, 1200, 24 * 32, false)).toBe(zoom);
    expect(fillZoom(zoom, 2560, 1200, 40 * 32, true)).toBe(zoom); // a room taller than the view
  });

  it('keeps 1280×720, phones and tablets exactly as they were', () => {
    for (const [w, h] of [
      [1280, 720],
      [1366, 768],
      [412, 915], // Pixel 7
      [915, 412],
      [390, 844],
      [820, 1180], // tablet portrait
      [1180, 820], // tablet landscape
      [1024, 768],
      [1366, 1024], // 12.9" tablet landscape
      [1024, 1366],
      [1440, 900],
    ] as const)
      for (const framing of ['close', 'standard'] as const) {
        const zoom = zoomFor(w, h, framing);
        expect(fillZoom(zoom, w, h, ROOM, true), `${w}×${h} ${framing}`).toBe(zoom);
        expect(fillZoom(zoom, w, h, LONG_ROOM, true), `${w}×${h} ${framing}`).toBe(zoom);
      }
  });
});

describe('where the fill starts (1600×1000 CSS px, landscape, indoors)', () => {
  // A room short enough to leave bars at every size below, so each case is
  // decided by the window and the place alone, never by the room's height.
  const SHORT = 7 * 32;
  const fills = (w: number, h: number, indoor = true) => {
    const zoom = zoomFor(w, h, 'close');
    expect(SHORT * zoom, `${w}×${h}: the room leaves bars`).toBeLessThan(h);
    return fillZoom(zoom, w, h, SHORT, indoor) !== zoom;
  };

  it('is exactly 1600×1000', () => {
    expect([FILL_MIN_WIDTH, FILL_MIN_HEIGHT]).toEqual([1600, 1000]);
    expect(fills(1600, 1000)).toBe(true);
    expect(fillZoom(zoomFor(1600, 1000, 'close'), 1600, 1000, SHORT, true)).toBeCloseTo(
      1000 / SHORT,
      9,
    );
  });

  it('not one pixel narrower or shorter', () => {
    expect(fills(1599, 1000)).toBe(false);
    expect(fills(1600, 999)).toBe(false);
    // Nor anything between the old laptop sizes and the threshold.
    expect(fills(1400, 1000)).toBe(false);
    expect(fills(1600, 800)).toBe(false);
  });

  it('not in a portrait window, however large', () => {
    expect(fills(1600, 2000)).toBe(false);
    expect(fills(2000, 2560)).toBe(false);
    expect(fills(2000, 2000)).toBe(true); // square counts as landscape
  });

  it('not outdoors, even where a room would fill', () => {
    expect(fills(2560, 1200, false)).toBe(false);
    expect(fills(1600, 1000, false)).toBe(false);
    expect(fills(2560, 1200, true)).toBe(true);
  });
});

/**
 * Where a room lands on screen (CSS px) at a window size: the zoom the scene
 * uses (zoomFor, then fillZoom) and the camera bounds that centre a small map.
 * The camera centres on the player, then is held inside the bounds.
 */
function sceneOnScreen(w: number, h: number, mapW: number, mapH: number) {
  const zoom = fillZoom(zoomFor(w, h, 'close'), w, h, mapH, true);
  const viewW = w / zoom;
  const viewH = h / zoom;
  const b = cameraBounds(mapW, mapH, viewW, viewH);
  // Whatever the player's position, the view's left/top edge is clamped into the bounds.
  const left = (x: number) => Math.min(Math.max(x - viewW / 2, b.x), b.x + b.width - viewW);
  const top = (y: number) => Math.min(Math.max(y - viewH / 2, b.y), b.y + b.height - viewH);
  return [0, mapW / 2, mapW].map((px) => {
    const vx = left(px);
    const vy = top(mapH / 2);
    const x0 = Math.max(0, (0 - vx) * zoom);
    const x1 = Math.min(w, (mapW - vx) * zoom);
    const y0 = Math.max(0, (0 - vy) * zoom);
    const y1 = Math.min(h, (mapH - vy) * zoom);
    return { left: x0, right: w - x1, top: y0, bottom: h - y1, height: y1 - y0 };
  });
}

describe('on a large window the room fills the height, centred', () => {
  const ROOMS = { miriam: [16 * 32, 11 * 32], shelomit: [18 * 32, 10 * 32] } as const;
  for (const [w, h] of [
    [2560, 1200],
    [1920, 1080],
    [2200, 1150],
    [2560, 1440],
    [1600, 1000],
  ] as const)
    for (const [name, [mapW, mapH]] of Object.entries(ROOMS))
      it(`${name} at ${w}×${h}`, () => {
        for (const s of sceneOnScreen(w, h, mapW, mapH)) {
          expect(s.height / h).toBeGreaterThanOrEqual(0.99);
          expect(s.top).toBeLessThanOrEqual(1);
          expect(s.bottom).toBeLessThanOrEqual(1);
          expect(Math.abs(s.left - s.right)).toBeLessThanOrEqual(2);
        }
      });

  it('a map shorter than the view (ultra-wide, short window) is centred top to bottom', () => {
    // A 512×200 map in a 1200×300 view (world units): bars on all four sides.
    expect(cameraBounds(512, 200, 1200, 300)).toEqual({
      x: -344,
      y: -50,
      width: 1200,
      height: 300,
    });
    // Shorter only: centred vertically, scrolled horizontally.
    expect(cameraBounds(1536, 200, 427, 240)).toEqual({ x: 0, y: -20, width: 1536, height: 240 });
  });

  it('a map taller than the view scrolls top to bottom within its own edges', () => {
    // Taller only: scrolled vertically, centred horizontally.
    expect(cameraBounds(512, 1024, 751, 352)).toEqual({
      x: -119.5,
      y: 0,
      width: 751,
      height: 1024,
    });
    // Taller and wider.
    expect(cameraBounds(2000, 1500, 600, 400)).toEqual({ x: 0, y: 0, width: 2000, height: 1500 });
  });

  it('a map wider or taller than the view scrolls within its own edges (no bars)', () => {
    expect(cameraBounds(1536, 1024, 427, 240)).toEqual({ x: 0, y: 0, width: 1536, height: 1024 });
    expect(cameraBounds(512, 352, 751, 352)).toEqual({ x: -119.5, y: 0, width: 751, height: 352 });
  });
});

describe('a turning point', () => {
  it('comes closer, centred on the person it is about, above the larger box', () => {
    expect(MOMENT_ZOOM).toBeGreaterThan(1);
    const c = momentCentre({ x: 100, y: 200 }, 200, 0.45);
    expect(c.x).toBe(100);
    expect(c.y).toBeGreaterThan(200);
  });
});
