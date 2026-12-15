import { useEffect, useId, useRef, useState } from 'react';
import { buildChapterSummary } from '@/domain/chapter-summary';
import { evaluate } from '@/domain/conditions';
import type { ContentRecord } from '@/domain/content-records';
import { MAX_REFLECTION_LENGTH } from '@/domain/state/game-state';
import { formatPlayTime } from '../menu/ChapterSelect';
import { ContentBlock } from '../common/ContentBlock';
import { Disclosure } from '../common/Disclosure';
import { useStore } from '../common/hooks';
import { Modal } from '../common/Modal';
import type { GameRuntimeLike } from '../game/types';
import { useServices } from '../common/services';
import { KeyArtImage } from '../menu/KeyArtImage';

/**
 * Act 6 and 7: the Scripture Connection, an optional reflection, and the
 * chapter summary. Nothing here grades the player; comparisons describe
 * what they did and invite thought.
 */
export function ScriptureConnection({ runtime }: { runtime: GameRuntimeLike }) {
  const state = useStore(runtime.session.store);
  const { chapter } = runtime;
  const connection = chapter.scriptureConnection;
  const records = (ids: string[]) =>
    ids
      .map((id) => chapter.records.find((r) => r.id === id))
      .filter((r): r is ContentRecord => r !== undefined);
  const comparisons = connection.comparisons.filter((c) => evaluate(c.when, state));

  // The passage opens first: the Scripture text itself, then what the player did.
  // Everything else (the paraphrase, the question behind it, the world of the
  // story, how Christians have read it) stays in the page, closed, until asked for.
  const [passage, ...more] = connection.sections;
  const passageRecords = passage ? records(passage.recordIds) : [];
  const text = passageRecords.filter((r) => r.kind === 'scripture');
  const shown = text.length > 0 ? text : passageRecords;
  const rest = passageRecords.filter((r) => !shown.includes(r));

  return (
    <Modal title={connection.title} className="modal--full scripture-connection">
      <p className="lead">{connection.intro}</p>
      {passage && (
        <section
          className="connection-section connection-section--passage"
          aria-labelledby="sec-passage"
        >
          <h3 id="sec-passage">{passage.heading}</h3>
          {shown.map((r) => (
            <ContentBlock key={r.id} record={r} sources={chapter.sources} headingLevel={4} />
          ))}
        </section>
      )}
      <section
        className="connection-section connection-section--journey"
        aria-labelledby="sec-journey"
      >
        <h3 id="sec-journey">Your journey and the story</h3>
        <p className="meta-note">
          Questions to think about — there are no right or wrong scores here.
        </p>
        <ul className="comparisons">
          {comparisons.map((c) => (
            <li key={c.text}>{c.text}</li>
          ))}
        </ul>
      </section>
      <p className="meta-note">More about the story, to open when you want it:</p>
      {rest.length > 0 && (
        <Disclosure title={`${passage?.heading ?? 'The passage'}, in our own words`}>
          {rest.map((r) => (
            <ContentBlock key={r.id} record={r} sources={chapter.sources} headingLevel={4} />
          ))}
        </Disclosure>
      )}
      {more.map((section) => (
        <Disclosure key={section.heading} title={section.heading}>
          {records(section.recordIds).map((r) => (
            <ContentBlock key={r.id} record={r} sources={chapter.sources} headingLevel={4} />
          ))}
        </Disclosure>
      ))}
      <button
        type="button"
        className="button button--primary button--large"
        onClick={() => runtime.controller.panelFinished('scripture-connection')}
      >
        Continue
      </button>
    </Modal>
  );
}

export function ReflectionPanel({ runtime }: { runtime: GameRuntimeLike }) {
  const state = useStore(runtime.session.store);
  const [text, setText] = useState(state.reflection?.text ?? '');
  const id = useId();
  const prompts = runtime.chapter.summary.reflectionPrompts;
  return (
    <Modal title="Reflect" className="modal--wide">
      <p>
        Take a moment with one of these questions — in your head, out loud with someone, or written
        below.
      </p>
      <ul className="prompts">
        {prompts.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <label htmlFor={id}>Your reflection (optional)</label>
      <textarea
        id={id}
        rows={5}
        maxLength={MAX_REFLECTION_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-privacy`}
      />
      <p id={`${id}-privacy`} className="hint">
        Saved only on this device, in your journal. It is never sent anywhere or shared. (
        {text.length}/{MAX_REFLECTION_LENGTH})
      </p>
      <div className="button-row">
        <button
          type="button"
          className="button button--primary"
          onClick={() => {
            runtime.session.setReflection(text);
            runtime.controller.panelFinished('reflection');
          }}
        >
          {text.trim() ? 'Save and continue' : 'Continue'}
        </button>
      </div>
    </Modal>
  );
}

/** The chapter after this one that can be played, if the registry has one. */
function nextChapterAfter(
  list: readonly { id: string; number: number; title: string; available: boolean }[],
  currentId: string,
): { id: string; number: number; title: string } | null {
  const current = list.find((c) => c.id === currentId);
  if (!current) return null;
  const later = list.filter((c) => c.available && c.number > current.number);
  return later.sort((x, y) => x.number - y.number)[0] ?? null;
}

/**
 * The summary leads with what the player did: the journey, the choices (with
 * the other options there were, and a way to play a moment again) and what
 * followed. The rest stays in the page, closed. Nothing here grades anyone.
 */
export function ChapterSummary({
  runtime,
  onReturnToTitle,
  onNextChapter,
  onTryAgain,
}: {
  runtime: GameRuntimeLike;
  onReturnToTitle: () => void;
  /** Start the chapter after this one for the same player (the chapter list's New game). */
  onNextChapter?: (chapterId: string) => void;
  /** Replay the chapter from the moment a choice was put to the player. */
  onTryAgain?: (choiceId: string) => void;
}) {
  const state = useStore(runtime.session.store);
  const summary = buildChapterSummary(runtime.chapter, state);
  const { chapters, saves } = useServices();
  const art = chapters.list().find((c) => c.id === runtime.chapter.id)?.keyArt;
  const next = nextChapterAfter(chapters.list(), runtime.chapter.id);
  const [confirmNext, setConfirmNext] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmNext) confirmRef.current?.focus();
  }, [confirmNext]);

  // Same path as New game on the chapter list: asks first when that chapter has saves.
  const startNext = async (): Promise<void> => {
    if (!next || !onNextChapter) return;
    const { saves: existing } = await saves.list(runtime.profile.id);
    if (existing.some((s) => s.chapterId === next.id)) setConfirmNext(true);
    else onNextChapter(next.id);
  };

  return (
    // Opens on the dialog itself, at the top: focusing the first control (a Try this moment
    // again button, inside Your choices) would scroll Your journey out of sight.
    <Modal
      title={`Chapter complete: ${summary.chapterTitle}`}
      className="modal--full summary"
      initialFocus="container"
    >
      {art && (
        <KeyArtImage art={art} className="summary__art" sizes="(max-width: 50rem) 100vw, 46rem" />
      )}
      <p className="meta-note">{formatPlayTime(state.playTimeMs)}</p>
      <section aria-labelledby="sum-journey">
        <h3 id="sum-journey">Your journey</h3>
        <ul className="journey-timeline">
          {summary.recap.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>
      {summary.choices.length > 0 && (
        <section aria-labelledby="sum-choices">
          <h3 id="sum-choices">Your choices</h3>
          {onTryAgain && summary.choices.some((c) => c.canTryAgain) && (
            <p className="meta-note">
              Any moment can be played again, from that choice. Your finished game stays saved as it
              is.
            </p>
          )}
          <dl className="choices-list">
            {summary.choices.map((c) => (
              <div key={c.id}>
                <dt>{c.prompt}</dt>
                <dd>
                  <strong>{c.chosen}.</strong> {c.consequence}
                  {c.others.length > 0 && (
                    <>
                      <span className="choices-list__others-label">
                        {c.others.length === 1
                          ? 'The other option there was:'
                          : 'The other options there were:'}
                      </span>
                      <ul className="choices-list__others">
                        {c.others.map((o) => (
                          <li key={o}>{o}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {onTryAgain && c.canTryAgain && (
                    <button
                      type="button"
                      className="button button--small"
                      aria-label={`Try this moment again: ${c.prompt}`}
                      onClick={() => onTryAgain(c.id)}
                    >
                      Try this moment again
                    </button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section aria-labelledby="sum-consequences">
        <h3 id="sum-consequences">What happened because of your choices</h3>
        <ul>
          {summary.consequences.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </section>
      {summary.relationships.length > 0 && (
        <Disclosure title="People you met">
          <ul className="people-list">
            {summary.relationships.map((r) => (
              <li key={r.name}>
                <strong>{r.name}</strong> ({r.role}) — {r.label}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {summary.sideQuests.length > 0 && (
        <Disclosure title="Side quests">
          <ul>
            {summary.sideQuests.map((q) => (
              <li key={q.name}>
                {q.name}: {q.outcome}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <Disclosure title="Discoveries">
        <p>
          {summary.discoveries.clues} clues found · {summary.discoveries.journalEntries} of{' '}
          {summary.discoveries.totalJournalEntries} journal entries
        </p>
      </Disclosure>
      <Disclosure title="Themes">
        <ul>
          {summary.themes.map((t) => (
            <li key={t.name}>
              <strong>{t.name}</strong> — {t.description}
            </li>
          ))}
        </ul>
      </Disclosure>
      <Disclosure title="Scripture references" className="summary__scripture">
        {summary.scripture.map((r) => (
          <ContentBlock key={r.id} record={r} sources={runtime.chapter.sources} headingLevel={4} />
        ))}
      </Disclosure>
      <Disclosure title="Historical context">
        {summary.history.map((r) => (
          <details key={r.id} className="summary__history">
            <summary>{r.title}</summary>
            <ContentBlock record={r} sources={runtime.chapter.sources} headingLevel={4} />
          </details>
        ))}
      </Disclosure>
      {confirmNext && next && onNextChapter && (
        <div className="notice" role="group" aria-label={`Start Chapter ${next.number} again?`}>
          <p>
            Chapter {next.number} already has a saved game. Starting it again replaces its autosave
            when it saves; its manual save slots are kept.
          </p>
          <div className="button-row">
            <button
              ref={confirmRef}
              type="button"
              className="button button--primary"
              onClick={() => onNextChapter(next.id)}
            >
              Start Chapter {next.number} again
            </button>
            <button type="button" className="button" onClick={() => setConfirmNext(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="button-row">
        {next && onNextChapter && (
          <button
            type="button"
            className="button button--primary"
            aria-describedby="sum-next-detail"
            onClick={() => void startNext()}
          >
            Next chapter
          </button>
        )}
        <button
          type="button"
          className="button"
          onClick={() => runtime.controller.panelFinished('summary')}
        >
          Keep exploring
        </button>
        <button
          type="button"
          className={`button ${next && onNextChapter ? '' : 'button--primary'}`}
          onClick={onReturnToTitle}
        >
          Return to title
        </button>
      </div>
      {next && onNextChapter && (
        <p id="sum-next-detail" className="meta-note">
          Next: Chapter {next.number}, {next.title}
        </p>
      )}
    </Modal>
  );
}
