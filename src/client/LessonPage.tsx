import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { allItems, expectedList, type Correct, type Exercise, type Feedback, type Item, type LessonView, type Section, type Vocab } from "../shared/lesson";
import { api } from "./api";
import { useAnswers, type SaveState } from "./useAnswers";
import { capital, InlineMd, LANGUAGE, LangTag, Link, Md, niceDate, Pending, percent, Sound, useLoad } from "./ui";
import { PronunciationKey } from "./PronunciationKey";

export function LessonPage({ slug }: { slug: string }) {
  const { data, error, reload } = useLoad(() => api.lesson(slug), [slug]);

  // Coming back to the app after Claude has graded shows the result without a manual refresh.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && data?.status === "submitted" && reload();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [data?.status, reload]);
  useEffect(() => {
    if (data) document.title = data.title;
  }, [data]);

  if (!data) return <Pending error={error} retry={reload} />;
  return <LessonBody key={data.status === "new" ? "in_progress" : data.status} lesson={data} reload={reload} />;
}

function LessonBody({ lesson, reload }: { lesson: LessonView; reload: () => Promise<void> }) {
  const { answers, setAnswer, flush, submit, state } = useAnswers(lesson, reload);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const items = allItems(lesson.content);
  const filled = (id: string) => Boolean(answers[id]?.trim());
  const answered = items.filter(({ item }) => filled(item.id)).length;
  const missing = items.length - answered;
  const editable = lesson.status === "new" || lesson.status === "in_progress";
  const [firstOpen] = useState(() => lesson.content.sections.find((s) => s.exercises.some((e) => e.items.some((i) => !filled(i.id))))?.id);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      await reload();
      scrollTo(0, 0);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lesson">
      <header className="lesson-head">
        <Link to="/" className="back">All lessons</Link>
        <h1>{lesson.title}</h1>
        <p className="quiet">{niceDate(lesson.date)}</p>
      </header>

      {editable && <ProgressBar answered={answered} total={items.length} state={state} />}
      {lesson.status === "submitted" && (
        <div className="notice" role="status">
          <h2>Submitted</h2>
          <p>Your answers are waiting for Claude to grade them. The corrections will appear on this page.</p>
          <button className="button quiet-button" disabled={busy} onClick={() => act(() => api.reopen(lesson.slug))}>Edit answers</button>
          {problem && <p className="problem" role="alert">{problem}</p>}
        </div>
      )}
      {lesson.status === "graded" && <Result lesson={lesson} />}

      {lesson.content.sections.map((section) => (
        <SectionBlock
          key={section.id}
          section={section}
          startOpen={!editable || lesson.content.sections.length === 1 || section.id === (firstOpen ?? section.id)}
          answers={answers}
          feedback={lesson.feedback}
          onChange={editable ? setAnswer : undefined}
          onBlur={flush}
        />
      ))}

      {editable && (
        <div className="submit">
          {confirming && missing > 0 ? (
            <>
              <p>{missing === 1 ? "1 item is still empty." : `${missing} items are still empty.`} Empty items count as wrong.</p>
              <div className="row">
                <button className="button quiet-button" onClick={() => setConfirming(false)}>Keep working</button>
                <button className="button" disabled={busy} onClick={() => act(submit)}>Submit anyway</button>
              </div>
            </>
          ) : (
            <button className="button" disabled={busy || answered === 0} onClick={() => (missing ? setConfirming(true) : act(submit))}>
              {busy ? "Submitting…" : "Submit answers"}
            </button>
          )}
          {answered === 0 && <p className="quiet">Answer at least one item to submit.</p>}
          {problem && <p className="problem" role="alert">{problem} Your answers are kept on this device.</p>}
        </div>
      )}
    </div>
  );
}

const SAVE_TEXT: Record<SaveState, string> = { saved: "Saved", saving: "Saving…", offline: "Not saved yet, will retry" };

function ProgressBar({ answered, total, state }: { answered: number; total: number; state: SaveState }) {
  return (
    <div className="progress">
      <div className="progress-text">
        <span>{answered} of {total} answered</span>
        <span className={state === "offline" ? "problem" : "quiet"} role="status">{answered || state !== "saved" ? SAVE_TEXT[state] : ""}</span>
      </div>
      <progress value={answered} max={total} aria-label="Answered items" />
    </div>
  );
}

/** English and Polish are graded on their own, each with its score, tally and comment. */
function Result({ lesson }: { lesson: LessonView }) {
  const items = allItems(lesson.content);
  return (
    <>
      {lesson.overall_comment && <div className="notice"><Md text={lesson.overall_comment} /></div>}
      {lesson.languages.map((language) => {
        const marks = items.filter(({ section }) => section.language === language).map(({ item }) => lesson.feedback[item.id]?.correct);
        const count = (kind: Correct) => marks.filter((m) => m === kind).length;
        const comment = lesson.language_comments[language];
        return (
          <section className="notice result" key={language}>
            <h2>{LANGUAGE[language]}</h2>
            <p className="score">{percent(lesson.scores[language] ?? 0)}</p>
            <ul className="tally">
              <li><Mark kind="yes" /> {count("yes")} right</li>
              <li><Mark kind="partial" /> {count("partial")} almost</li>
              <li><Mark kind="no" /> {count("no")} wrong</li>
            </ul>
            {comment && <Md text={comment} />}
          </section>
        );
      })}
    </>
  );
}

function Collapsible({ startOpen, summary, className, children }: { startOpen: boolean; summary: ReactNode; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <section className={className}>
      <button className="summary" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {summary}
        <svg className="chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.5l5 5 5-5" /></svg>
      </button>
      <div id={id} hidden={!open}>{children}</div>
    </section>
  );
}

interface SectionProps {
  section: Section;
  startOpen: boolean;
  answers: Record<string, string>;
  feedback: Record<string, Feedback>;
  onChange?: (id: string, value: string) => void;
  onBlur: () => void;
}

function SectionBlock({ section, startOpen, answers, feedback, onChange, onBlur }: SectionProps) {
  const items = section.exercises.flatMap((e) => e.items);
  const done = items.filter((i) => answers[i.id]?.trim()).length;
  const right = items.filter((i) => feedback[i.id]?.correct === "yes").length;
  const graded = items.some((i) => feedback[i.id]);
  return (
    <Collapsible
      className="section"
      startOpen={startOpen}
      summary={
        <span className="section-title">
          <LangTag language={section.language} />
          <span>
            <strong>{capital(section.topic)}</strong>
            <small>{section.level}, {graded ? `${right} of ${items.length} right` : `${done} of ${items.length} answered`}</small>
          </span>
        </span>
      }
    >
      <Md text={section.intro_markdown} />
      {section.language === "pl" && <PronunciationKey />}
      {section.vocab.length > 0 && (
        <>
          <h2>Words</h2>
          <ul className="vocab">
            {section.vocab.map((v) => <li key={v.term}><VocabCard vocab={v} lang={section.language} /></li>)}
          </ul>
        </>
      )}
      {section.exercises.map((exercise, index) => (
        <div className="exercise" key={exercise.id}>
          <h2>Exercise {index + 1}</h2>
          <Md text={exercise.instructions} />
          {exercise.context_markdown && <div className="context" lang={section.language}><Md text={exercise.context_markdown} /></div>}
          {exercise.dialogue && (
            <div className="context dialogue">
              {exercise.dialogue.map((line, l) => (
                <div key={l}>
                  <span lang={section.language}>{line.speaker && <strong>{line.speaker}: </strong>}{line.text}</span>
                  <Sound text={line.pronunciation} />
                </div>
              ))}
            </div>
          )}
          <ol className="items">
            {exercise.items.map((item, i) => (
              <ItemRow
                key={item.id}
                number={i + 1}
                item={item}
                type={exercise.type}
                lang={section.language}
                value={answers[item.id] ?? ""}
                feedback={feedback[item.id]}
                onChange={onChange && ((value) => onChange(item.id, value))}
                onBlur={onBlur}
              />
            ))}
          </ol>
        </div>
      ))}
    </Collapsible>
  );
}

export const VocabCard = ({ vocab, lang }: { vocab: Vocab; lang: string }) => (
  <div className="card">
    <div><strong lang={lang}>{vocab.term}</strong><Sound text={vocab.pronunciation} /></div>
    <span>{vocab.meaning}</span>
    <div><span lang={lang}>{vocab.example}</span><Sound text={vocab.example_pronunciation} /></div>
    {vocab.translation && <span className="quiet">{vocab.translation}</span>}
  </div>
);

interface ItemProps {
  number: number;
  item: Item;
  type: Exercise["type"];
  lang: string;
  value: string;
  feedback?: Feedback;
  onChange?: (value: string) => void;
  onBlur: () => void;
}

function ItemRow({ number, item, type, lang, value, feedback, onChange, onBlur }: ItemProps) {
  const id = useId();
  return (
    <li className={`item ${feedback?.correct ?? ""}`}>
      <span className="number" aria-hidden="true">{number}</span>
      <div className="item-body">
        <p className="prompt" id={id}><InlineMd text={item.prompt} /></p>
        {item.hint && !feedback && (
          <details className="hint"><summary>Hint</summary><InlineMd text={item.hint} /></details>
        )}
        {type === "multiple_choice" ? (
          <Choices item={item} labelledBy={id} value={value} feedback={feedback} onChange={onChange} />
        ) : onChange ? (
          <TextAnswer long={type === "writing"} oneLine={type === "fill_blank"} labelledBy={id} lang={lang} value={value} onChange={onChange} onBlur={onBlur} />
        ) : (
          <div className="given">
            <small>Your answer</small>
            <p lang={lang}>{value.trim() || <span className="quiet">No answer</span>}</p>
          </div>
        )}
        {feedback && <Correction feedback={feedback} item={item} type={type} lang={lang} />}
      </div>
    </li>
  );
}

const typing = { autoCapitalize: "off", autoCorrect: "off", autoComplete: "off", spellCheck: false } as const;

function TextAnswer(props: { long: boolean; oneLine: boolean; labelledBy: string; lang: string; value: string; onChange: (v: string) => void; onBlur: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const grow = () => {
      if (!el.offsetParent) return; // inside a closed section
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    grow();
    const observer = new ResizeObserver(grow);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, [props.value]);
  const shared = { ...typing, "aria-labelledby": props.labelledBy, lang: props.lang, value: props.value, onBlur: props.onBlur };
  if (props.oneLine) return <input type="text" enterKeyHint="done" {...shared} onChange={(e) => props.onChange(e.target.value)} />;
  const words = props.value.trim() ? props.value.trim().split(/\s+/).length : 0;
  return (
    <>
      <textarea ref={box} rows={props.long ? 7 : 2} {...shared} autoCapitalize="sentences" onChange={(e) => props.onChange(e.target.value)} />
      {props.long && <p className="quiet words">{words} {words === 1 ? "word" : "words"}</p>}
    </>
  );
}

function Choices({ item, labelledBy, value, feedback, onChange }: { item: Item; labelledBy: string; value: string; feedback?: Feedback; onChange?: (v: string) => void }) {
  const expected = expectedList(item.expected);
  return (
    <div className="choices" role="radiogroup" aria-labelledby={labelledBy}>
      {item.options?.map((option) => {
        const right = feedback && expected.includes(option);
        const wrong = feedback && value === option && feedback.correct !== "yes";
        return (
          <label key={option} className={right ? "right" : wrong ? "wrong" : ""}>
            <input type="radio" name={item.id} value={option} checked={value === option} disabled={!onChange} onChange={() => onChange?.(option)} />
            <span><InlineMd text={option} /></span>
            {right && <Mark kind="yes" />}
            {wrong && <Mark kind="no" />}
          </label>
        );
      })}
    </div>
  );
}

const MARK: Record<Correct, { label: string; path: string }> = {
  yes: { label: "Right", path: "M4 10.5l4 4 8-9" },
  partial: { label: "Almost", path: "M3.5 11.5c2-4 4.5-4 6.5-1.5s4.500 2.500 6.500-1.500" },
  no: { label: "Wrong", path: "M5 5l10 10M15 5L5 15" },
};
const Mark = ({ kind }: { kind: Correct }) => (
  <svg className={`mark ${kind}`} viewBox="0 0 20 20" role="img" aria-label={MARK[kind].label}><path d={MARK[kind].path} /></svg>
);

function Correction({ feedback, item, type, lang }: { feedback: Feedback; item: Item; type: Exercise["type"]; lang: string }) {
  const right = feedback.correct === "yes";
  const expected = expectedList(item.expected);
  // A multiple choice list already ticks the right option, so it isn't repeated here.
  const correction = item.options?.includes(feedback.correction.trim()) ? "" : feedback.correction.trim();
  const answer = correction || (right || item.options ? "" : expected[0]);
  const others = right || item.options ? [] : expected.filter((e) => e.trim() !== answer);
  return (
    <div className={`correction ${feedback.correct}`}>
      <p className="verdict"><Mark kind={feedback.correct} /> {MARK[feedback.correct].label}</p>
      {answer && (
        <div>
          <small>{right ? "Suggestion" : type === "writing" ? "Corrected text" : "Correct answer"}</small>
          <div className="pen" lang={lang}><Md text={answer} /></div>
          {others.length > 0 && <p className="quiet">Also possible: <span lang={lang}>{others.join(" / ")}</span></p>}
        </div>
      )}
      {feedback.explanation && (
        <div>
          <small>Why</small>
          <Md text={feedback.explanation} />
        </div>
      )}
    </div>
  );
}
