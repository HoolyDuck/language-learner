import { useState } from "react";
import type { Card, LessonSummary, TopicStat } from "../shared/lesson";
import { api } from "./api";
import { capital, LANGUAGE, LangTag, Link, niceDate, Pending, percent, STATUS, useLoad } from "./ui";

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
      {lessons.map((lesson) => (
        <li key={lesson.lesson_id}>
          <Link to={`/l/${lesson.slug}`} className="lesson-link">
            <span className="lesson-main">
              <strong>{lesson.title}</strong>
              <span className="topics">
                {lesson.topics.map((t) => <span key={t.language + t.topic}><LangTag language={t.language} /> {t.topic}</span>)}
              </span>
              <small>{niceDate(lesson.date)}, {lesson.status === "in_progress" ? `${lesson.answered} of ${lesson.total} answered` : STATUS[lesson.status].toLowerCase()}</small>
            </span>
            {lesson.score !== null && lesson.status === "graded" && <span className="list-score">{percent(lesson.score)}</span>}
          </Link>
        </li>
      ))}
    </ul>
  </>
);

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
      {data.topics.length === 0 && <p className="quiet">Topic scores appear after your first graded lesson.</p>}
      {(["en", "pl"] as const).map((language) => {
        const topics = data.topics.filter((t) => t.language === language);
        return topics.length > 0 && (
          <section key={language}>
            <h2>{LANGUAGE[language]}</h2>
            <ul className="list">{topics.map((t) => <TopicRow key={t.topic} stat={t} weak={weak.has(language + t.topic)} />)}</ul>
          </section>
        );
      })}
      <form method="post" action="/logout"><button className="button quiet-button">Sign out</button></form>
    </>
  );
}

const TopicRow = ({ stat, weak }: { stat: TopicStat; weak: boolean }) => (
  <li className="topic">
    <span className="topic-line"><strong>{capital(stat.topic)}</strong><span>{percent(stat.avg_score)}</span></span>
    <meter value={stat.avg_score} max={1} aria-label={`Average score for ${stat.topic}`} />
    <small>
      {stat.attempts} {stat.attempts === 1 ? "lesson" : "lessons"}, last {percent(stat.last_score)} on {niceDate(stat.last_seen)}
      {weak && <span className="weak">. Needs another round</span>}
    </small>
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
            {flipped ? (
              <>
                <span>{card.meaning}</span>
                <em lang={card.language}>{card.example}</em>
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
