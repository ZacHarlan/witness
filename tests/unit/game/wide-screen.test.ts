import { describe, expect, it } from 'vitest';
import { fillZoom, MOMENT_ZOOM, momentCentre, zoomFor } from '@/game/systems/camera';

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

describe('a turning point', () => {
  it('comes closer, centred on the person it is about, above the larger box', () => {
    expect(MOMENT_ZOOM).toBeGreaterThan(1);
    const c = momentCentre({ x: 100, y: 200 }, 200, 0.45);
    expect(c.x).toBe(100);
    expect(c.y).toBeGreaterThan(200);
  });
});
