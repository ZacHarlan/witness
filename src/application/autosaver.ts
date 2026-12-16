import type { DomainEvent } from '@/domain/events';
import type { SaveSlot } from '@/domain/save';
import { debounce, type Debounced } from '@/shared/debounce';
import type { TypedEventBus } from '@/shared/event-bus';
import type { GameSession } from './game-session';
import type { SaveService } from './save-service';

/**
 * Autosave: listens for SaveRequested (scene changes, quest progress, solved
 * puzzles, chapter completion) and writes its slot ('auto'), debounced so a
 * burst of events produces one write. `flush()` is called on pagehide and when
 * the page is hidden; it journals the latest save synchronously (see
 * PendingSaveJournal) because an asynchronous write cannot finish on a hard unload.
 */
export class Autosaver {
  private readonly debounced: Debounced;
  private readonly unsubscribe: () => void;
  private writing: Promise<unknown> = Promise.resolve();
  private inFlight = 0;
  lastSavedAt: number | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly saves: SaveService,
    private readonly profileId: string,
    bus: TypedEventBus<DomainEvent>,
    private readonly onResult: (ok: boolean) => void = () => {},
    delayMs = 600,
    /** Where it writes: 'replay' for a replayed run, so the finished run's autosave stays. */
    private readonly slot: SaveSlot = 'auto',
  ) {
    this.debounced = debounce(() => {
      void this.write(this.slot);
    }, delayMs);
    this.unsubscribe = bus.on('SaveRequested', (event) => {
      if (event.reason === 'chapter-complete') {
        this.debounced.cancel();
        void this.write(this.slot);
      } else if (event.reason !== 'manual') {
        this.debounced();
      }
    });
  }

  async write(slot: SaveSlot): Promise<boolean> {
    this.inFlight++;
    const run = this.writing.then(() =>
      this.saves.save(this.profileId, slot, this.session.chapter, this.session.state),
    );
    this.writing = run.catch(() => false);
    let ok: boolean;
    try {
      ok = await run;
    } finally {
      this.inFlight--;
    }
    if (ok) this.lastSavedAt = Date.now();
    this.onResult(ok);
    return ok;
  }

  /** Resolves once every write begun so far has finished. */
  async settled(): Promise<void> {
    await this.writing;
  }

  /**
   * Called when the page may go away (pagehide, hidden) and on in-app leaves.
   * A write that is waiting or still running may not finish if the tab closes,
   * so the current state is journalled synchronously first; the database write
   * then goes ahead as before and clears the journal when it completes.
   */
  flush(): void {
    const waiting = this.debounced.pending();
    if (!waiting && this.inFlight === 0) return;
    this.saves.journalPending(this.profileId, this.slot, this.session.chapter, this.session.state);
    if (waiting) this.debounced.flush();
    else void this.write(this.slot);
  }

  dispose(): void {
    this.flush();
    this.unsubscribe();
  }
}
