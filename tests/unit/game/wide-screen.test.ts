import { describe, expect, it } from 'vitest';
import {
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

describe('a turning point', () => {
  it('comes closer, centred on the person it is about, above the larger box', () => {
    expect(MOMENT_ZOOM).toBeGreaterThan(1);
    const c = momentCentre({ x: 100, y: 200 }, 200, 0.45);
    expect(c.x).toBe(100);
    expect(c.y).toBeGreaterThan(200);
  });
});
