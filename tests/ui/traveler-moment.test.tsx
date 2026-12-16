import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DialogueOverlay } from '@/features/dialogue/DialogueOverlay';
import { expectNoAxeViolations, makeRuntime, makeServices, renderWithServices } from './helpers';

/**
 * ZT-4: at the traveler decision the person it is about (Menashe) is shown
 * larger than on an ordinary line, named under his portrait, and the choice
 * is in larger type; an ordinary line keeps the ordinary box.
 */
async function open(nodeId: string) {
  const { runtime, harness } = await makeRuntime();
  const services = await makeServices();
  await services.settings.update({ dialogueSpeed: 'instant' });
  act(() => {
    harness.dialogue.end(); // the chapter's opening line
    if (!harness.dialogue.resumeAt('d-menashe-road', nodeId)) throw new Error(nodeId);
  });
  const result = await renderWithServices(<DialogueOverlay runtime={runtime} />, services);
  return { ...result, harness };
}

const portrait = () => document.querySelector<HTMLImageElement>('.dialogue__portrait img.portrait');

describe('the traveler decision is shown as the moment it is', () => {
  it('shows Menashe, larger than on an ordinary line, with the decision in its own box', async () => {
    const { container } = await open('decide');
    const box = container.querySelector('section.dialogue');
    expect(box).toHaveClass('dialogue--moment');
    expect(box).toHaveAttribute('data-moment', 'true');
    // The line is narration, but the face is the man the decision is about.
    expect(portrait()?.dataset.portrait).toBe('menashe');
    expect(portrait()?.dataset.expression).toBe('worried');
    expect(Number(portrait()?.getAttribute('width'))).toBe(168);
    expect(portrait()?.getAttribute('sizes')).toContain('216px');
    expect(container.querySelector('.dialogue__subject')).toHaveTextContent('Menashe');
    expect(screen.getAllByRole('button', { name: /Clean and bind his wounds/ })).toHaveLength(1);
    await expectNoAxeViolations(container);
  });

  it('keeps an ordinary line of his in the ordinary box', async () => {
    const { container } = await open('q3');
    const box = container.querySelector('section.dialogue');
    expect(box).not.toHaveClass('dialogue--moment');
    expect(box).not.toHaveAttribute('data-moment');
    expect(portrait()?.dataset.portrait).toBe('menashe');
    expect(Number(portrait()?.getAttribute('width'))).toBe(104);
    expect(container.querySelector('.dialogue__subject')).toBeNull();
  });

  it('shows a care step whose thing was not packed as unavailable, with the reason', async () => {
    const { container } = await open('bind');
    const linen = screen.getByRole('button', {
      name: /Bind them with the linen strips you packed/,
    });
    expect(linen).toHaveAttribute('aria-disabled', 'true');
    expect(
      container.querySelector(`#${linen.getAttribute('aria-describedby') ?? ''}`),
    ).toHaveTextContent('You didn’t pack any linen strips.');
    await expectNoAxeViolations(container);
  });
});
