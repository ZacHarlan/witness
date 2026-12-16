import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  choose,
  createProfile,
  endDialogue,
  goTo,
  newGame,
  openApp,
  waitForWorld,
} from './support';

/**
 * ZT-10: a save made just before the tab goes away must still be there. The
 * first page is given a database whose writes to `saves` never finish (so the
 * asynchronous write cannot save the day, as on a real hard unload); only the
 * synchronous journal written on pagehide can. A second page then opens the
 * app and must offer the run to continue.
 */
async function playThenLeave(
  context: BrowserContext,
  leave: (page: Page) => Promise<void>,
): Promise<Page> {
  const first = await context.newPage();
  await first.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
      // A thenable that never settles: the write is begun and never lands.
      if (this.name === 'saves') return { then: () => undefined } as unknown as IDBRequest;
      return put.apply(this, args as Parameters<typeof put>);
    };
  });
  await openApp(first);
  await createProfile(first, 'Unload');
  await newGame(first);
  await waitForWorld(first);
  await choose(first, 'Of course. What do I need to know?');
  await choose(first, 'I’ll head to the market.');
  await endDialogue(first);
  // The save-worthy action: moving to a new place asks for an autosave...
  await goTo(first, 'Go to the market');
  await expect(first.locator('.hud__scene')).toHaveText('The lower market, Jerusalem', {
    timeout: 15_000,
  });
  // ...and the tab goes away straight after, before that save can finish.
  await leave(first);
  const second = await context.newPage();
  await openApp(second);
  return second;
}

async function expectContinue(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: /^Unload/ }).click();
  // The last action (the market) is what Continue offers, not the opening place.
  await expect(page.getByRole('button', { name: /^Continue/ })).toContainText(
    'The lower market, Jerusalem',
  );
}

test('the run is there after leaving the page by navigation', async ({ context }) => {
  const page = await playThenLeave(context, (p) => p.goto('about:blank').then(() => undefined));
  await expectContinue(page);
});

test('the run is there after the tab is closed', async ({ context }) => {
  const page = await playThenLeave(context, (p) => p.close());
  await expectContinue(page);
});
