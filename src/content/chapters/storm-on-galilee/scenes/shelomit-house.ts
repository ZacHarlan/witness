import type { ChapterInput } from '@/domain/chapter';

const home = { type: 'not' as const, condition: { type: 'flag' as const, flag: 'returned' } };

/**
 * Grandmother Shelomit's house in Capernaum (interior). The chapter begins
 * here. The family and the house are fictional (record rec-pl-house).
 */
export const SHELOMIT_HOUSE: ChapterInput['scenes'][number] = {
  id: 'shelomit-house',
  name: 'Grandmother Shelomit’s house',
  kind: 'indoor',
  description:
    'A long, low fisher-family house of black basalt in Capernaum, its roof on two rough stone pillars. Nets hang on the back wall, and Grandmother Shelomit sits mending one on a mat.',
  // Not Aunt Miriam's room (Chapter 1): a longer, lower fisher's house of
  // basalt, its roof carried on two rough basalt pillars, the door in the
  // west end of the south wall, the oven in the far east corner.
  layout: [
    '##################',
    '##################',
    '#jj.....NNN..s.o.#',
    '#j...............#',
    '#b....C....C.....#',
    '#b.........mmm...#',
    '#..........mmm...#',
    '#...tt...........#',
    '#...tt......rr..c#',
    '##DD##############',
  ],
  legend: {
    '#': 'wall',
    '.': 'floor',
    N: 'nets',
    o: 'oven',
    s: 'sacks',
    b: 'basket',
    j: 'jars',
    m: 'mat',
    t: 'table',
    c: 'crate',
    r: 'bedroll',
    C: 'column',
    D: 'door',
  },
  baseTile: 'floor',
  spawns: {
    start: { x: 9, y: 6, facing: 'right' },
    'from-shore': { x: 2, y: 8, facing: 'up' },
  },
  entities: [
    {
      id: 'shelomit',
      kind: 'npc',
      label: 'Grandmother Shelomit',
      characterId: 'shelomit',
      x: 12,
      y: 5,
      facing: 'down',
      pose: 'sit',
      visibleWhen: home,
      interaction: { verb: 'talk', dialogue: 'd-shelomit' },
    },
    {
      id: 'mending',
      kind: 'feature',
      label: 'The net Grandmother is mending',
      sprite: 'net-pile',
      x: 11,
      y: 6,
      solid: false,
      interaction: { verb: 'use', dialogue: 'd-mending' },
    },
    {
      id: 'dried-fish',
      kind: 'feature',
      label: 'Baskets of dried fish',
      sprite: 'none',
      x: 1,
      y: 4,
      interaction: {
        verb: 'examine',
        effects: [
          {
            type: 'showMessage',
            text: 'Small fish, salted and dried, packed in baskets for the winter. The whole house smells of the lake.',
          },
        ],
      },
    },
  ],
  exits: [
    {
      id: 'house-door',
      label: 'the shore',
      x: 2,
      y: 9,
      w: 2,
      h: 1,
      to: { scene: 'capernaum-shore', spawn: 'from-house' },
      requires: { type: 'objectiveDone', quest: 'q-crossing', objective: 'corner' },
      blockedText: 'Grandmother is waiting for you to tie the last knots of her net.',
    },
  ],
  ambience: 'indoor',
  mood: 'home',
  music: 'home',
};
