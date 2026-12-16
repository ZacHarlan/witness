import { expect, test, type Page } from '@playwright/test';
import { zoomFor } from '../src/game/systems/camera';
import {
  createProfile,
  expectScene,
  newGame,
  openApp,
  setFastSettings,
  snap,
  waitForWorld,
} from './support';

/**
 * ZT-4: on a 2560×1200 window indoor scenes are scaled to use the height
 * (no bars above and below the room), and no part of the interface is
 * smaller than on a 1280×720 window; phones and tablets keep their framing.
 */
interface Measure {
  view: { x: number; y: number; w: number; h: number };
  sizes: Record<string, { w: number; h: number; font: number }>;
}

async function measure(page: Page): Promise<Measure> {
  // Let the camera settle after a resize.
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const [x, y, w, h] = (
      document.querySelector<HTMLCanvasElement>('.viewport canvas')?.dataset.view ?? '0,0,0,0'
    )
      .split(',')
      .map(Number);
    const sizes: Record<string, { w: number; h: number; font: number }> = {};
    for (const [name, sel] of Object.entries({
      dialogue: 'section.dialogue',
      text: '.dialogue__text',
      speaker: '.dialogue__speaker',
      portrait: '.dialogue__portrait .portrait',
      continue: 'section.dialogue .button--primary',
      hud: '.hud__status',
      hudButton: '.hud-button',
    })) {
      const e = document.querySelector(sel);
      if (!e) continue;
      const r = e.getBoundingClientRect();
      sizes[name] = { w: r.width, h: r.height, font: parseFloat(getComputedStyle(e).fontSize) };
    }
    return { view: { x: x ?? 0, y: y ?? 0, w: w ?? 0, h: h ?? 0 }, sizes };
  });
}

async function opening(page: Page, chapter: string, place: string): Promise<void> {
  await openApp(page);
  await setFastSettings(page);
  await createProfile(page, 'Ari');
  await newGame(page, chapter);
  await waitForWorld(page);
  await expectScene(page, place);
  await expect(page.locator('section.dialogue')).toBeVisible({ timeout: 30_000 });
}

for (const [chapter, place, rows] of [
  ['The Road to Jericho', 'Aunt Miriam’s house', 11],
  ['A Storm on Galilee', 'Grandmother Shelomit’s house', 10],
] as const)
  test(`${place}: fills the height of a 2560×1200 window, and nothing is smaller than at 1280×720`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await opening(page, chapter, place);
    const small = await measure(page);
    await page.setViewportSize({ width: 2560, height: 1200 });
    const wide = await measure(page);
    await snap(page, `zt4-wide-${rows}`);
    // The whole room, top to bottom, fills the window's height.
    expect(wide.view.y).toBeCloseTo(0, 0);
    expect(wide.view.h).toBeCloseTo(rows * 32, 0);
    for (const [name, s] of Object.entries(small.sizes)) {
      const w = wide.sizes[name];
      expect(w, name).toBeDefined();
      expect(w?.font ?? 0, `${name} type`).toBeGreaterThanOrEqual(s.font);
      expect(w?.w ?? 0, `${name} width`).toBeGreaterThanOrEqual(s.w - 0.5);
      expect(w?.h ?? 0, `${name} height`).toBeGreaterThanOrEqual(s.h - 0.5);
    }
    // And the interface grows with the window.
    expect(wide.sizes.text?.font ?? 0).toBeGreaterThan((small.sizes.text?.font ?? 0) * 1.2);
  });

test('phones, tablets and a 1280×720 window keep the framing they had', async ({ page }) => {
  test.setTimeout(120_000);
  await opening(page, 'The Road to Jericho', 'Aunt Miriam’s house');
  for (const [width, height] of [
    [1280, 720],
    [412, 915],
    [390, 844],
    [820, 1180],
    [1180, 820],
  ] as const) {
    await page.setViewportSize({ width, height });
    const m = await measure(page);
    // The world's zoom is the framing's alone (the room is not raised to fill the height).
    expect(m.view.h, `${width}×${height}`).toBeCloseTo(height / zoomFor(width, height, 'close'), 0);
    // The interface keeps its ordinary size.
    expect(m.sizes.text?.font ?? 0, `${width}×${height}`).toBeLessThanOrEqual(19.6);
  }
});

/**
 * The room as it is actually drawn, measured from the pixels on screen (not
 * from the camera's numbers): the interface is hidden, the page is captured,
 * and every column and row that is mostly not the bar colour (the canvas's
 * background, or black where post-processing darkens it) belongs to the scene.
 */
async function drawnScene(page: Page) {
  await page.waitForTimeout(1500); // the camera settles
  await page.addStyleTag({
    content:
      'body *:not(.viewport):not(.viewport *) { visibility: hidden !important } .viewport, .viewport * { visibility: visible !important }',
  });
  await page.waitForTimeout(300);
  const shot = await page.screenshot();
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d');
    if (!g) throw new Error('no 2D context');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const bar = (i: number) => {
      const [r = 0, gr = 0, b = 0] = [d[i], d[i + 1], d[i + 2]];
      const nearBackground = Math.abs(r - 0x2a) + Math.abs(gr - 0x20) + Math.abs(b - 0x18) <= 30;
      return nearBackground || (r < 16 && gr < 16 && b < 16);
    };
    const cols = new Array<number>(c.width).fill(0);
    const rows = new Array<number>(c.height).fill(0);
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        if (!bar((y * c.width + x) * 4)) {
          cols[x] = (cols[x] ?? 0) + 1;
          rows[y] = (rows[y] ?? 0) + 1;
        }
    const inCol = cols.map((n) => n > c.height / 10);
    const inRow = rows.map((n) => n > c.width / 10);
    const x0 = inCol.indexOf(true);
    const x1 = inCol.lastIndexOf(true) + 1;
    const y0 = inRow.indexOf(true);
    const y1 = inRow.lastIndexOf(true) + 1;
    return {
      width: c.width,
      height: c.height,
      left: x0,
      right: c.width - x1,
      top: y0,
      bottom: c.height - y1,
      heightRatio: (y1 - y0) / c.height,
    };
  }, shot.toString('base64'));
}

for (const [width, height] of [
  [2560, 1200],
  [1920, 1080],
] as const)
  for (const [chapter, place] of [
    ['The Road to Jericho', 'Aunt Miriam’s house'],
    ['A Storm on Galilee', 'Grandmother Shelomit’s house'],
  ] as const)
    test(`${place} at ${width}×${height}: the drawn room fills the height, centred (measured from pixels)`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await opening(page, chapter, place);
      const s = await drawnScene(page);
      // eslint-disable-next-line no-console -- recorded in the test log for the PR
      console.log(`${place} ${width}×${height} drawn`, JSON.stringify(s));
      expect(s.width).toBe(width);
      expect(s.heightRatio).toBeGreaterThanOrEqual(0.99);
      expect(s.top).toBeLessThanOrEqual(1);
      expect(s.bottom).toBeLessThanOrEqual(1);
      expect(Math.abs(s.left - s.right)).toBeLessThanOrEqual(2);
    });
