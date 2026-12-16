import { afterEach, describe, expect, it, vi } from 'vitest';
import { Autosaver } from '@/application/autosaver';
import { ProfileService } from '@/application/profile-service';
import { SaveService, saveId } from '@/application/save-service';
import {
  MemoryProfileRepository,
  MemorySaveRepository,
} from '@/infrastructure/persistence/memory-repositories';
import {
  JOURNAL_PREFIX,
  LocalStorageSaveJournal,
} from '@/infrastructure/persistence/pending-save-journal';
import { createLogger } from '@/shared/logger';
import { createHarness } from '../../support/harness';

const logger = createLogger({ level: 'error', echo: false });

/** A minimal in-memory Storage, with an optional quota and a switch to make it throw. */
class FakeStorage implements Storage {
  readonly data = new Map<string, string>();
  quota = Infinity;
  broken = false;
  get length(): number {
    return this.data.size;
  }
  clear(): void {
    this.data.clear();
  }
  getItem(key: string): string | null {
    if (this.broken) throw new Error('blocked');
    return this.data.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  setItem(key: string, value: string): void {
    if (this.broken) throw new Error('blocked');
    if (value.length > this.quota) throw new DOMException('full', 'QuotaExceededError');
    this.data.set(key, value);
  }
}

/** Plays the part of IndexedDB: put() is started but never completes before the tab dies. */
class DyingRepository extends MemorySaveRepository {
  override async put(): Promise<void> {
    await new Promise<void>(() => undefined); // never resolves; nothing is stored
  }
}

const clockAt = (iso: string) => ({ now: () => Date.parse(iso) });

afterEach(() => vi.useRealTimers());

describe('hard unload inside the debounce window (ZT-10)', () => {
  it('keeps the last action: action, <600 ms, unload without the debounced write, reload', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    const disk = new MemorySaveRepository(); // what survives between "page loads"
    let now = Date.parse('2026-09-24T12:00:00Z');
    const clock = { now: () => now };

    // Page load 1: the database write is slow and never lands before the tab closes.
    const dying = new DyingRepository();
    const first = new SaveService(dying, clock, logger, new LocalStorageSaveJournal(() => storage));
    const autosaver = new Autosaver(h.session, first, 'p1', h.bus, () => undefined, 600);
    h.session.dispatch([{ type: 'setFlag', flag: 'zt10:last-action', value: true }]);
    h.bus.emit({ type: 'SaveRequested', reason: 'puzzle' });
    now += 300;
    await vi.advanceTimersByTimeAsync(300); // < 600 ms: the debounced write has not fired
    expect(storage.length).toBe(0);

    // The unload: pagehide runs flush(); no further timers or promises are ever run.
    autosaver.flush();
    expect(storage.length).toBe(1);
    expect(disk.records.size).toBe(0); // the database holds nothing: the old behaviour lost the action

    // Page load 2: a new service over the same disk and the same localStorage.
    const second = new SaveService(disk, clock, logger, new LocalStorageSaveJournal(() => storage));
    const listed = await second.list('p1');
    expect(listed.saves.map((s) => s.slot)).toEqual(['auto']);
    const loaded = await second.load(saveId('p1', h.chapter.id, 'auto'));
    if (!loaded.ok) throw new Error(loaded.message);
    expect(loaded.save.state.flags['zt10:last-action']).toBe(true);
    expect(storage.length).toBe(0); // replayed once, then cleared
  });

  it('also covers a write that has begun but not finished when the tab closes', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    const dying = new DyingRepository();
    const saves = new SaveService(
      dying,
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus, () => undefined, 600);
    h.bus.emit({ type: 'SaveRequested', reason: 'quest-progress' });
    await vi.advanceTimersByTimeAsync(650); // the write started at 600 ms and hangs
    expect(storage.length).toBe(0);
    autosaver.flush();
    expect(storage.length).toBe(1);
  });

  it('a flush while a write is running journals and queues a fresh write behind it', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    const repo = new MemorySaveRepository();
    let release: () => void = () => undefined;
    const put = vi.spyOn(repo, 'put').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const saves = new SaveService(
      repo,
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus, () => undefined, 600);
    h.bus.emit({ type: 'SaveRequested', reason: 'puzzle' });
    await vi.advanceTimersByTimeAsync(650); // the 600 ms write is running and unfinished
    expect(put).toHaveBeenCalledTimes(1);
    autosaver.flush(); // nothing is waiting, but a write is in flight
    expect(storage.length).toBe(1);
    release();
    await autosaver.settled();
    expect(put).toHaveBeenCalledTimes(2);
    expect(storage.length).toBe(0);
  });

  it('dispose() journals what is waiting, as a flush does', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    const saves = new SaveService(
      new MemorySaveRepository(),
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus, () => undefined, 600);
    h.bus.emit({ type: 'SaveRequested', reason: 'puzzle' });
    autosaver.dispose();
    expect(storage.length).toBe(1); // synchronously, before any write can finish
  });

  it('does nothing when nothing is waiting (no needless journal entry or write)', async () => {
    const h = await createHarness();
    const storage = new FakeStorage();
    const repo = new MemorySaveRepository();
    const put = vi.spyOn(repo, 'put');
    const saves = new SaveService(
      repo,
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus);
    autosaver.flush();
    expect(storage.length).toBe(0);
    expect(put).not.toHaveBeenCalled();
    autosaver.dispose();
  });

  it('a normal flush that completes clears the journal and does not double-apply', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    const repo = new MemorySaveRepository();
    const put = vi.spyOn(repo, 'put');
    let now = Date.parse('2026-09-24T12:00:00Z');
    const saves = new SaveService(
      repo,
      { now: () => now },
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus, () => undefined, 600);
    h.bus.emit({ type: 'SaveRequested', reason: 'puzzle' });
    autosaver.flush();
    expect(storage.length).toBe(1);
    await autosaver.settled();
    expect(storage.length).toBe(0);
    expect(put).toHaveBeenCalledTimes(1);
    // A later start finds nothing to replay.
    now += 1000;
    await new SaveService(
      repo,
      { now: () => now },
      logger,
      new LocalStorageSaveJournal(() => storage),
    ).list('p1');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('a journal entry written after a running write began survives that write finishing', async () => {
    const h = await createHarness();
    const storage = new FakeStorage();
    const journal = new LocalStorageSaveJournal(() => storage);
    const repo = new MemorySaveRepository();
    let now = Date.parse('2026-09-24T12:00:00Z');
    const saves = new SaveService(repo, { now: () => now }, logger, journal);
    const slow = saves.save('p1', 'auto', h.chapter, h.session.state); // builds at t0
    now += 500;
    saves.journalPending('p1', 'auto', h.chapter, h.session.state); // newer progress at t0+500
    await slow;
    expect(storage.length).toBe(1);
  });
});

describe('SaveService.recoverPending', () => {
  const setup = async (journalAt: string, storedAt: string | null) => {
    const h = await createHarness();
    const storage = new FakeStorage();
    const journal = new LocalStorageSaveJournal(() => storage);
    const repo = new MemorySaveRepository();
    if (storedAt) {
      await new SaveService(repo, clockAt(storedAt), logger).save(
        'p1',
        'auto',
        h.chapter,
        h.session.state,
      );
    }
    h.session.dispatch([{ type: 'setFlag', flag: 'journalled', value: true }]);
    new SaveService(new MemorySaveRepository(), clockAt(journalAt), logger, journal).journalPending(
      'p1',
      'auto',
      h.chapter,
      h.session.state,
    );
    const service = new SaveService(repo, clockAt('2026-09-24T13:00:00Z'), logger, journal);
    return { h, storage, repo, service, id: saveId('p1', h.chapter.id, 'auto') };
  };

  it('replays a journal entry newer than the stored save', async () => {
    const { service, repo, id, storage } = await setup(
      '2026-09-24T12:30:00Z',
      '2026-09-24T12:00:00Z',
    );
    await service.recoverPending();
    expect((repo.records.get(id) as { state: { flags: object } }).state.flags).toMatchObject({
      journalled: true,
    });
    expect(storage.length).toBe(0);
  });

  it('replays into an empty database', async () => {
    const { service, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    await service.recoverPending();
    expect(repo.records.has(id)).toBe(true);
  });

  it('discards a stale journal entry and never overwrites newer database state', async () => {
    const { service, repo, id, storage } = await setup(
      '2026-09-24T11:00:00Z',
      '2026-09-24T12:00:00Z',
    );
    const before = JSON.stringify(repo.records.get(id));
    await service.recoverPending();
    expect(JSON.stringify(repo.records.get(id))).toBe(before);
    expect(storage.length).toBe(0);
  });

  it('treats an entry with the same timestamp as already applied', async () => {
    const { service, repo, id } = await setup('2026-09-24T12:00:00Z', '2026-09-24T12:00:00Z');
    const put = vi.spyOn(repo, 'put');
    await service.recoverPending();
    expect(put).not.toHaveBeenCalled();
    expect(repo.records.has(id)).toBe(true);
  });

  it('replays only once per service, however often it is asked', async () => {
    const { service, repo } = await setup('2026-09-24T12:30:00Z', null);
    const put = vi.spyOn(repo, 'put');
    await Promise.all([service.recoverPending(), service.list('p1'), service.recoverPending()]);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('drops invalid JSON, a wrong wrapper and a corrupt save, and reads on', async () => {
    const { service, storage, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    storage.setItem(`${JOURNAL_PREFIX}junk`, '{not json');
    storage.setItem(`${JOURNAL_PREFIX}wrapper`, JSON.stringify({ v: 2, save: {} }));
    storage.setItem(
      `${JOURNAL_PREFIX}corrupt`,
      JSON.stringify({ v: 1, save: { schemaVersion: 3 } }),
    );
    storage.setItem('unrelated', 'keep me');
    await service.recoverPending();
    expect([...storage.data.keys()]).toEqual(['unrelated']);
    expect(repo.records.has(id)).toBe(true);
  });

  it('leaves an entry written by a newer game version alone', async () => {
    const { service, storage } = await setup('2026-09-24T12:30:00Z', null);
    storage.setItem(
      `${JOURNAL_PREFIX}future`,
      JSON.stringify({ v: 1, save: { schemaVersion: 99, id: 'future' } }),
    );
    await service.recoverPending();
    expect(storage.data.has(`${JOURNAL_PREFIX}future`)).toBe(true);
  });

  it('keeps the entry when the database cannot be read yet, for the next start', async () => {
    const { service, repo, storage } = await setup('2026-09-24T12:30:00Z', null);
    vi.spyOn(repo, 'getRaw').mockRejectedValue(new Error('db down'));
    await service.recoverPending();
    expect(storage.length).toBe(1);
  });

  it('keeps the entry when the replayed put fails', async () => {
    const { service, repo, storage } = await setup('2026-09-24T12:30:00Z', null);
    vi.spyOn(repo, 'put').mockRejectedValue(new Error('db full'));
    await service.recoverPending();
    expect(storage.length).toBe(1);
  });

  it('load() waits for the replay, so a journalled-only save is found', async () => {
    const { service, id } = await setup('2026-09-24T12:30:00Z', null);
    const loaded = await service.load(id);
    if (!loaded.ok) throw new Error(loaded.message);
    expect(loaded.save.state.flags['journalled']).toBe(true);
  });

  it('drops and never writes an entry whose key is not its own save id', async () => {
    const { service, storage, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    const text = storage.getItem(JOURNAL_PREFIX + id) ?? '';
    storage.removeItem(JOURNAL_PREFIX + id);
    storage.setItem(`${JOURNAL_PREFIX}p1:some-other-save`, text);
    await service.recoverPending();
    expect(repo.records.size).toBe(0);
    expect(storage.length).toBe(0);
  });

  it('drops an entry whose id does not match its profile, chapter and slot', async () => {
    const { service, storage, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    const entry = JSON.parse(storage.getItem(JOURNAL_PREFIX + id) ?? '{}') as {
      save: { id: string };
    };
    storage.removeItem(JOURNAL_PREFIX + id);
    entry.save.id = 'p1:made-up';
    storage.setItem(`${JOURNAL_PREFIX}p1:made-up`, JSON.stringify(entry));
    await service.recoverPending();
    expect(repo.records.size).toBe(0);
    expect(storage.length).toBe(0);
  });

  it('drops a valid save in a wrapper of an unknown version without replaying it', async () => {
    const { service, storage, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    const entry = JSON.parse(storage.getItem(JOURNAL_PREFIX + id) ?? '{}') as { v: number };
    entry.v = 2;
    storage.setItem(JOURNAL_PREFIX + id, JSON.stringify(entry));
    await service.recoverPending();
    expect(repo.records.size).toBe(0);
    expect(storage.length).toBe(0);
  });

  it('drops an entry whose savedAt is not a date', async () => {
    const { service, storage, repo, id } = await setup('2026-09-24T12:30:00Z', null);
    const entry = JSON.parse(storage.getItem(JOURNAL_PREFIX + id) ?? '{}') as {
      save: { savedAt: string };
    };
    entry.save.savedAt = 'not a date';
    storage.setItem(JOURNAL_PREFIX + id, JSON.stringify(entry));
    await service.recoverPending();
    expect(repo.records.size).toBe(0);
    expect(storage.length).toBe(0);
  });

  it('clearThrough treats an entry with an unreadable savedAt as junk and removes it', () => {
    const storage = new FakeStorage();
    const journal = new LocalStorageSaveJournal(() => storage);
    storage.setItem(`${JOURNAL_PREFIX}a`, JSON.stringify({ v: 1, save: { savedAt: 'garbage' } }));
    journal.clearThrough('a', '2026-09-24T12:00:00Z');
    expect(storage.length).toBe(0);
  });

  it('is a no-op without a journal', async () => {
    const h = await createHarness();
    const service = new SaveService(
      new MemorySaveRepository(),
      clockAt('2026-09-24T12:00:00Z'),
      logger,
    );
    service.journalPending('p1', 'auto', h.chapter, h.session.state);
    await expect(service.recoverPending()).resolves.toBeUndefined();
  });
});

describe('degrades silently when storage is full or unavailable', () => {
  it('a full storage does not throw, and the normal write still happens', async () => {
    vi.useFakeTimers();
    const h = await createHarness();
    const storage = new FakeStorage();
    storage.quota = 10;
    const repo = new MemorySaveRepository();
    const saves = new SaveService(
      repo,
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      new LocalStorageSaveJournal(() => storage),
    );
    const autosaver = new Autosaver(h.session, saves, 'p1', h.bus, () => undefined, 600);
    h.bus.emit({ type: 'SaveRequested', reason: 'puzzle' });
    expect(() => autosaver.flush()).not.toThrow();
    await autosaver.settled();
    expect(storage.length).toBe(0);
    expect(repo.records.size).toBe(1);
  });

  it('storage that throws on every call is tolerated by every journal method', () => {
    const storage = new FakeStorage();
    storage.broken = true;
    const journal = new LocalStorageSaveJournal(() => storage);
    expect(journal.readAll()).toEqual([]);
    expect(() => {
      journal.clearThrough('a', '2026-09-24T12:00:00Z');
      journal.clearForProfile('p1');
      journal.remove('a');
    }).not.toThrow();
  });

  it('no storage at all (blocked or absent) is tolerated', async () => {
    const journal = new LocalStorageSaveJournal(() => null);
    const h = await createHarness();
    const saves = new SaveService(
      new MemorySaveRepository(),
      clockAt('2026-09-24T12:00:00Z'),
      logger,
      journal,
    );
    expect(() => saves.journalPending('p1', 'auto', h.chapter, h.session.state)).not.toThrow();
    expect(journal.readAll()).toEqual([]);
  });

  it('the journal itself returns false (never throws) when the quota is exceeded', async () => {
    const h = await createHarness();
    const storage = new FakeStorage();
    storage.quota = 10;
    const journal = new LocalStorageSaveJournal(() => storage);
    const save = new SaveService(
      new MemorySaveRepository(),
      clockAt('2026-09-24T12:00:00Z'),
      logger,
    ).build('p1', 'auto', h.chapter, h.session.state);
    expect(journal.write(save)).toBe(false);
    expect(storage.length).toBe(0);
  });

  it('the default storage is tolerated when merely reading window.localStorage throws', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      const journal = new LocalStorageSaveJournal();
      expect(journal.readAll()).toEqual([]);
      expect(() => journal.remove('a')).not.toThrow();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('a storage getter that throws is treated as no storage', () => {
    const journal = new LocalStorageSaveJournal(() => {
      throw new Error('SecurityError');
    });
    expect(journal.readAll()).toEqual([]);
  });
});

describe('a deleted profile stays deleted', () => {
  it('removing a profile clears its pending saves so replay cannot revive it', async () => {
    const h = await createHarness();
    const storage = new FakeStorage();
    const journal = new LocalStorageSaveJournal(() => storage);
    const clock = clockAt('2026-09-24T12:00:00Z');
    const saveRepo = new MemorySaveRepository();
    const saves = new SaveService(saveRepo, clock, logger, journal);
    saves.journalPending('gone', 'auto', h.chapter, h.session.state);
    saves.journalPending('kept', 'auto', h.chapter, h.session.state);
    const profiles = new ProfileService(
      new MemoryProfileRepository(),
      saveRepo,
      clock,
      logger,
      journal,
    );
    await profiles.remove('gone');
    await saves.recoverPending();
    expect([...saveRepo.records.keys()]).toEqual([saveId('kept', h.chapter.id, 'auto')]);
  });
});
