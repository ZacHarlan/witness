import type { Chapter, ChapterMeta } from '@/domain/chapter';
import type { PlayerProfile } from '@/domain/profile';
import type { SaveGame } from '@/domain/save';
import type { ScriptureRef, Translation } from '@/domain/scripture';
import type { GameSettings } from '@/domain/settings';
import type { GuideAnswer } from '@/domain/guide-policy';
import type { Direction } from '@/domain/state/game-state';
import type { Entity, Exit, LookMark, Scene, SceneMusic, TileGrid, Weather } from '@/domain/world';
import type { Appearance } from '@/domain/characters';
import type { FilmSection } from '@/domain/teaser';

/**
 * Ports: the interfaces the application layer depends on. Infrastructure and
 * the Phaser adapter implement them; tests substitute in-memory fakes.
 * (Dependency inversion — application code never imports IndexedDB, Phaser,
 * WebAudio or a network client.)
 */

// ── Persistence ────────────────────────────────────────────────────────────
export interface SaveRepository {
  /** Raw records; validation + migration happen in SaveService. */
  listRaw(profileId: string): Promise<unknown[]>;
  getRaw(id: string): Promise<unknown | null>;
  put(save: SaveGame): Promise<void>;
  delete(id: string): Promise<void>;
  deleteForProfile(profileId: string): Promise<void>;
}

/**
 * A small synchronous journal for the one save that must survive a hard unload.
 * An asynchronous database write cannot be awaited while a tab closes, so the
 * latest save is also written here, synchronously, and replayed on next start.
 * Every method degrades silently: storage that is full or unavailable only
 * means the journal does nothing.
 */
export interface PendingSaveJournal {
  /** Returns false when the entry could not be stored. Never throws. */
  write(save: SaveGame): boolean;
  /** Raw (unvalidated) journalled saves. Entries that are not even JSON are dropped. */
  readAll(): { key: string; raw: unknown }[];
  remove(key: string): void;
  /** Removes the entry for `id` unless it is newer than `savedAt` (ISO). */
  clearThrough(id: string, savedAt: string): void;
  clearForProfile(profileId: string): void;
}

export interface ProfileRepository {
  listRaw(): Promise<unknown[]>;
  put(profile: PlayerProfile): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface SettingsRepository {
  loadRaw(): Promise<unknown | null>;
  save(settings: GameSettings): Promise<void>;
}

export interface StorageStatus {
  persistent: boolean;
  /** Human-readable reason when not persistent. */
  reason: string | null;
}

// ── Content ────────────────────────────────────────────────────────────────
export interface ChapterSource {
  list(): ChapterMeta[];
  /** Lazily loads, schema-validates and integrity-checks a chapter. */
  load(id: string): Promise<Chapter>;
}

export interface PassageText {
  status: 'placeholder' | 'text';
  text: string;
  translation: Translation | null;
}

export interface ScriptureTextProvider {
  getPassage(ref: ScriptureRef): PassageText;
  translations(): readonly Translation[];
}

// ── World (implemented by the Phaser adapter) ───────────────────────────────
export interface WorldEntityView {
  id: string;
  kind: Entity['kind'];
  label: string;
  x: number;
  y: number;
  facing: Direction;
  solid: boolean;
  appearance: Appearance | null;
  sprite: string | null;
  interactive: boolean;
  /** What interacting does (shown as a small symbol over the focused thing). */
  verb: NonNullable<Entity['interaction']>['verb'] | null;
  /** Pose and facing after the entity's looks are applied. */
  pose: Entity['pose'];
  /** Visible marks of what has happened (bandages, a borrowed cloak…). */
  marks: LookMark[];
}

/** Art direction of a place: palette, materials, light and ambient life. */
export type SceneMood = NonNullable<Scene['mood']>;

export interface WorldLighting {
  /** Story clock hour (null when the chapter has no clock). */
  hour: number | null;
  /** The player carries the chapter's light source. */
  lamp: boolean;
}

export interface WorldSceneModel {
  sceneId: string;
  name: string;
  kind: 'indoor' | 'outdoor';
  ambience: 'market' | 'wind' | 'indoor' | 'oasis' | 'none';
  mood: SceneMood;
  lighting: WorldLighting;
  /** The weather as the story stands when the scene loads. */
  weather: Weather;
  grid: TileGrid;
  baseTile: TileGrid['tiles'][number][number];
  entities: WorldEntityView[];
  exits: Array<Pick<Exit, 'id' | 'label' | 'x' | 'y' | 'w' | 'h'>>;
  player: {
    x: number;
    y: number;
    facing: Direction;
    appearance: Appearance;
    /** What the player visibly carries or has given away. */
    marks: LookMark[];
  };
}

export type WorldEvent =
  | { type: 'exitReached'; exitId: string }
  /** The player stepped onto a tile; `auto` when walking a route (a "Go to…" or a tap), not steering. */
  | { type: 'tileEntered'; x: number; y: number; auto?: boolean }
  | { type: 'focusChanged'; entityId: string | null }
  | { type: 'playerMoved'; x: number; y: number; facing: Direction }
  | { type: 'arrived'; targetId: string }
  /** The player took the controls while walking a route to a person, thing or exit. */
  | { type: 'travelCancelled'; targetId: string }
  | { type: 'unreachable'; targetId: string }
  | { type: 'sceneReady'; sceneId: string }
  /** The player's foot touched the ground on this tile (for footstep sounds). */
  | { type: 'footstep'; x: number; y: number };

export interface WorldPort {
  loadScene(model: WorldSceneModel): Promise<void>;
  updateEntities(entities: WorldEntityView[]): void;
  /** Redraw the player when what they visibly carry changes. */
  setPlayerMarks(marks: LookMark[]): void;
  /** Walk (or jump, if instant) to a target entity/exit id, then report `arrived`. */
  travelTo(targetId: string, instant: boolean): void;
  /**
   * The player tapped a spot on the page (CSS pixels, page coordinates):
   * walk there, or to whatever is there (a person, an object or an exit).
   * The on-screen stick forwards its taps here; it takes the touches itself.
   */
  pointAt(pageX: number, pageY: number): void;
  setControlsEnabled(enabled: boolean): void;
  setMotion(options: { reducedMotion: boolean; tilesPerSecond: number }): void;
  /** Time-of-day colour grade and lamp glow. */
  setLighting(lighting: WorldLighting): void;
  /** Change the weather in the current scene (the story moved on). */
  setWeather(weather: Weather): void;
  /**
   * Stage a conversation: who it is with (framed by the camera) and who is
   * speaking now (animated). `null` when no conversation is open.
   */
  setConversation(conversation: WorldConversation | null): void;
  /** A brief, decorative flourish for something that just happened (never the only feedback). */
  emphasize(emphasis: WorldEmphasis): void;
  destroy(): void;
}

export interface WorldConversation {
  /** Entity id of the person you're talking with, if they are in this scene. */
  with: string | null;
  /** Entity id of whoever is speaking now, `'player'`, or null for narration. */
  speaking: string | null;
  /**
   * A turning point of the chapter is put to the player: the view settles
   * closer on `with` and the world holds still (no ambient life, no weather
   * moving) until the choice is made.
   */
  moment?: boolean;
}

export interface WorldEmphasis {
  kind: 'clue' | 'item' | 'solved' | 'objective';
  /** Where it happened (an entity id); otherwise at the player. */
  at: string | null;
}

export type WorldListener = (event: WorldEvent) => void;

// ── Audio ──────────────────────────────────────────────────────────────────
export type AmbienceId = 'market' | 'wind' | 'indoor' | 'oasis' | 'none';
/** The mood the music should have (src/application/music.ts chooses the track). */
export type MusicId = SceneMusic;

export interface MusicOptions {
  /** Seconds of silence before the new music (a sudden calm). */
  silence?: number;
}
export type SfxId =
  'interact' | 'item' | 'journal' | 'discover' | 'quest' | 'solved' | 'error' | 'page' | 'door';

/** What a footstep sounds like: the surface underfoot. */
export type FootstepSurface =
  'stone' | 'gravel' | 'sand' | 'earth' | 'grass' | 'mud' | 'mat' | 'wood';

export interface AudioPort {
  /** Must be called from a user gesture to satisfy autoplay policies. */
  unlock(): Promise<boolean>;
  playSfx(id: SfxId): void;
  playFootstep(surface: FootstepSurface): void;
  setAmbience(id: AmbienceId): void;
  /**
   * Ask for music of a mood. Asking for what already plays changes nothing
   * (the track never restarts); otherwise the music cross-fades, and the
   * latest request always wins. Before unlock() it is remembered and starts
   * once audio is allowed.
   */
  setMusic(id: MusicId, options?: MusicOptions): void;
  /** Lower the music under dialogue and reading, and raise it again after. */
  setMusicDucked(ducked: boolean): void;
  applySettings(settings: GameSettings): void;
  /** The page is hidden: pause every sound until unlock() is called again. */
  suspend(): void;
  /**
   * Play a film's music (a teaser's cue sheet) from `from` seconds, in place
   * of any other music; it follows the music volume and mute like all music.
   */
  playFilmScore(sections: readonly FilmSection[], duration: number, from: number): void;
  /** Stop a film's music (paused, skipped or ended); other music is left alone. */
  stopFilmScore(): void;
  dispose(): void;
}

// ── Analytics (anonymous, optional) ────────────────────────────────────────
export type AnalyticsEvent =
  | { name: 'ChapterStarted'; props: { chapterId: string } }
  | { name: 'ChapterCompleted'; props: { chapterId: string; minutesBucket: string } }
  | { name: 'PuzzleAttempted'; props: { puzzleId: string; attempt: number } }
  | { name: 'PuzzleCompleted'; props: { puzzleId: string; attempts: number; hintsUsed: number } }
  | { name: 'HintRequested'; props: { puzzleId: string; tier: number } }
  | { name: 'AccessibilityFeatureEnabled'; props: { feature: string } }
  | { name: 'SaveRestored'; props: { fromSchemaVersion: number } }
  | { name: 'OptionalQuestCompleted'; props: { questId: string } };

export interface AnalyticsProvider {
  readonly name: string;
  track(event: AnalyticsEvent): void;
}

// ── Future extension points (interfaces only; see docs/future-aws.md) ──────
export interface SyncProvider {
  readonly enabled: boolean;
  push(saves: readonly SaveGame[]): Promise<void>;
  pull(profileId: string): Promise<SaveGame[]>;
}

export interface AuthProvider {
  readonly mode: 'local-only' | 'cloud';
  currentUserId(): Promise<string | null>;
}

export interface StudyGuide {
  readonly available: boolean;
  ask(
    question: string,
    context: { chapterId: string; approvedSourceIds: readonly string[] },
  ): Promise<GuideAnswer>;
}

// ── Misc ───────────────────────────────────────────────────────────────────
export interface Clock {
  now(): number;
}
