import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { pageNavigation } from '@/app/stale-build';
import { ChapterLoadError } from '@/content';
import { expectNoAxeViolations, makeServices, renderWithServices } from './helpers';

async function startNewGame(): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Play' }));
  await user.type(screen.getByRole('textbox', { name: 'Nickname' }), 'Ari');
  await user.click(screen.getByRole('button', { name: 'Create and continue' }));
  await screen.findByRole('heading', { name: 'Chapters' });
  await user.click(screen.getAllByRole('button', { name: 'New game' })[0] as HTMLElement);
}

describe('starting a chapter after a deploy', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('reloads into the new build instead of saying the chapter could not start', async () => {
    const replace = vi.spyOn(pageNavigation, 'replace').mockImplementation(() => undefined);
    const services = await makeServices();
    vi.spyOn(services.chapters, 'load').mockRejectedValue(
      new TypeError(
        'Failed to fetch dynamically imported module: http://localhost/assets/road-to-jericho-old.js',
      ),
    );
    await renderWithServices(<App services={services} />, services);
    await startNewGame();
    await waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(replace.mock.calls[0]?.[0]).toContain('reloaded=1');
    expect(screen.queryByRole('heading', { name: 'Couldn’t start' })).toBeNull();
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();
    replace.mockRestore();
  });

  it('after that reload still failed, offers Reload and never “Couldn’t start”', async () => {
    window.history.replaceState(null, '', '/?reloaded=1');
    const replace = vi.spyOn(pageNavigation, 'replace').mockImplementation(() => undefined);
    const reload = vi.spyOn(pageNavigation, 'reload').mockImplementation(() => undefined);
    const services = await makeServices();
    const applyUpdate = vi.fn(async () => undefined);
    vi.spyOn(services.chapters, 'load').mockRejectedValue(
      new TypeError('error loading dynamically imported module: /assets/road-to-jericho-old.js'),
    );
    const { container } = await renderWithServices(
      <App services={{ ...services, applyUpdate }} />,
      { ...services, applyUpdate },
    );
    await startNewGame();
    const heading = await screen.findByRole('heading', { name: 'A new version is ready' });
    expect(heading).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Couldn’t start' })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(applyUpdate).toHaveBeenCalledOnce());
    expect(reload).toHaveBeenCalledOnce();
    await expectNoAxeViolations(container);
    replace.mockRestore();
    reload.mockRestore();
  });

  it('still says “Couldn’t start” when the chapter itself is broken', async () => {
    const replace = vi.spyOn(pageNavigation, 'replace').mockImplementation(() => undefined);
    const services = await makeServices();
    vi.spyOn(services.chapters, 'load').mockRejectedValue(
      new ChapterLoadError('Chapter content failed integrity validation', ['scene: missing']),
    );
    await renderWithServices(<App services={services} />, services);
    await startNewGame();
    expect(await screen.findByRole('heading', { name: 'Couldn’t start' })).toBeVisible();
    expect(screen.getByText(/This chapter could not be loaded/)).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'A new version is ready' })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });
});
