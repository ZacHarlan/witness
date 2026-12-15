import { replayFrom } from '@/domain/decisions';
import type { Chapter } from '@/domain/chapter';
import type { PlayerProfile } from '@/domain/profile';
import { CURRENT_SAVE_VERSION, type SaveGame } from '@/domain/save';
import type { DecisionResume } from '@/domain/state/game-state';
import type { GameRuntime } from './game-runtime';
import type { AppServices } from './services';

/** Leave a finished (or any) run: its last autosave is written before anything else starts. */
export async function leaveRun(
  services: AppServices,
  runtime: GameRuntime,
): Promise<PlayerProfile> {
  runtime.dispose();
  await runtime.autosaver.settled();
  const profiles = await services.profiles.list();
  return profiles.find((p) => p.id === runtime.profile.id) ?? runtime.profile;
}

export interface ReplayStart {
  profile: PlayerProfile;
  chapter: Chapter;
  restored: { save: SaveGame; fromVersion: number };
  resume: DecisionResume;
}

/**
 * Prepare a replay from the moment a choice was put to the player: leave the run
 * (so its autosave lands first), then write the snapshot to the `replay` slot only.
 * The finished run's `auto` save and the manual slots are never written to here.
 */
export async function prepareReplay(
  services: AppServices,
  runtime: GameRuntime,
  choiceId: string,
): Promise<ReplayStart | null> {
  const replay = replayFrom(runtime.session.state, choiceId);
  if (!replay) return null;
  const profile = await leaveRun(services, runtime);
  const { chapter } = runtime;
  const saved = await services.saves.save(profile.id, 'replay', chapter, replay.state);
  if (!saved) services.logger.warn('The replay could not be saved before it began');
  const save = services.saves.build(profile.id, 'replay', chapter, replay.state);
  return {
    profile,
    chapter,
    restored: { save, fromVersion: CURRENT_SAVE_VERSION },
    resume: replay.resume,
  };
}
