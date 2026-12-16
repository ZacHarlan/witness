import type { PendingSaveJournal } from '@/application/ports';
import type { SaveGame } from '@/domain/save';

/**
 * The pending-save journal in localStorage. localStorage is synchronous, so a
 * write made in a pagehide handler is complete before the page goes away,
 * which an IndexedDB write is not. One entry per save id, replayed into
 * IndexedDB by SaveService on the next start.
 */
export const JOURNAL_PREFIX = 'witness-pending-save:';

// Reading window.localStorage can itself throw (blocked storage); every method
// below calls storage() inside its own try, so that is covered there.
const defaultStorage = (): Storage | null => globalThis.localStorage ?? null;

interface Entry {
  v: 1;
  save: unknown;
}

export class LocalStorageSaveJournal implements PendingSaveJournal {
  constructor(private readonly storage: () => Storage | null = defaultStorage) {}

  write(save: SaveGame): boolean {
    try {
      const s = this.storage();
      if (!s) return false;
      const entry: Entry = { v: 1, save };
      s.setItem(JOURNAL_PREFIX + save.id, JSON.stringify(entry));
      return true;
    } catch {
      return false; // quota exceeded or storage blocked: the debounced write still runs
    }
  }

  readAll(): { key: string; raw: unknown }[] {
    const out: { key: string; raw: unknown }[] = [];
    for (const storageKey of this.keys()) {
      const parsed = this.parse(storageKey);
      if (parsed === undefined) this.drop(storageKey);
      else out.push({ key: storageKey.slice(JOURNAL_PREFIX.length), raw: parsed });
    }
    return out;
  }

  remove(key: string): void {
    this.drop(JOURNAL_PREFIX + key);
  }

  clearThrough(id: string, savedAt: string): void {
    const storageKey = JOURNAL_PREFIX + id;
    const parsed = this.parse(storageKey);
    if (parsed === undefined) {
      this.drop(storageKey);
      return;
    }
    const journalled = Date.parse(String((parsed as { savedAt?: unknown }).savedAt));
    // Keep an entry written after this save began: it holds newer progress.
    if (Number.isNaN(journalled) || journalled <= Date.parse(savedAt)) this.drop(storageKey);
  }

  clearForProfile(profileId: string): void {
    for (const storageKey of this.keys()) {
      const parsed = this.parse(storageKey);
      if (parsed === undefined || (parsed as { profileId?: unknown }).profileId === profileId) {
        this.drop(storageKey);
      }
    }
  }

  private keys(): string[] {
    try {
      const s = this.storage();
      if (!s) return [];
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(JOURNAL_PREFIX)) keys.push(k);
      }
      return keys;
    } catch {
      return [];
    }
  }

  /** The journalled save, or undefined when absent or not a readable entry. */
  private parse(storageKey: string): unknown {
    try {
      const text = this.storage()?.getItem(storageKey);
      if (typeof text !== 'string') return undefined;
      const entry = JSON.parse(text) as Partial<Entry> | null;
      if (typeof entry !== 'object' || entry === null || entry.v !== 1) return undefined;
      return entry.save ?? undefined;
    } catch {
      return undefined;
    }
  }

  private drop(storageKey: string): void {
    try {
      this.storage()?.removeItem(storageKey);
    } catch {
      // nothing to do
    }
  }
}
