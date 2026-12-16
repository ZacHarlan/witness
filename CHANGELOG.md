# Changelog

Witness follows [semantic versioning](https://semver.org/). Before 1.0, a minor version adds player-facing features and a patch fixes things. 1.0 comes when the owner has approved all the chapters' content. The version shows on the title screen (`package.json`).

## Unreleased
- Chapter 1: the traveler decision is played, not read (ZT-4). At the decision Menashe's portrait and the options are larger than on an ordinary line and the world holds still on him; tending him, you wash, bind, soothe, cover and lift him yourself with what you packed, and a step whose thing you left at home is shown unavailable, with the reason. What each option leads to is unchanged.
- On a large, tall window (2560×1200, for example) rooms fill the height instead of sitting between bars, and the menus, HUD and conversation grow with the window; phones, tablets and ordinary windows are as they were (ZT-4).
- Chapter 2: Grandmother Shelomit's house is its own room, no longer Chapter 1's with a different floor: longer and lower, its roof on two basalt pillars, the door and the oven moved, a fisher's back wall (ZT-4).
- Closing or leaving the tab right after something that saves (a choice, a solved puzzle, a quest step) no longer loses it: the latest save is also written synchronously to a small journal on pagehide and put back into the saves on the next start (ZT-10).
- The "Go to…" list no longer gives the story away: it offers only people, things and exits you have seen or been pointed to, walks you there and then does what you would do, and a walk a conversation interrupts carries on (ZT-3).
- Deduction puzzles show only the clues that bear on their question, with no Reliable/Questionable label before you solve them; the journal keeps the label back too (ZT-3).
- Chapter 1: the packing puzzle no longer hints at the twist; the how-to-play text names the floating stick (ZT-3).
- Chapter 1: arriving in Jericho after dark without a lamp now keeps you from Rivka until you have rested at the inn, and no text claims a lamp you do not carry (ZT-1).
- The chapter ending leads with your story (ZT-2): the Scripture Connection opens on the passage and "Your journey and the story", and the summary on your journey, your choices and what followed; everything else stays in the page, closed, until you open it.
- A "Next chapter" button on the summary starts the following chapter, the way New game does (teaser included).
- Each choice in the summary names the other options there were (no ranking), and "Try this moment again" replays the chapter from that choice in its own save slot; your finished game is never overwritten. Save format version 3 (older saves load as before; their choices have no replay).

## 0.9.0 — 2026-10-01
- Realistic people in the world: every character rebuilt on a MakeHuman body that matches their portrait, with simulated linen and wool clothes and a real gait (#23).
- Art polish: sharper phone art, the lake sails' moon shadows, a portrait pass (skin texture, distinct veils, shaped hair) and the Laodicea dye works (#21).
- The teaser film re-rendered: shot 7 in focus, a detailed city, rock doves, cliffs, clouds and fired clay (#22).
- Pylance analyses only the art tools (#17).

## 0.8.0 — 2026-09-30
- Longer chapters: new errands, side quests, people, puzzles and conversations in all four chapters (20–30+ minutes each for a player who explores) (#18, #19).
- New story text stays in review until the owner approves it.

## 0.7.0 — 2026-09-30
- Six new puzzle types, so each later chapter has its own: trim and netting (Galilee), logic grid and floor plan (Bethlehem), map and dyeing (Colossae) (#16).

## 0.6.1 — 2026-09-30
- New versions install themselves outside a chapter (#14).
- The chapter ending and title screen no longer name only Chapter 1 (#15).

## 0.6.0 — 2026-09-28
- A 57-second animated teaser film before Chapter 1, replayable from chapter select (#12).
- Pick a reply with the arrow keys and Space (#13).

## 0.5.1 — 2026-09-27
- Hawk shadows fly head first; the measuring puzzle says where the water goes (#11).

## 0.5.0 — 2026-09-27
- Portraits show glad, worried, sad, angry, surprised and afraid faces to match each line (#10).

## 0.4.1 — 2026-09-27
- Hovering a dialogue choice no longer brings up a scrollbar (#9).

## 0.4.0 — 2026-09-27
- New versions reach players already in a game: Save and update in the pause menu (#7).
- Portraits rebuilt on an anatomical head model (#8).

## 0.3.1 — 2026-09-26
- Phone texture memory, art polish, and people's shadows indoors (#6).

## 0.3.0 — 2026-09-26
- The World English Bible text is shown (#5).

## 0.2.0 — 2026-09-26
- Chapters 2–4, pre-rendered 3D art for every place, realistic portraits, and an engine graphics upgrade (#4).

## 0.1.0 — 2026-09-26
- The first vertical slice: Chapter 1, The Road to Jericho, with the pre-rendered market (#1).
