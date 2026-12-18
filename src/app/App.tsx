import { useEffect, useMemo, useRef, useState } from 'react';
import { ChapterLoadError } from '@/content';
import type { GameSettings } from '@/domain/settings';
import type { Chapter } from '@/domain/chapter';
import type { PlayerProfile } from '@/domain/profile';
import { replayFrom } from '@/domain/decisions';
import { shouldPlayTeaser } from '@/domain/teaser';
import { useStore } from '@/features/common/hooks';
import { Captions } from '@/features/hud/Hud';
import { GameScreen } from '@/features/game/GameScreen';
import { prefersReducedMotionSetting, useSystemReducedMotion } from '@/features/game/motion';
import { ChapterSelect } from '@/features/menu/ChapterSelect';
import { TitleScreen } from '@/features/menu/TitleScreen';
import { ProfileScreen } from '@/features/profiles/ProfileScreen';
import { SettingsPanel } from '@/features/settings/SettingsPanel';
import { TeaserPlayer } from '@/features/teaser/TeaserPlayer';
import { attachGamepadNavigation } from '@/infrastructure/input/gamepad-navigation';
import { attachGamepad } from '@/infrastructure/input/gamepad-source';
import { attachKeyboard } from '@/infrastructure/input/keyboard-source';
import { ErrorBoundary } from './ErrorBoundary';
import { GameRuntime } from './game-runtime';
import { leaveRun, prepareReplay } from './run-handover';
import type { AppServices } from './services';
import {
  isStaleChunkError,
  navigateToFreshBuild,
  pageNavigation,
  withoutStaleReloadParam,
} from './stale-build';
import { updatesAtOnce } from './update-policy';

type Screen =
  | { name: 'title' }
  | { name: 'profiles' }
  | { name: 'chapters'; profile: PlayerProfile }
  | { name: 'loading' }
  | { name: 'game'; runtime: GameRuntime }
  | { name: 'teaser'; chapter: Chapter; profile: PlayerProfile; then: 'chapter' | 'chapters' }
  | { name: 'error'; message: string; details: string[] }
  | { name: 'stale' };

/** Apply accessibility settings to the document root (CSS reads these). */
export function applySettingsToDocument(
  settings: GameSettings,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.contrast = settings.highContrast ? 'high' : 'normal';
  root.dataset.font = settings.font;
  root.dataset.motion = prefersReducedMotionSetting(settings.reducedMotion) ? 'reduce' : 'full';
  root.style.setProperty('--text-scale', String(settings.textScale));
  // CSS can't compare a custom property, so large text gets its own flag.
  root.dataset.text = settings.textScale >= 1.5 ? 'large' : 'normal';
}

function createKeyboardAttacher(services: AppServices) {
  return (isWorldFocused: () => boolean) =>
    attachKeyboard(services.input, () => services.settings.current.keyBindings, isWorldFocused);
}

export function App({ services }: { services: AppServices }) {
  const [screen, setScreen] = useState<Screen>({ name: 'title' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(settingsOpen);
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);
  const settings = useStore(services.settings.store);

  // Re-apply when the device's reduced-motion preference changes, too.
  const systemReducedMotion = useSystemReducedMotion();
  useEffect(() => {
    applySettingsToDocument(settings);
  }, [settings, systemReducedMotion]);

  // The recovery flag stays in the address bar until a chapter really starts.
  // Clearing it sooner would let a build that is still broken reload in a loop.
  useEffect(() => {
    if (screen.name !== 'game' && screen.name !== 'teaser') return;
    const next = withoutStaleReloadParam(pageNavigation.href());
    if (next) window.history.replaceState(window.history.state, '', next);
  }, [screen.name]);

  // A waiting new version is swapped in at once outside a chapter (in one, the
  // pause menu offers it): see update-policy.ts.
  const updateWaiting = useStore(services.notices).updateAvailable;
  useEffect(() => {
    if (updateWaiting && services.applyUpdate && updatesAtOnce(screen.name))
      void services.applyUpdate();
  }, [updateWaiting, screen.name, services]);

  // The gamepad drives menus and dialogue whenever the world isn't taking movement.
  const screenRef = useRef(screen);
  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);
  useEffect(() => {
    document.title = services.config.title;
    const detachPad = attachGamepad(services.input);
    const detachNav = attachGamepadNavigation(
      services.input,
      () => {
        const s = screenRef.current;
        return s.name === 'game' && s.runtime.ui.explorationAllowed && !settingsOpenRef.current;
      },
      () => screenRef.current.name === 'game' && !settingsOpenRef.current,
    );
    return () => {
      detachNav();
      detachPad();
    };
  }, [services]);

  // Sound may start only after a user gesture (autoplay policies). Every
  // press or key tries, so music the browser blocked starts on the next one;
  // a hidden page is silent until it is shown again.
  useEffect(() => {
    const { audio } = services;
    const unlock = (): void => void audio.unlock();
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') audio.suspend();
      else unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', onVisibility);
      audio.dispose();
    };
  }, [services]);

  // The menus have the home music (the oud and qanun), from the title to the
  // chapter list; a chapter and a teaser choose their own.
  const inMenus =
    screen.name === 'title' || screen.name === 'profiles' || screen.name === 'chapters';
  useEffect(() => {
    if (inMenus) services.audio.setMusic('home');
  }, [inMenus, services]);

  const keyboard = useMemo(() => createKeyboardAttacher(services), [services]);

  const launch = async (
    profile: PlayerProfile,
    chapter: Chapter,
    restored: ConstructorParameters<typeof GameRuntime>[3],
    resume: ConstructorParameters<typeof GameRuntime>[5] = null,
  ) => {
    const current = await services.profiles.touch(profile);
    const runtime = new GameRuntime(
      services,
      chapter,
      current,
      restored,
      (id) => {
        void services.profiles.markChapterComplete(current, id);
      },
      resume,
    );
    setScreen({ name: 'game', runtime });
  };

  const failed = (error: unknown) => {
    // A missing chunk of this build is a deploy the open page has not loaded yet.
    // One navigation picks up the new build. A chapter that fails its own checks
    // still says "Couldn't start".
    if (isStaleChunkError(error) && navigateToFreshBuild(services.applyUpdate)) return;
    services.logger.error('Chapter failed to start', error);
    if (isStaleChunkError(error)) {
      setScreen({ name: 'stale' });
      return;
    }
    setScreen({
      name: 'error',
      message: 'This chapter could not be loaded. Please try again.',
      details: error instanceof ChapterLoadError && services.config.isDev ? error.issues : [],
    });
  };

  const startChapter = async (profile: PlayerProfile, chapterId: string, saveId: string | null) => {
    setScreen({ name: 'loading' });
    try {
      const chapter = await services.chapters.load(chapterId);
      let restored = null;
      if (saveId) {
        const result = await services.saves.load(saveId);
        if (!result.ok) {
          setScreen({ name: 'error', message: result.message, details: [] });
          return;
        }
        restored = { save: result.save, fromVersion: result.fromVersion };
      }
      // A new game opens with the chapter's teaser, the first time only.
      if (shouldPlayTeaser(chapter, profile, restored !== null)) {
        setScreen({ name: 'teaser', chapter, profile, then: 'chapter' });
        return;
      }
      await launch(profile, chapter, restored);
    } catch (error) {
      failed(error);
    }
  };

  const watchTeaser = async (profile: PlayerProfile, chapterId: string) => {
    setScreen({ name: 'loading' });
    try {
      const chapter = await services.chapters.load(chapterId);
      if (!chapter.teaser) {
        setScreen({ name: 'chapters', profile });
        return;
      }
      setScreen({ name: 'teaser', chapter, profile, then: 'chapters' });
    } catch (error) {
      failed(error);
    }
  };

  const teaserDone = async (s: Extract<Screen, { name: 'teaser' }>) => {
    try {
      // Watched or skipped, it isn't played again on its own.
      const profile = await services.profiles.markTeaserSeen(s.profile, s.chapter.id);
      if (s.then === 'chapters') {
        setScreen({ name: 'chapters', profile });
        return;
      }
      await launch(profile, s.chapter, null);
    } catch (error) {
      failed(error);
    }
  };

  const quitGame = async () => {
    if (screen.name !== 'game') return;
    const { runtime } = screen;
    runtime.dispose();
    const profiles = await services.profiles.list();
    const profile = profiles.find((p) => p.id === runtime.profile.id) ?? runtime.profile;
    setScreen({ name: 'chapters', profile });
  };

  // From the summary: the chapter after this one, by the chapter list's New game path.
  const nextChapter = async (runtime: GameRuntime, chapterId: string) => {
    const profile = await leaveRun(services, runtime);
    await startChapter(profile, chapterId, null);
  };

  // From the summary: play the chapter again from the moment a choice was put to the
  // player. The new run is saved in its own slot, so the finished run's autosave and
  // manual saves are never written to.
  const tryAgain = async (runtime: GameRuntime, choiceId: string) => {
    if (!replayFrom(runtime.session.state, choiceId)) return;
    setScreen({ name: 'loading' });
    try {
      const start = await prepareReplay(services, runtime, choiceId);
      if (!start) return;
      await launch(start.profile, start.chapter, start.restored, start.resume);
    } catch (error) {
      failed(error);
    }
  };

  return (
    <ErrorBoundary logger={services.logger} onReset={() => setScreen({ name: 'title' })}>
      {screen.name === 'title' && (
        <TitleScreen
          onPlay={() => setScreen({ name: 'profiles' })}
          onSettings={() => setSettingsOpen(true)}
        />
      )}
      {screen.name === 'profiles' && (
        <ProfileScreen
          onSelect={(profile) => setScreen({ name: 'chapters', profile })}
          onBack={() => setScreen({ name: 'title' })}
        />
      )}
      {screen.name === 'chapters' && (
        <ChapterSelect
          profile={screen.profile}
          onStart={(chapterId, saveId) => void startChapter(screen.profile, chapterId, saveId)}
          onWatchTeaser={(chapterId) => void watchTeaser(screen.profile, chapterId)}
          onBack={() => setScreen({ name: 'profiles' })}
        />
      )}
      {screen.name === 'loading' && (
        <main className="screen" aria-busy="true">
          <p role="status">Loading…</p>
        </main>
      )}
      {screen.name === 'stale' && (
        <main className="screen error-screen">
          <h1>A new version is ready</h1>
          <p role="alert">
            This page is still running the previous version, so the chapter could not load. Reload
            to play the new one.
          </p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => {
              void (async () => {
                await services.applyUpdate?.();
                pageNavigation.reload();
              })();
            }}
          >
            Reload
          </button>
        </main>
      )}
      {screen.name === 'error' && (
        <main className="screen error-screen">
          <h1>Couldn’t start</h1>
          <p role="alert">{screen.message}</p>
          {screen.details.length > 0 && (
            <ul className="dev-details">
              {screen.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="button button--primary"
            onClick={() => setScreen({ name: 'title' })}
          >
            Back to title
          </button>
        </main>
      )}
      {screen.name === 'teaser' && screen.chapter.teaser && (
        <TeaserPlayer
          teaser={screen.chapter.teaser}
          record={screen.chapter.records.find((r) => r.id === screen.chapter.teaser?.recordId)}
          label={`Chapter ${screen.chapter.number} teaser: ${screen.chapter.title}`}
          onDone={() => void teaserDone(screen)}
        />
      )}
      {screen.name === 'game' && (
        <GameScreen
          runtime={screen.runtime}
          attachKeyboard={keyboard}
          onOpenSettings={() => setSettingsOpen(true)}
          onQuit={() => void quitGame()}
          onNextChapter={(id) => void nextChapter(screen.runtime, id)}
          onTryAgain={(id) => void tryAgain(screen.runtime, id)}
        />
      )}
      {inMenus && <Captions fixed />}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </ErrorBoundary>
  );
}
