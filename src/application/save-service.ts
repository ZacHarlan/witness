import type { Chapter } from '@/domain/chapter';
import { currentObjective } from '@/domain/quests';
import {
  CURRENT_SAVE_VERSION,
  describeLoadError,
  migrateSave,
  SAVE_SLOTS,
  type SaveGame,
  type SaveSlot,
} from '@/domain/save';
import type { GameState } from '@/domain/state/game-state';
import type { Logger } from '@/shared/logger';
import type { Clock, PendingSaveJournal, SaveRepository } from './ports';

/**
 * Local-first saving. Every read is migrated and validated (storage is never
 * trusted); unreadable saves are reported with player-friendly wording and
 * never take down the rest of the save list.
 */
export interface SaveSummary {
  id: string;
  slot: SaveSlot;
  chapterId: string;
  savedAt: string;
  sceneName: string;
  objective: string | null;
  playTimeMs: number;
  chapterComplete: boolean;
}

export interface UnreadableSave {
  id: string;
  message: string;
}

export type LoadResult =
  { ok: true; save: SaveGame; fromVersion: number } | { ok: false; message: string };

/** One save per profile, chapter and slot (Chapter 2's autosave must not replace Chapter 1's). */
export function saveId(profileId: string, chapterId: string, slot: SaveSlot): string {
  return `${profileId}:${chapterId}:${slot}`;
}

/** The id format before saves were scoped by chapter. */
const legacySaveId = (profileId: string, slot: SaveSlot): string => `${profileId}:${slot}`;

export class SaveService {
  private recovery: Promise<void> | null = null;

  constructor(
    private readonly repo: SaveRepository,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly journal?: PendingSaveJournal,
  ) {}

  /**
   * Synchronously journal the save that is about to be written, so it survives
   * a tab that closes before the asynchronous database write finishes.
   */
  journalPending(profileId: string, slot: SaveSlot, chapter: Chapter, state: GameState): void {
    try {
      this.journal?.write(this.build(profileId, slot, chapter, state));
    } catch (error) {
      this.logger.warn('Could not journal the pending save', error);
    }
  }

  /**
   * Replays journalled saves that never reached the database. Runs once per
   * service (list and load wait for it). A journal entry older than or equal
   * to the stored save is discarded; an unreadable one is dropped.
   */
  recoverPending(): Promise<void> {
    this.recovery ??= this.replayJournal();
    return this.recovery;
  }

  private async replayJournal(): Promise<void> {
    if (!this.journal) return;
    let entries: { key: string; raw: unknown }[];
    try {
      entries = this.journal.readAll();
    } catch {
      return;
    }
    for (const { key, raw } of entries) {
      try {
        const parsed = migrateSave(raw);
        if (!parsed.ok) {
          // A newer game's entry is left for that game; anything else is junk.
          if (parsed.error.kind !== 'unsupported-version') this.journal.remove(key);
          continue;
        }
        const { save } = parsed;
        // An entry is only ever written under its own save id; anything else is
        // tampered with or damaged, and must not be written to another record.
        if (key !== save.id || save.id !== saveId(save.profileId, save.chapterId, save.slot)) {
          this.journal.remove(key);
          continue;
        }
        const stored = migrateSave(await this.repo.getRaw(parsed.save.id));
        const storedAt = stored.ok ? Date.parse(stored.save.savedAt) : Number.NEGATIVE_INFINITY;
        if (storedAt < Date.parse(parsed.save.savedAt)) await this.repo.put(parsed.save);
        this.journal.remove(key);
      } catch (error) {
        // The database is not usable yet: keep the entry for the next start.
        this.logger.warn('Could not replay a pending save', error);
      }
    }
  }

  build(profileId: string, slot: SaveSlot, chapter: Chapter, state: GameState): SaveGame {
    const scene = chapter.scenes.find((s) => s.id === state.sceneId);
    return {
      schemaVersion: CURRENT_SAVE_VERSION,
      id: saveId(profileId, chapter.id, slot),
      profileId,
      slot,
      chapterId: chapter.id,
      contentVersion: chapter.contentVersion,
      savedAt: new Date(this.clock.now()).toISOString(),
      label: {
        sceneName: scene?.name ?? state.sceneId,
        objective: currentObjective(state, chapter.quests),
      },
      state,
    };
  }

  async save(
    profileId: string,
    slot: SaveSlot,
    chapter: Chapter,
    state: GameState,
  ): Promise<boolean> {
    const save = this.build(profileId, slot, chapter, state);
    try {
      await this.repo.put(save);
    } catch (error) {
      this.logger.error('Save failed', error);
      return false;
    }
    this.journal?.clearThrough(save.id, save.savedAt);
    await this.removeLegacy(profileId, slot, chapter.id);
    return true;
  }

  /** Once a save exists under the new id, drop the same chapter's save under the old one. */
  private async removeLegacy(profileId: string, slot: SaveSlot, chapterId: string): Promise<void> {
    const id = legacySaveId(profileId, slot);
    try {
      const raw = await this.repo.getRaw(id);
      if (raw && typeof raw === 'object' && 'chapterId' in raw && raw.chapterId === chapterId) {
        await this.repo.delete(id);
      }
    } catch (error) {
      this.logger.warn(`Could not tidy old save ${id}`, error);
    }
  }

  async list(profileId: string): Promise<{ saves: SaveSummary[]; unreadable: UnreadableSave[] }> {
    await this.recoverPending();
    let raws: unknown[] = [];
    try {
      raws = await this.repo.listRaw(profileId);
    } catch (error) {
      this.logger.error('Could not list saves', error);
      return { saves: [], unreadable: [] };
    }
    const saves: SaveSummary[] = [];
    const unreadable: UnreadableSave[] = [];
    for (const raw of raws) {
      const result = migrateSave(raw);
      if (result.ok) {
        const s = result.save;
        saves.push({
          id: s.id,
          slot: s.slot,
          chapterId: s.chapterId,
          savedAt: s.savedAt,
          sceneName: s.label.sceneName,
          objective: s.label.objective,
          playTimeMs: s.state.playTimeMs,
          chapterComplete: s.state.chapterComplete,
        });
      } else {
        const id =
          typeof raw === 'object' && raw !== null && 'id' in raw ? String(raw.id) : 'unknown';
        this.logger.warn(`Unreadable save ${id}`, result.error);
        unreadable.push({ id, message: describeLoadError(result.error) });
      }
    }
    saves.sort((a, b) => SAVE_SLOTS.indexOf(a.slot) - SAVE_SLOTS.indexOf(b.slot));
    return { saves, unreadable };
  }

  async load(id: string): Promise<LoadResult> {
    await this.recoverPending();
    let raw: unknown;
    try {
      raw = await this.repo.getRaw(id);
    } catch (error) {
      this.logger.error('Could not read save', error);
      return { ok: false, message: 'The save could not be read from this device’s storage.' };
    }
    if (raw === null || raw === undefined)
      return { ok: false, message: 'That save no longer exists.' };
    const result = migrateSave(raw);
    if (!result.ok) {
      this.logger.warn(`Save ${id} failed to load`, result.error);
      return { ok: false, message: describeLoadError(result.error) };
    }
    if (result.fromVersion !== CURRENT_SAVE_VERSION) {
      // Persist the upgraded form so migration runs once.
      await this.repo
        .put(result.save)
        .catch((e: unknown) => this.logger.warn('Could not persist migrated save', e));
    }
    return { ok: true, save: result.save, fromVersion: result.fromVersion };
  }
}
