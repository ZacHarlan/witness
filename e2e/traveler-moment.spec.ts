import { expect, test, type Page } from '@playwright/test';
import {
  choose,
  continueDialogue,
  createProfile,
  endDialogue,
  expectScene,
  goTo,
  newGame,
  openApp,
  setFastSettings,
  snap,
  timeLimit,
  waitForWorld,
} from './support';

/**
 * ZT-4: the traveler decision, played in the browser. At the decision
 * Menashe's portrait and the choice are larger than on an ordinary line and
 * the world holds still on him; tending him, the player performs each step
 * (wash, bind, soothe, cover, lift) with what was packed, and a step whose
 * thing was left at home is shown unavailable, with the reason.
 */
const box = (page: Page) => page.locator('section.dialogue');

async function toTheInjuredMan(page: Page): Promise<void> {
  await openApp(page);
  await setFastSettings(page);
  await createProfile(page, 'Ari');
  await newGame(page);
  await waitForWorld(page);
  await choose(page, 'Of course. What do I need to know?');
  await choose(page, 'I’ll head to the market.');
  await endDialogue(page);
  await goTo(page, 'Go to the market');
  await goTo(page, 'Talk to Old Shimon');
  for (const line of [
    'I’m going down to Jericho. Any advice?',
    'Is there any water on the way?',
    'That could save a lot of weight in my satchel.',
    'Goodbye, Shimon.',
  ])
    await choose(page, line);
  await endDialogue(page);
  await goTo(page, 'Talk to Hadassah the weaver');
  for (const line of ['Aunt Miriam sent me for Rivka’s linen.', 'I’ll keep it safe.', 'Goodbye.'])
    await choose(page, line);
  await endDialogue(page);
  await goTo(page, 'Go to Aunt Miriam’s house');
  await goTo(page, 'Use Travel satchel');
  const satchel = page.getByRole('dialog', { name: 'Pack the Satchel' });
  // Water and a spare cloak; no linen strips of your own, no oil.
  await satchel.getByRole('button', { name: 'Pack one Water skin' }).click();
  await satchel.getByRole('button', { name: 'Pack one Spare cloak' }).click();
  await satchel.getByRole('button', { name: 'Finish packing' }).click();
  await satchel.getByRole('button', { name: 'Continue' }).click();
  await goTo(page, 'Go to the market');
  await goTo(page, /Go to the east gate/);
  await expectScene(page, 'The road down to Jericho');
  await goTo(page, 'Use The crossroads — choose a route');
  await continueDialogue(page);
  await endDialogue(page);
  const route = page.getByRole('dialog', { name: 'Which Way Down?' });
  await route.getByLabel(/The shepherds’ ridge path/).check();
  await route.getByLabel(/A cistern on the ridge/).check();
  await route.getByLabel(/Watchers at the bend/).check();
  await route.getByRole('button', { name: 'Present my reasoning' }).click();
  await route.getByRole('button', { name: 'Continue' }).click();
  await goTo(page, 'Use Stone cistern'); // refill the water skin drunk on the climb
  await goTo(page, 'Examine Broken jar');
  await endDialogue(page);
  await goTo(page, 'Examine Many footprints');
  await goTo(page, 'Examine Drag marks');
  await choose(page, 'Think it through now.');
  await endDialogue(page);
  const scene = page.getByRole('dialog', { name: 'What Happened Here?' });
  const earlier = (text: string) => scene.getByRole('button', { name: `Move earlier: ${text}` });
  await earlier('The traveler walked down from the bend alone.').click();
  await earlier('The traveler walked down from the bend alone.').click();
  for (let i = 0; i < 3; i++)
    await earlier('Several people came down from the rocks and stopped him.').click();
  await earlier('The robbers went away north, up the gully.').click();
  await scene.getByRole('button', { name: 'Check the order' }).click();
  await scene.getByLabel(/They most likely left hours ago/).check();
  await scene.getByRole('button', { name: 'Decide' }).click();
  await scene.getByRole('button', { name: 'Continue' }).click();
  await goTo(page, 'Talk to The injured traveler');
}

/** The step's choice is offered; a reason, if given, is shown for an unavailable one. */
async function step(page: Page, pick: string | RegExp, unavailable?: [RegExp, string]) {
  await box(page).waitFor();
  await continueDialogue(page);
  if (unavailable) {
    const off = box(page).locator('.choice--unavailable').filter({ hasText: unavailable[0] });
    await expect(off).toHaveAttribute('aria-disabled', 'true');
    await expect(
      box(page).locator('.choice__why').filter({ hasText: unavailable[1] }),
    ).toBeVisible();
  }
  await box(page).locator('.choice:not(.choice--unavailable)').filter({ hasText: pick }).click();
}

test('the traveler decision is shown larger, holds the world still, and the care is played step by step', async ({
  page,
}) => {
  test.setTimeout(timeLimit(240_000));
  await toTheInjuredMan(page);

  // An ordinary line of his first.
  await expect(box(page).locator('.dialogue__speaker')).toBeVisible();
  for (let i = 0; i < 10; i++) {
    if ((await box(page).locator('.dialogue__speaker').textContent())?.includes('Menashe')) break;
    await box(page).getByRole('button', { name: 'Continue' }).click();
  }
  const ordinary = await box(page).locator('.portrait').first().boundingBox();
  const ordinaryText = await box(page)
    .locator('.dialogue__text')
    .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  await expect(page.locator('.viewport canvas')).not.toHaveAttribute('data-moment', 'true');

  // The decision.
  await continueDialogue(page);
  await expect(box(page)).toHaveAttribute('data-moment', 'true');
  await expect(box(page).locator('.dialogue__subject')).toHaveText('Menashe');
  await expect(box(page).locator('img.portrait')).toHaveAttribute('data-portrait', 'menashe');
  const large = await box(page).locator('.portrait').first().boundingBox();
  expect(large?.width ?? 0).toBeGreaterThan((ordinary?.width ?? 0) * 1.3);
  const choiceText = await box(page)
    .locator('.choice')
    .first()
    .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(choiceText).toBeGreaterThan(ordinaryText);
  // The world holds still on him: the camera's view comes closer, on Menashe.
  const canvas = page.locator('.viewport canvas');
  await expect(canvas).toHaveAttribute('data-moment', 'true');
  // The whole decision fits its box at 1280×720 (no scrolling to find an option).
  const fits = await box(page).evaluate((e) => {
    const main = e.querySelector<HTMLElement>('.dialogue__main');
    return (
      e.scrollHeight <= e.clientHeight + 1 && !!main && main.scrollHeight <= main.clientHeight + 1
    );
  });
  expect(fits).toBe(true);
  await snap(page, 'zt4-decision');

  // Tend him: each step performed with what was packed.
  await step(page, /Clean and bind his wounds/);
  await expect(canvas).not.toHaveAttribute('data-moment', 'true');
  await step(page, 'Wash the cut with water from your skin.');
  await step(page, 'Look in your satchel for something else to bind them.', [
    /Bind them with the linen strips you packed/,
    'You didn’t pack any linen strips.',
  ]);
  await snap(page, 'zt4-bind');
  await step(page, 'Cut a strip from Rivka’s linen.');
  await step(page, 'Leave the cut as it is.', [
    /Pour a little of your olive oil/,
    'You didn’t pack any oil.',
  ]);
  await step(page, 'Give him your cloak.');
  await step(page, 'Help him to his feet and take his weight on your shoulder.');
  await endDialogue(page);
  await expectScene(page, 'Jericho, the city of palm trees');
});
