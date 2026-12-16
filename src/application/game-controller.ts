import type { Appearance } from '@/domain/characters';
import { evaluate } from '@/domain/conditions';
import { playerMarks } from '@/domain/looks';
import { musicOf } from '@/domain/music';
import { sightedNow } from '@/domain/sight';
import { weatherOf } from '@/domain/weather';
import type { DomainEvent } from '@/domain/events';
import { MOVEMENT_SPEEDS, type GameSettings } from '@/domain/settings';
import type { DecisionResume, GameState } from '@/domain/state/game-state';
import { inRect, parseLayout, tileAt, type TileGrid } from '@/domain/world';
import type { TypedEventBus } from '@/shared/event-bus';
import type { Logger } from '@/shared/logger';
import type { AnalyticsService } from './analytics';
import { footstepSurface } from './footsteps';
import type { DialogueController } from './dialogue-controller';
import type { GameSession } from './game-session';
import { musicDucked, musicWithPanel } from './music';
import type {
  AudioPort,
  MusicId,
  WorldConversation,
  WorldEmphasis,
  WorldEvent,
  WorldPort,
} from './ports';
import type { PuzzleController } from './puzzle-controller';
import { timeOfDayLabel } from './time-of-day';
import type { UiStore } from './ui-store';
import {
  buildSceneModel,
  destinations,
  findScene,
  lightingOf,
  VERB_LABELS,
  visibleEntities,
  type Destination,
} from './world-model';

/**
 * The boundary between the world (Phaser adapter), the story (session +
 * domain) and the UI (UiStore → React):
 *
 *   Phaser adapter ──WorldEvent──▶ GameController ──effects──▶ GameSession
 *        ▲                              │  ▲                        │
 *        └──────── WorldPort ◀──────────┘  └──── DomainEvent bus ◀──┘
 *                                       │
 *                                       └──▶ UiStore ──▶ React
 *
 * Requests that need the screen (open a puzzle, change scene, start a
 * conversation, show a panel) are queued while something modal is open and
 * run in order once it closes, so content can chain them safely.
 */
export interface GameControllerDeps {
  session: GameSession;
  bus: TypedEventBus<DomainEvent>;
  ui: UiStore;
  dialogue: DialogueController;
  puzzles: PuzzleController;
  audio: AudioPort;
  analytics: AnalyticsService;
  settings: () => GameSettings;
  reducedMotion: () => boolean;
  playerAppearance: Appearance;
  logger: Logger;
  onChapterComplete?: (chapterId: string) => void;
}

type RequestEvent = Extract<
  DomainEvent,
  { type: 'SceneTransitionRequested' | 'PuzzleRequested' | 'DialogueRequested' | 'PanelRequested' }
>;

export class GameController {
  private world: WorldPort | null = null;
  private readonly deferred: RequestEvent[] = [];
  /** A "Go to…" destination chosen while the next place was still loading. */
  private pendingTravel: string | null = null;
  /**
   * The "Go to…" walk under way. A conversation, the journal or anything else
   * that stops the walk halfway does not end it: the walk goes on once the
   * player is free to move. It ends on arriving, when there is no way there,
   * or when the player takes the controls.
   */
  private routeTarget: string | null = null;
  private wasAllowed = true;
  private readonly unsubscribers: Array<() => void> = [];
  private entitiesKey = '';
  private playerMarksKey = '';
  private weatherKey = '';
  /** The music last asked for, and in which place (null until a place has loaded). */
  private musicKey: { sceneId: string; music: MusicId } | null = null;
  private ducked = false;
  private lastStoryState: GameState | null = null;
  private disposed = false;
  private chapterStarted = false;
  /** A decision to put to the player again, once the place has loaded (replay). */
  private pendingResume: DecisionResume | null = null;
  /** The last thing interacted with — where a discovery is shown in the world. */
  private lastInteracted: string | null = null;

  constructor(private readonly deps: GameControllerDeps) {
    const { bus, session, ui } = deps;
    this.unsubscribers.push(
      bus.onAny((event) => this.onDomainEvent(event)),
      session.store.subscribe(() => {
        this.refreshEntities();
        this.syncMusic();
      }),
      ui.subscribe(() => {
        this.syncControls();
        this.syncMusic();
      }),
    );
  }

  // ── World lifecycle ─────────────────────────────────────────────────────
  async attachWorld(world: WorldPort): Promise<void> {
    this.world = world;
    this.applyMotionSettings();
    const { session } = this.deps;
    const opening = !session.state.flags['chapter:opened'];
    if (opening && !this.chapterStarted) {
      this.chapterStarted = true;
      session.publish([{ type: 'ChapterStarted', chapterId: session.chapter.id }]);
    }
    await this.loadCurrentScene();
    if (opening && !session.state.flags['chapter:opened']) {
      session.dispatch([
        { type: 'setFlag', flag: 'chapter:opened', value: true },
        ...session.chapter.opening,
      ]);
    }
    this.applyPendingResume();
  }

  /** Replaying from a choice: put it to the player again as soon as the world is up. */
  resumeDecision(resume: DecisionResume): void {
    this.pendingResume = resume;
    if (this.world) this.applyPendingResume();
  }

  private applyPendingResume(): void {
    const resume = this.pendingResume;
    if (!resume) return;
    this.pendingResume = null;
    switch (resume.kind) {
      case 'dialogue':
        this.deps.dialogue.resumeAt(resume.dialogueId, resume.nodeId);
        break;
      case 'conversation':
        this.deps.dialogue.start(resume.dialogueId);
        break;
      case 'puzzle':
        this.deps.puzzles.open(resume.puzzleId);
        break;
    }
  }

  /**
   * Record that play resumed from a save (published once subscribers exist),
   * and say so if the save came from a different version of the chapter.
   */
  noteRestored(saveId: string, fromSchemaVersion: number, contentVersion: string): void {
    const { session, ui, logger } = this.deps;
    session.publish([{ type: 'SaveRestored', saveId, fromSchemaVersion }]);
    if (contentVersion !== session.chapter.contentVersion) {
      logger.info(
        `Save ${saveId} was made with content ${contentVersion}; chapter is ${session.chapter.contentVersion}`,
      );
      ui.pushToast(
        'This save was made with an earlier version of this chapter. If anything seems out of place, starting the chapter again will fix it.',
        'info',
        'Note',
      );
    }
  }

  detachWorld(): void {
    this.world = null;
  }

  applyMotionSettings(): void {
    this.world?.setMotion({
      reducedMotion: this.deps.reducedMotion(),
      tilesPerSecond: MOVEMENT_SPEEDS[this.deps.settings().movementSpeed],
    });
  }

  private async loadCurrentScene(): Promise<void> {
    const { session, ui, audio } = this.deps;
    const scene = findScene(session.chapter, session.state.sceneId);
    ui.setTransitioning(true);
    try {
      const model = buildSceneModel(session.chapter, session.state, this.deps.playerAppearance);
      this.entitiesKey = JSON.stringify(model.entities);
      this.playerMarksKey = model.player.marks.join(',');
      this.weatherKey = model.weather;
      await this.world?.loadScene(model);
      audio.setAmbience(scene.ambience);
      this.syncMusic(true);
      ui.announce(`${scene.name}. ${scene.description}`);
      ui.showPlace(scene.name);
    } catch (error) {
      this.deps.logger.error('Scene failed to load', error);
      ui.setFatalError(
        'This area could not be loaded. Your progress is saved — try returning to the menu.',
      );
    } finally {
      ui.setTransitioning(false);
      this.noteSights();
      this.flushDeferred();
      // Story state may already satisfy a state trigger in the new place.
      this.queueStateTriggers();
      this.travelIfPending();
    }
  }

  // ── Input from the world / UI ───────────────────────────────────────────
  handleWorldEvent = (event: WorldEvent): void => {
    if (this.disposed) return;
    switch (event.type) {
      case 'playerMoved':
        this.deps.session.updatePlayer(event.x, event.y, event.facing);
        this.noteSights();
        break;
      case 'focusChanged':
        this.updateFocus(event.entityId);
        break;
      case 'exitReached':
        this.routeTarget = null;
        this.useExit(event.exitId);
        break;
      case 'tileEntered':
        this.checkTriggers(event.x, event.y, event.auto === true);
        break;
      case 'arrived':
        this.routeTarget = null;
        this.arrived(event.targetId);
        break;
      case 'travelCancelled':
        this.routeTarget = null;
        break;
      case 'unreachable':
        this.routeTarget = null;
        this.deps.ui.pushToast('You can’t get there from here yet.', 'info', 'Not yet');
        break;
      case 'footstep':
        this.footstep(event.x, event.y);
        break;
      case 'sceneReady':
        break;
    }
  };

  /** The player is seeing the place from a new spot: remember what is in sight. */
  private noteSights(): void {
    const { session } = this.deps;
    const scene = findScene(session.chapter, session.state.sceneId);
    session.noteSighted(sightedNow(scene, session.state));
  }

  private grid: { sceneId: string; grid: TileGrid } | null = null;

  /** A footstep sounds like the ground it lands on. */
  private footstep(x: number, y: number): void {
    const { session, audio } = this.deps;
    const sceneId = session.state.sceneId;
    if (this.grid?.sceneId !== sceneId)
      this.grid = { sceneId, grid: parseLayout(findScene(session.chapter, sceneId)) };
    audio.playFootstep(footstepSurface(tileAt(this.grid.grid, x, y)));
  }

  interactFocused(): void {
    const focus = this.deps.ui.getState().focus;
    if (focus) this.interact(focus.entityId);
  }

  interact(entityId: string): void {
    const { session, ui, dialogue, audio } = this.deps;
    if (!ui.explorationAllowed) return;
    const scene = findScene(session.chapter, session.state.sceneId);
    const entity = scene.entities.find((e) => e.id === entityId);
    if (!entity?.interaction || !evaluate(entity.visibleWhen, session.state)) return;
    audio.playSfx('interact');
    this.lastInteracted = entityId;
    const { interaction } = entity;
    if (!evaluate(interaction.requires, session.state)) {
      ui.pushToast(interaction.blockedText ?? 'Not right now.', 'info', 'Note');
      return;
    }
    if (interaction.effects.length > 0) session.dispatch(interaction.effects);
    if (interaction.dialogue) dialogue.start(interaction.dialogue);
  }

  /** "Go to…" — walk (or jump) to an entity or exit, then use it. */
  travelTo(targetId: string): void {
    const { ui } = this.deps;
    if (!ui.explorationAllowed && ui.getState().overlay !== 'goto') return;
    ui.closeOverlay();
    // The list already offers the new place, but the world still shows the old
    // one until its art has loaded: go once it has.
    if (ui.getState().transitioning) {
      this.pendingTravel = targetId;
      return;
    }
    this.routeTarget = targetId;
    this.world?.travelTo(targetId, this.deps.settings().instantTravel);
  }

  /** A tap on the world (from the on-screen controls): walk to what's there. */
  pointAt(pageX: number, pageY: number): void {
    if (!this.deps.ui.explorationAllowed) return;
    this.routeTarget = null;
    this.world?.pointAt(pageX, pageY);
  }

  private travelIfPending(): void {
    const target = this.pendingTravel;
    this.pendingTravel = null;
    if (target && !this.isBusy()) {
      this.routeTarget = target;
      this.world?.travelTo(target, this.deps.settings().instantTravel);
    }
  }

  destinations(): Destination[] {
    return destinations(this.deps.session.chapter, this.deps.session.state);
  }

  /** Engine-level chapter ending: connection → reflection → summary. */
  panelFinished(panel: 'scripture-connection' | 'reflection' | 'summary'): void {
    const { session, ui } = this.deps;
    if (panel === 'scripture-connection') {
      session.dispatch([{ type: 'setFlag', flag: 'seen:scripture-connection', value: true }]);
      ui.setPanel('reflection');
    } else if (panel === 'reflection') {
      session.dispatch([{ type: 'completeChapter' }]);
      ui.setPanel('summary');
    } else {
      ui.setPanel(null);
      this.flushDeferred();
    }
  }

  closePuzzle(): void {
    this.deps.puzzles.close();
    this.flushDeferred();
  }

  tick(ms: number): void {
    if (this.deps.ui.getState().overlay === 'pause') return;
    this.deps.session.addPlayTime(ms);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribers.forEach((u) => u());
    this.world = null;
    // The place's sounds end with the chapter; the menus choose the next music.
    this.deps.audio.setAmbience('none');
    if (this.ducked) this.deps.audio.setMusicDucked(false);
  }

  // ── Internals ───────────────────────────────────────────────────────────
  private arrived(targetId: string): void {
    const { session } = this.deps;
    const scene = findScene(session.chapter, session.state.sceneId);
    if (scene.exits.some((x) => x.id === targetId)) this.useExit(targetId);
    else if (scene.entities.some((e) => e.id === targetId)) this.interact(targetId);
  }

  private updateFocus(entityId: string | null): void {
    const { session, ui } = this.deps;
    if (!entityId) {
      ui.setFocus(null);
      return;
    }
    const scene = findScene(session.chapter, session.state.sceneId);
    const entity = scene.entities.find((e) => e.id === entityId);
    if (!entity?.interaction) {
      ui.setFocus(null);
      return;
    }
    ui.setFocus({ entityId, label: entity.label, verb: VERB_LABELS[entity.interaction.verb] });
  }

  private useExit(exitId: string): void {
    const { session, ui, dialogue } = this.deps;
    if (!ui.explorationAllowed) return;
    const scene = findScene(session.chapter, session.state.sceneId);
    const exit = scene.exits.find((x) => x.id === exitId);
    if (!exit) return;
    if (!evaluate(exit.requires, session.state)) {
      if (exit.blockedDialogue) dialogue.start(exit.blockedDialogue);
      else ui.pushToast(exit.blockedText ?? 'You can’t go that way yet.', 'info', 'Not yet');
      return;
    }
    this.deps.audio.playSfx('door');
    session.dispatch(exit.effects);
    void this.changeScene(exit.to.scene, exit.to.spawn);
  }

  /**
   * Area triggers on the tile the player just entered. `auto` is a walk the
   * game is doing (a "Go to…" or a tap), where passing a person on the way
   * does not start their conversation (`Trigger.greets`).
   */
  private checkTriggers(x: number, y: number, auto = false): void {
    const { session } = this.deps;
    const scene = findScene(session.chapter, session.state.sceneId);
    for (const trigger of scene.triggers) {
      if (!trigger.area || !inRect(x, y, trigger.area)) continue;
      if (auto && trigger.greets) continue;
      if (session.state.flags[trigger.onceFlag]) continue;
      if (!evaluate(trigger.when, session.state)) continue;
      session.dispatch([
        { type: 'setFlag', flag: trigger.onceFlag, value: true },
        ...trigger.effects,
      ]);
    }
  }

  private stateCheckQueued = false;

  /** State triggers: evaluated (once per burst of events) after the story changes. */
  private queueStateTriggers(): void {
    if (this.stateCheckQueued) return;
    this.stateCheckQueued = true;
    queueMicrotask(() => {
      this.stateCheckQueued = false;
      if (this.disposed || this.deps.ui.getState().transitioning) return;
      const { session } = this.deps;
      const scene = findScene(session.chapter, session.state.sceneId);
      for (const trigger of scene.triggers) {
        if (trigger.area || session.state.flags[trigger.onceFlag]) continue;
        if (!evaluate(trigger.when, session.state)) continue;
        session.dispatch([
          { type: 'setFlag', flag: trigger.onceFlag, value: true },
          ...trigger.effects,
        ]);
      }
    });
  }

  private async changeScene(sceneId: string, spawnId: string): Promise<void> {
    this.routeTarget = null;
    this.deps.session.enterScene(sceneId, spawnId);
    await this.loadCurrentScene();
  }

  private isBusy(): boolean {
    const s = this.deps.ui.getState();
    return (
      this.deps.dialogue.isActive || s.puzzleId !== null || s.transitioning || s.panel !== null
    );
  }

  private flushDeferred(): void {
    while (this.deferred.length > 0 && !this.isBusy()) {
      this.runRequest(this.deferred.shift() as RequestEvent);
    }
  }

  private runRequest(event: RequestEvent): void {
    switch (event.type) {
      case 'SceneTransitionRequested':
        void this.changeScene(event.sceneId, event.spawnId);
        break;
      case 'PuzzleRequested':
        this.deps.puzzles.open(event.puzzleId);
        break;
      case 'DialogueRequested':
        this.deps.dialogue.start(event.dialogueId);
        break;
      case 'PanelRequested':
        if (event.panel === 'journal') this.deps.ui.openOverlay('journal');
        else if (event.panel === 'satchel') this.deps.ui.openOverlay('satchel');
        else this.deps.ui.setPanel(event.panel);
        break;
    }
  }

  private onDomainEvent(event: DomainEvent): void {
    const { ui, audio, session, analytics } = this.deps;
    const chapter = session.chapter;
    const emphasis = emphasisFor(event, this.lastInteracted);
    if (emphasis) this.world?.emphasize(emphasis);
    analytics.fromDomainEvent(event, {
      playTimeMs: session.state.playTimeMs,
      isSideQuest: (id) => chapter.quests.some((q) => q.id === id && q.kind === 'side'),
    });
    if (
      event.type === 'ClueDiscovered' ||
      event.type === 'FlagChanged' ||
      event.type === 'ItemCollected' ||
      event.type === 'ItemRemoved' ||
      event.type === 'PuzzleCompleted' ||
      event.type === 'ChoiceRecorded' ||
      event.type === 'SceneEntered'
    ) {
      this.queueStateTriggers();
    }
    switch (event.type) {
      case 'SceneTransitionRequested':
      case 'PuzzleRequested':
      case 'DialogueRequested':
      case 'PanelRequested':
        this.deferred.push(event);
        // Defer to a microtask so the effect batch that produced this finishes first.
        queueMicrotask(() => this.flushDeferred());
        break;
      case 'ConversationCompleted':
        queueMicrotask(() => this.flushDeferred());
        break;
      case 'MessageRequested':
        ui.pushToast(event.text, event.tone, event.tone === 'warning' ? 'Careful' : 'Note');
        break;
      case 'SoundRequested':
        audio.playSfx(event.sound as Parameters<typeof audio.playSfx>[0]);
        break;
      case 'ItemCollected': {
        const item = chapter.items.find((i) => i.id === event.itemId);
        ui.pushToast(
          `${item?.name ?? event.itemId}${event.quantity > 1 ? ` ×${event.quantity}` : ''}`,
          'success',
          'Received',
        );
        audio.playSfx('item');
        break;
      }
      case 'ItemRemoved': {
        if (ui.getState().puzzleId) break; // packing removes many items at once; the puzzle UI explains it
        const item = chapter.items.find((i) => i.id === event.itemId);
        ui.pushToast(
          `${item?.name ?? event.itemId}${event.quantity > 1 ? ` ×${event.quantity}` : ''}`,
          'info',
          'Used',
        );
        break;
      }
      case 'ClueDiscovered': {
        const clue = chapter.clues.find((c) => c.id === event.clueId);
        ui.pushToast(clue?.title ?? 'A new clue', 'success', 'New clue');
        audio.playSfx('discover');
        break;
      }
      case 'JournalEntryUnlocked': {
        const entry = chapter.journal.find((j) => j.id === event.entryId);
        if (entry && entry.category !== 'people') ui.pushToast(entry.title, 'info', 'Journal');
        break;
      }
      case 'QuestStarted': {
        const quest = chapter.quests.find((q) => q.id === event.questId);
        ui.pushToast(
          quest?.name ?? event.questId,
          'success',
          quest?.kind === 'side' ? 'Side quest' : 'New quest',
        );
        audio.playSfx('quest');
        break;
      }
      case 'QuestStageAdvanced': {
        const quest = chapter.quests.find((q) => q.id === event.questId);
        const stage = quest?.stages.find((s) => s.id === event.toStage);
        if (stage) ui.pushToast(stage.title, 'info', 'Next step');
        break;
      }
      case 'QuestCompleted':
      case 'QuestFailed': {
        const quest = chapter.quests.find((q) => q.id === event.questId);
        const outcome = quest?.outcomes.find((o) => o.id === event.outcomeId);
        ui.pushToast(`${quest?.name ?? ''}: ${outcome?.title ?? ''}`, 'success', 'Quest resolved');
        audio.playSfx('quest');
        break;
      }
      case 'CounterChanged':
        if (
          chapter.timeCounter &&
          event.counter === chapter.timeCounter &&
          timeOfDayLabel(event.from) !== timeOfDayLabel(event.to)
        ) {
          ui.pushToast(
            `It is now ${timeOfDayLabel(event.to).toLowerCase()}.`,
            'narration',
            'Time passes',
          );
        }
        break;
      case 'PuzzleCompleted':
        audio.playSfx('solved');
        break;
      case 'ChapterCompleted':
        this.deps.onChapterComplete?.(event.chapterId);
        break;
      default:
        break;
    }
    // Keep the world's light in step with the story clock and the lamp.
    if (
      (event.type === 'CounterChanged' && event.counter === chapter.timeCounter) ||
      ((event.type === 'ItemCollected' || event.type === 'ItemRemoved') &&
        event.itemId === chapter.lightItem)
    ) {
      this.world?.setLighting(lightingOf(chapter, session.state));
    }
    // Re-render the dialogue so choice availability tracks state changes.
    if (
      this.deps.dialogue.isActive &&
      (event.type === 'ItemRemoved' || event.type === 'FlagChanged')
    ) {
      this.deps.dialogue.render();
    }
  }

  private refreshEntities(): void {
    if (!this.world || this.deps.ui.getState().transitioning) return;
    const { session } = this.deps;
    // Position updates arrive often; only story changes can alter visibility.
    const prev = this.lastStoryState;
    const next = session.state;
    this.lastStoryState = next;
    if (prev && !storyChanged(prev, next)) return;
    const marks = playerMarks(session.chapter.playerLooks, session.state);
    const marksKey = marks.join(',');
    if (marksKey !== this.playerMarksKey) {
      this.playerMarksKey = marksKey;
      this.world.setPlayerMarks(marks);
    }
    const scene = findScene(session.chapter, session.state.sceneId);
    const weather = weatherOf(scene, session.state);
    if (weather !== this.weatherKey) {
      this.weatherKey = weather;
      this.world.setWeather(weather);
    }
    this.noteSights();
    const entities = visibleEntities(session.chapter, scene, session.state);
    const key = JSON.stringify(entities);
    if (key === this.entitiesKey) return;
    this.entitiesKey = key;
    this.world.updateEntities(entities);
  }

  /**
   * The music follows the place, the story within it (musicChanges: tension
   * that stops when the storm calms, with a moment's silence first) and the
   * ending's panels; it is lowered under dialogue and reading. The port is
   * only told about real changes.
   */
  private syncMusic(sceneLoaded = false): void {
    if (this.disposed) return;
    const { session, ui, audio } = this.deps;
    const state = ui.getState();
    const duck = musicDucked(state);
    if (duck !== this.ducked) {
      this.ducked = duck;
      audio.setMusicDucked(duck);
    }
    // Until the first place has loaded, the music waits for it.
    if (!sceneLoaded && !this.musicKey) return;
    const scene = findScene(session.chapter, session.state.sceneId);
    const now = musicOf(scene, session.state);
    const music = musicWithPanel(now.music, state.panel);
    const prev = this.musicKey;
    if (prev?.sceneId === scene.id && prev.music === music) return;
    // A moment's silence only for a change of story here, never on arrival.
    const silence = prev?.sceneId === scene.id && music === now.music ? now.silence : 0;
    this.musicKey = { sceneId: scene.id, music };
    if (silence > 0) audio.setMusic(music, { silence });
    else audio.setMusic(music);
  }

  private syncControls(): void {
    const allowed = this.deps.ui.explorationAllowed;
    this.world?.setControlsEnabled(allowed);
    if (allowed && !this.wasAllowed && this.routeTarget) {
      // Something stopped the walk halfway; carry on to where the player chose.
      this.world?.travelTo(this.routeTarget, this.deps.settings().instantTravel);
    }
    this.wasAllowed = allowed;
    this.syncConversation();
  }

  private conversationKey = '';

  /** Tell the world who is in the open conversation and who is speaking. */
  private syncConversation(): void {
    const { ui, session } = this.deps;
    const view = ui.getState().dialogue;
    let conversation: WorldConversation | null = null;
    if (view) {
      const scene = findScene(session.chapter, session.state.sceneId);
      const dialogue = session.chapter.dialogues.find((d) => d.id === view.dialogueId);
      const entityFor = (characterId: string | undefined): string | null =>
        characterId
          ? (scene.entities.find(
              (e) => e.characterId === characterId && evaluate(e.visibleWhen, session.state),
            )?.id ?? null)
          : null;
      conversation = {
        with: entityFor(dialogue?.characterId),
        speaking:
          view.speaker.kind === 'player'
            ? 'player'
            : view.speaker.kind === 'character'
              ? entityFor(view.speaker.id)
              : null,
        ...(view.moment ? { moment: true } : {}),
      };
    }
    const key = JSON.stringify(conversation);
    if (key === this.conversationKey) return;
    this.conversationKey = key;
    this.world?.setConversation(conversation);
  }
}

const STORY_KEYS: ReadonlyArray<keyof GameState> = [
  'sceneId',
  'flags',
  'counters',
  'inventory',
  'quests',
  'trust',
  'choices',
  'clues',
  'puzzles',
  'metCharacters',
  'conversations',
  'journal',
];

function storyChanged(a: GameState, b: GameState): boolean {
  return STORY_KEYS.some((k) => a[k] !== b[k]);
}

/** Which moments get a small flourish in the world (text feedback always comes too). */
export function emphasisFor(
  event: DomainEvent,
  lastInteracted: string | null,
): WorldEmphasis | null {
  switch (event.type) {
    case 'ClueDiscovered':
      return { kind: 'clue', at: lastInteracted };
    case 'ItemCollected':
      return { kind: 'item', at: null };
    case 'PuzzleCompleted':
      return { kind: 'solved', at: null };
    case 'QuestStarted':
    case 'QuestStageAdvanced':
      return { kind: 'objective', at: null };
    default:
      return null;
  }
}
