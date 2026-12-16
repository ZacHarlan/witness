import type { Player } from './harness';

/**
 * Care for the injured traveler, step by step, as a player does since ZT-4:
 * wash, bind, soothe, cover, lift (and wait for the caravan), using what was
 * packed. `bandage` is the choice between Rivka's linen and your tunic (asked
 * only when you packed her linen and no strips of your own); `cloak` whether
 * to give your spare cloak (asked only when you packed it). Stops at any
 * other choice (Malik's question) and when the conversation ends.
 */
export async function careForMenashe(
  p: Player,
  picks: { bandage?: 'cut' | 'tunic'; cloak?: 'give' | 'keep' } = {},
): Promise<void> {
  const steps = [
    'wash',
    'bind-linen',
    'bind-satchel',
    'bind-tunic',
    'soothe-oil',
    'soothe-none',
    'cover-shade',
    'lift-walk',
    'wait-caravan',
    'lift-donkey',
  ];
  for (let i = 0; i < 20; i++) {
    await p.advance();
    const view = p.dialogueView;
    if (view?.dialogueId !== 'd-menashe-road') return;
    const open = view.choices.filter((c) => c.available).map((c) => c.id);
    const pick =
      open.find((id) => steps.includes(id)) ??
      open.find((id) => id === picks.bandage || id === picks.cloak);
    if (!pick) return;
    await p.choose(pick);
  }
}
