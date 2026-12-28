import { useId, useState } from "react";
import type { Card, LessonSummary, Skill, SkillLevel } from "../shared/lesson";
import { api } from "./api";
import { capital, Chevron, LANGUAGE, LangTag, Link, niceDate, Pending, percent, Sound, useLoad } from "./ui";

export function HomePage() {
  const { data, error, reload } = useLoad(api.lessons, []);
  if (!data) return <Pending error={error} retry={reload} />;
  const todo = data.filter((l) => l.status === "new" || l.status === "in_progress");
  const done = data.filter((l) => !todo.includes(l));
  return (
    <>
      <h1>Lessons</h1>
      {data.length === 0 && <p className="quiet">No lessons yet. Ask Claude to write one, and it will show up here.</p>}
      {todo.length > 0 && <LessonList title="To do" lessons={todo} />}
      {done.length > 0 && <LessonList title="Done" lessons={done} />}
    </>
  );
}

const LessonList = ({ title, lessons }: { title: string; lessons: LessonSummary[] }) => (
  <>
    <h2>{title}</h2>
    <ul className="list">
      {lessons.map((lesson) => <LessonRow key={lesson.lesson_id} lesson={lesson} />)}
    </ul>
  </>
);

function labels(lesson: LessonSummary): string[] {
  if (lesson.status === "graded") return lesson.languages.map((l) => `${l.toUpperCase()} ${percent(lesson.scores[l] ?? 0)}`);
  if (lesson.status === "submitted") return ["Waiting for grading"];
  return lesson.answered ? [`${lesson.answered} of ${lesson.total} answered`] : ["New", `${lesson.total} items`];
}

/** Two lines per lesson. The arrow shows the full title and the topics. */
function LessonRow({ lesson }: { lesson: LessonSummary }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className={open ? "lesson-row open" : "lesson-row"}>
      <Link to={`/l/${lesson.slug}`} className="lesson-link">
        <strong>{lesson.title}</strong>
        <span className="labels">
          <small>{niceDate(lesson.date)}</small>
          {labels(lesson).map((label) => <span className="tag" key={label}>{label}</span>)}
        </span>
      </Link>
      <button className="expand" aria-expanded={open} aria-controls={id} aria-label={`Topics in ${lesson.title}`} onClick={() => setOpen(!open)}>
        <Chevron />
      </button>
      <div className="lesson-topics" id={id} hidden={!open}>
        {lesson.languages.map((l) => (
          <p className="labels" key={l}>
            <small>{LANGUAGE[l]}</small>
            {lesson.topics.filter((t) => t.language === l).map((t) => <span className="tag" key={t.topic}>{capital(t.topic)}</span>)}
          </p>
        ))}
      </div>
    </li>
  );
}

export function ProgressPage() {
  const { data, error, reload } = useLoad(api.progress, []);
  if (!data) return <Pending error={error} retry={reload} />;
  const { streak } = data;
  const weak = new Set(data.weak_topics.map((t) => t.language + t.topic));
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  return (
    <>
      <h1>Progress</h1>
      <p className="streak">
        <strong>{days(streak.current_days)}</strong> in a row
        <small>Longest: {days(streak.longest_days)}. Lessons submitted: {data.lessons_submitted}.</small>
      </p>
      {data.skills.length === 0 && <p className="quiet">Your skill levels appear after your first graded lesson.</p>}
      {data.skills.length > 0 && <p className="quiet">Each pair of dots is one level, from A1 to C2.</p>}
      {(["en", "pl"] as const).map((language) => {
        const skills = data.skills.filter((s) => s.language === language);
        const grammar = skills.filter((s) => s.skill === "grammar" && s.topic);
        return skills.length > 0 && (
          <section key={language}>
            <h2>{LANGUAGE[language]}</h2>
            <ul className="list">
              {skills.filter((s) => s.skill !== "grammar").map((s) => <SkillRow key={s.skill} name={SKILL_NAME[s.skill]} skill={s} />)}
            </ul>
            {grammar.length > 0 && (
              <>
                <h2>{LANGUAGE[language]} grammar</h2>
                <ul className="list">
                  {grammar.map((s) => <SkillRow key={s.topic} name={capital(s.topic!)} skill={s} weak={weak.has(language + s.topic)} />)}
                </ul>
              </>
            )}
          </section>
        );
      })}
      <form method="post" action="/logout"><button className="button quiet-button">Sign out</button></form>
    </>
  );
}

const SKILL_NAME: Record<Skill, string> = {
  vocabulary: "Vocabulary",
  grammar: "Grammar",
  reading: "Reading",
  translation: "Translation",
  writing: "Writing",
  spelling: "Spelling (ą, ę, ł, ś…)",
};
const STEPS = Array.from({ length: 12 }, (_, i) => i + 1);

const SkillRow = ({ name, skill, weak }: { name: string; skill: SkillLevel; weak?: boolean }) => (
  <li className="skill">
    <span className="skill-line">
      <strong>{name}</strong>
      {skill.cefr ? <span>{skill.cefr}</span> : <span className="quiet">Not practised yet</span>}
    </span>
    <span className="dots" role="img" aria-label={skill.cefr ? `Step ${skill.level} of 12, from A1 to C2` : "No level yet"}>
      {STEPS.map((n) => <i key={n} className={n <= skill.level ? "on" : ""} />)}
    </span>
    {weak && <small>Needs another round</small>}
  </li>
);

export function CardsPage() {
  const { data, error, reload } = useLoad(api.cards, []);
  const [queue, setQueue] = useState<Card[]>();
  const [flipped, setFlipped] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (!data) return <Pending error={error} retry={reload} />;
  const cards = queue ?? data.due;
  const card = cards[0];

  async function review(known: boolean) {
    try {
      await api.reviewCard(card!.key, known);
    } catch (e) {
      return setProblem((e as Error).message);
    }
    setProblem(undefined);
    setFlipped(false);
    // A missed card comes round again in this session.
    setQueue(known ? cards.slice(1) : [...cards.slice(1), card!]);
  }

  return (
    <>
      <h1>Words</h1>
      {!card ? (
        <p className="quiet">
          {data.total === 0
            ? "Words from your lessons collect here once you start answering."
            : `Nothing to review right now. ${data.total} words are in your deck${data.next_due_at && !queue ? `, next one on ${niceDate(data.next_due_at)}` : ""}.`}
        </p>
      ) : (
        <>
          <p className="quiet">{cards.length} to review</p>
          <button className="flashcard" onClick={() => setFlipped(!flipped)} aria-live="polite">
            <LangTag language={card.language} />
            <strong lang={card.language}>{card.term}</strong>
            <Sound text={card.pronunciation} />
            {flipped ? (
              <>
                <span>{card.meaning}</span>
                <span lang={card.language}>{card.example}<Sound text={card.example_pronunciation} /></span>
                {card.translation && <span className="quiet">{card.translation}</span>}
              </>
            ) : (
              <span className="quiet">Tap to see the meaning</span>
            )}
          </button>
          <div className="row">
            {flipped ? (
              <>
                <button className="button quiet-button" onClick={() => review(false)}>Again</button>
                <button className="button" onClick={() => review(true)}>I knew it</button>
              </>
            ) : (
              <button className="button" onClick={() => setFlipped(true)}>Show meaning</button>
            )}
          </div>
          {problem && <p className="problem" role="alert">{problem}</p>}
        </>
      )}
    </>
  );
}
