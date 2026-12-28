import {
  allItems,
  expectedList,
  type Card,
  type CardDeck,
  type Correct,
  type Feedback,
  type Language,
  type Lesson,
  type LessonSummary,
  type LessonView,
  type Progress,
  type Skill,
  type Status,
  type TopicStat,
} from "../shared/lesson";
import { computeSkills, type GradedLesson } from "./skills";

/** A problem the caller can fix. The message is safe to show. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

interface LessonRow {
  id: string;
  slug: string;
  created_at: string;
  title: string;
  date: string;
  languages: string;
  status: Status;
  content_json: string;
  overall_comment: string | null;
  language_comments: string | null;
  submitted_at: string | null;
  graded_at: string | null;
}

export interface FeedbackInput {
  item_id: string;
  correct: Correct;
  correction?: string;
  explanation?: string;
  score?: number;
  skill?: Skill;
}

const WEAK_BELOW = 0.75;
const DAY = 86_400_000;
/** Days until a card comes back, by box. A miss returns it to box 0. */
const BOX_DAYS = [0, 1, 3, 7, 16, 35, 90];
const DEFAULT_SCORE: Record<Correct, number> = { yes: 1, partial: 0.5, no: 0 };

const now = () => new Date().toISOString();
const round = (n: number) => Math.round(n * 1000) / 1000;
export const normalizeTopic = (topic: string) => topic.trim().replace(/\s+/g, " ").toLowerCase();

function slugify(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return ascii || "lesson";
}

const average = (scores: number[]) => scores.reduce((a, b) => a + b, 0) / scores.length;

/** English and Polish are graded on their own, so each gets its own average. */
function scoresByLanguage(content: Lesson, scoreOf: (itemId: string) => number | undefined): LessonSummary["scores"] {
  const found: Partial<Record<Language, number[]>> = {};
  for (const { section, item } of allItems(content)) {
    const score = scoreOf(item.id);
    if (score !== undefined) (found[section.language] ??= []).push(score);
  }
  return Object.fromEntries(Object.entries(found).map(([language, scores]) => [language, round(average(scores))]));
}

export async function createLesson(db: D1Database, lesson: Lesson): Promise<{ lesson_id: string; slug: string }> {
  const lesson_id = crypto.randomUUID();
  const slug = `${lesson.date}-${slugify(lesson.title)}-${lesson_id.slice(0, 6)}`;
  const languages = [...new Set(lesson.sections.map((s) => s.language))].join(",");
  await db
    .prepare("INSERT INTO lessons (id, slug, created_at, title, date, languages, content_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(lesson_id, slug, now(), lesson.title, lesson.date, languages, JSON.stringify(lesson))
    .run();
  return { lesson_id, slug };
}

function summarize(row: LessonRow, content: Lesson, answered: number, score: number | null, scores: LessonSummary["scores"]): LessonSummary {
  const topics = new Map(content.sections.map((s) => [`${s.language}:${normalizeTopic(s.topic)}`, { language: s.language, topic: s.topic }]));
  return {
    lesson_id: row.id,
    slug: row.slug,
    title: row.title,
    date: row.date,
    languages: row.languages.split(",") as Language[],
    topics: [...topics.values()],
    status: row.status,
    answered,
    total: allItems(content).length,
    score: score === null ? null : round(score),
    scores,
    created_at: row.created_at,
    submitted_at: row.submitted_at,
    graded_at: row.graded_at,
  };
}

export async function listLessons(db: D1Database, status?: Status): Promise<LessonSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT l.*,
        (SELECT COUNT(*) FROM answers a WHERE a.lesson_id = l.id AND TRIM(a.value) <> '') AS answered,
        (SELECT AVG(score) FROM feedback f WHERE f.lesson_id = l.id) AS score,
        (SELECT AVG(score) FROM feedback f WHERE f.lesson_id = l.id AND f.language = 'en') AS en,
        (SELECT AVG(score) FROM feedback f WHERE f.lesson_id = l.id AND f.language = 'pl') AS pl
       FROM lessons l WHERE ?1 IS NULL OR l.status = ?1
       ORDER BY l.date DESC, l.created_at DESC LIMIT 200`
    )
    .bind(status ?? null)
    .all<LessonRow & { answered: number; score: number | null; en: number | null; pl: number | null }>();
  return results.map((row) => {
    const scores = { ...(row.en !== null && { en: round(row.en) }), ...(row.pl !== null && { pl: round(row.pl) }) };
    return summarize(row, JSON.parse(row.content_json), row.answered, row.score, scores);
  });
}

/** Accepts the lesson id or the slug from its URL. */
async function findRow(db: D1Database, ref: string): Promise<LessonRow> {
  const row = await db.prepare("SELECT * FROM lessons WHERE id = ?1 OR slug = ?1").bind(ref).first<LessonRow>();
  if (!row) throw new UserError(`No lesson "${ref}". Use list_lessons to see the existing ones.`, 404);
  return row;
}

export async function getLesson(db: D1Database, ref: string): Promise<LessonView> {
  const row = await findRow(db, ref);
  const [answerRows, feedbackRows] = (await db.batch([
    db.prepare("SELECT item_id, value FROM answers WHERE lesson_id = ?").bind(row.id),
    db.prepare("SELECT item_id, correct, correction, explanation, score FROM feedback WHERE lesson_id = ?").bind(row.id),
  ])) as [D1Result<{ item_id: string; value: string }>, D1Result<Feedback & { item_id: string }>];
  const answers: Record<string, string> = Object.fromEntries(answerRows.results.map((r) => [r.item_id, r.value]));
  const feedback: Record<string, Feedback> = Object.fromEntries(feedbackRows.results.map(({ item_id, ...rest }) => [item_id, rest]));
  const scores = Object.values(feedback).map((f) => f.score);
  const content: Lesson = JSON.parse(row.content_json);
  return {
    ...summarize(
      row,
      content,
      Object.values(answers).filter((v) => v.trim()).length,
      scores.length ? average(scores) : null,
      scoresByLanguage(content, (id) => feedback[id]?.score)
    ),
    content,
    answers,
    overall_comment: row.overall_comment || null,
    language_comments: row.language_comments ? JSON.parse(row.language_comments) : {},
    feedback,
  };
}

/** What the browser may see: model answers are removed until the lesson is graded. */
export function forLearner(view: LessonView): LessonView {
  if (view.status === "graded") return view;
  return {
    ...view,
    content: {
      ...view.content,
      sections: view.content.sections.map((section) => ({
        ...section,
        exercises: section.exercises.map((exercise) => ({
          ...exercise,
          items: exercise.items.map(({ expected: _hidden, ...item }) => item),
        })),
      })),
    },
  };
}

export async function saveAnswers(db: D1Database, ref: string, answers: Record<string, string>, submit = false): Promise<Status> {
  const row = await findRow(db, ref);
  if (row.status === "submitted" || row.status === "graded") {
    throw new UserError(`This lesson is already ${row.status}, so answers can't change.`, 409);
  }
  const known = new Set(allItems(JSON.parse(row.content_json)).map(({ item }) => item.id));
  const unknown = Object.keys(answers).filter((itemId) => !known.has(itemId));
  if (unknown.length) throw new UserError(`Unknown item ids: ${unknown.join(", ")}`);

  const at = now();
  // Each write re-checks the status, so a late autosave can't change a submitted lesson.
  const open = "status IN ('new', 'in_progress')";
  const statements = Object.entries(answers).map(([itemId, value]) =>
    db
      .prepare(
        `INSERT INTO answers (lesson_id, item_id, value, updated_at)
         SELECT id, ?2, ?3, ?4 FROM lessons WHERE id = ?1 AND ${open}
         ON CONFLICT (lesson_id, item_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(row.id, itemId, value, at)
  );
  const status: Status = submit ? "submitted" : "in_progress";
  statements.push(
    db.prepare(`UPDATE lessons SET status = ?2, submitted_at = ?3 WHERE id = ?1 AND ${open}`).bind(row.id, status, submit ? at : null)
  );
  await db.batch(statements);
  return status;
}

export async function reopenLesson(db: D1Database, ref: string): Promise<void> {
  const row = await findRow(db, ref);
  const { meta } = await db
    .prepare("UPDATE lessons SET status = 'in_progress', submitted_at = NULL WHERE id = ? AND status = 'submitted'")
    .bind(row.id)
    .run();
  if (!meta.changes) throw new UserError("Only a submitted lesson that isn't graded yet can be reopened.", 409);
}

export interface Comments {
  overall?: string;
  languages?: Partial<Record<Language, string>>;
}

export async function submitFeedback(db: D1Database, ref: string, comments: Comments, input: FeedbackInput[]) {
  const lesson = await getLesson(db, ref);
  if (lesson.status !== "submitted" && lesson.status !== "graded") {
    throw new UserError(`Lesson "${lesson.title}" is ${lesson.status}: the learner has not submitted it yet, so it can't be graded.`, 409);
  }
  const items = allItems(lesson.content);
  const known = new Set(items.map(({ item }) => item.id));
  const given = new Map<string, FeedbackInput>();
  const problems: string[] = [];
  const languageComments = comments.languages ?? {};
  for (const language of Object.keys(languageComments) as Language[]) {
    if (!lesson.languages.includes(language)) problems.push(`- language_comments.${language}: this lesson has no ${language} section`);
  }
  if (!comments.overall) {
    for (const language of lesson.languages) {
      if (!languageComments[language]) problems.push(`- language_comments.${language}: missing. Write one comment for each language in the lesson`);
    }
  }
  for (const entry of input) {
    if (!known.has(entry.item_id)) problems.push(`- ${entry.item_id}: no such item in this lesson`);
    if (given.has(entry.item_id)) problems.push(`- ${entry.item_id}: listed twice`);
    if (entry.correct === "yes" && entry.score === 0) problems.push(`- ${entry.item_id}: correct is "yes" but score is 0`);
    if (entry.correct === "no" && entry.score === 1) problems.push(`- ${entry.item_id}: correct is "no" but score is 1`);
    if (entry.skill === "spelling" && items.some(({ section, item }) => item.id === entry.item_id && section.language !== "pl")) {
      problems.push(`- ${entry.item_id}: skill "spelling" is only for Polish items`);
    }
    given.set(entry.item_id, entry);
  }
  const rows = items.map(({ section, item }) => {
    let entry = given.get(item.id);
    if (!entry) {
      if (lesson.answers[item.id]?.trim()) problems.push(`- ${item.id}: answered by the learner but missing from items`);
      entry = { item_id: item.id, correct: "no", correction: expectedList(item.expected)[0] ?? "" };
    }
    return { ...entry, language: section.language, topic: normalizeTopic(section.topic), score: entry.score ?? DEFAULT_SCORE[entry.correct] };
  });
  if (problems.length) throw new UserError(`Nothing was saved. Fix these and send the full feedback again:\n${problems.join("\n")}`);

  const topics = new Map(rows.map((r) => [`${r.language}:${r.topic}`, r]));
  // Feedback is replaced and stats are recomputed from it, so grading twice never counts twice.
  await db.batch([
    db.prepare("DELETE FROM feedback WHERE lesson_id = ?").bind(lesson.lesson_id),
    ...rows.map((r) =>
      db
        .prepare("INSERT INTO feedback (lesson_id, item_id, language, topic, correct, correction, explanation, score, skill) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(lesson.lesson_id, r.item_id, r.language, r.topic, r.correct, r.correction ?? "", r.explanation ?? "", r.score, r.skill ?? null)
    ),
    db
      .prepare("UPDATE lessons SET status = 'graded', overall_comment = ?, language_comments = ?, graded_at = ? WHERE id = ?")
      .bind(comments.overall ?? null, Object.keys(languageComments).length ? JSON.stringify(languageComments) : null, now(), lesson.lesson_id),
    ...[...topics.values()].map(({ language, topic }) =>
      db
        .prepare(
          `WITH per_lesson AS (
             SELECT f.lesson_id, AVG(f.score) AS score, l.submitted_at AS seen
             FROM feedback f JOIN lessons l ON l.id = f.lesson_id
             WHERE f.language = ?1 AND f.topic = ?2 GROUP BY f.lesson_id
           )
           INSERT OR REPLACE INTO topic_stats (language, topic, attempts, avg_score, last_score, last_seen)
           SELECT ?1, ?2, COUNT(*), AVG(score), (SELECT score FROM per_lesson ORDER BY seen DESC LIMIT 1), MAX(seen) FROM per_lesson`
        )
        .bind(language, topic)
    ),
  ]);
  const byItem = new Map(rows.map((r) => [r.item_id, r.score]));
  return { lesson_id: lesson.lesson_id, slug: lesson.slug, status: "graded" as const, score: round(average(rows.map((r) => r.score))), scores: scoresByLanguage(lesson.content, (id) => byItem.get(id)), items_graded: rows.length };
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;

export function computeStreak(days: string[], today: string): Progress["streak"] {
  const sorted = [...new Set(days)].sort();
  let longest = 0;
  let run = 0;
  sorted.forEach((day, i) => {
    run = i > 0 && dayNumber(day) - dayNumber(sorted[i - 1]!) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  });
  const last = sorted.at(-1) ?? null;
  // Yesterday still counts: today's lesson may simply not be done yet.
  const alive = last !== null && dayNumber(today) - dayNumber(last) <= 1;
  return { current_days: alive ? run : 0, longest_days: longest, last_practised: last };
}

export async function getProgress(db: D1Database, timeZone: string): Promise<Progress> {
  const [stats, submitted, content, answers, feedback] = (await db.batch([
    db.prepare("SELECT * FROM topic_stats ORDER BY language, avg_score"),
    db.prepare("SELECT submitted_at FROM lessons WHERE submitted_at IS NOT NULL"),
    db.prepare("SELECT id, submitted_at, content_json FROM lessons WHERE status = 'graded'"),
    db.prepare("SELECT a.lesson_id, a.item_id, a.value FROM answers a JOIN lessons l ON l.id = a.lesson_id WHERE l.status = 'graded'"),
    db.prepare("SELECT lesson_id, item_id, score, skill, correction FROM feedback"),
  ])) as [
    D1Result<TopicStat>,
    D1Result<{ submitted_at: string }>,
    D1Result<{ id: string; submitted_at: string; content_json: string }>,
    D1Result<{ lesson_id: string; item_id: string; value: string }>,
    D1Result<{ lesson_id: string; item_id: string; score: number; skill: Skill | null; correction: string }>,
  ];
  // Levels are worked out on read, so lessons graded before skills existed count too.
  const graded = new Map<string, GradedLesson>(
    content.results.map((r) => [r.id, { lesson: JSON.parse(r.content_json), submitted_at: r.submitted_at, answers: new Map(), feedback: new Map() }])
  );
  for (const a of answers.results) graded.get(a.lesson_id)?.answers.set(a.item_id, a.value);
  for (const f of feedback.results) graded.get(f.lesson_id)?.feedback.set(f.item_id, f);
  const topics = stats.results.map((t) => ({ ...t, avg_score: round(t.avg_score), last_score: round(t.last_score) }));
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const toDay = (date: Date) => {
    const part = Object.fromEntries(day.formatToParts(date).map((p) => [p.type, p.value]));
    return `${part.year}-${part.month}-${part.day}`;
  };
  return {
    skills: computeSkills([...graded.values()], normalizeTopic),
    topics,
    weak_topics: topics.filter((t) => Math.min(t.avg_score, t.last_score) < WEAK_BELOW).sort((a, b) => a.last_score - b.last_score),
    streak: computeStreak(submitted.results.map((r) => toDay(new Date(r.submitted_at))), toDay(new Date())),
    lessons_submitted: submitted.results.length,
  };
}

const cardKey = (language: string, term: string) => `${language}:${term.trim().toLowerCase()}`;

async function allCards(db: D1Database) {
  const [lessons, reviews] = (await db.batch([
    // Vocab joins the deck once its lesson has been started.
    db.prepare("SELECT title, content_json FROM lessons WHERE status <> 'new' ORDER BY created_at DESC"),
    db.prepare("SELECT card_key, box, due_at FROM card_reviews"),
  ])) as [D1Result<{ title: string; content_json: string }>, D1Result<{ card_key: string; box: number; due_at: string }>];
  const review = new Map(reviews.results.map((r) => [r.card_key, r] as const));
  const cards = new Map<string, Card & { due_at: string }>();
  for (const row of lessons.results) {
    for (const section of (JSON.parse(row.content_json) as Lesson).sections) {
      for (const vocab of section.vocab) {
        const key = cardKey(section.language, vocab.term);
        const known = review.get(key);
        if (!cards.has(key)) {
          cards.set(key, { ...vocab, key, language: section.language, lesson_title: row.title, box: known?.box ?? 0, due_at: known?.due_at ?? "" });
        }
      }
    }
  }
  return cards;
}

export async function getCards(db: D1Database): Promise<CardDeck> {
  const cards = [...(await allCards(db)).values()];
  const at = now();
  const waiting = cards.filter((c) => c.due_at > at).map((c) => c.due_at).sort();
  const due = cards.filter((c) => c.due_at <= at).sort((a, b) => a.due_at.localeCompare(b.due_at));
  return { due: due.map(({ due_at: _due, ...card }) => card), total: cards.length, next_due_at: waiting[0] ?? null };
}

export async function reviewCard(db: D1Database, key: string, known: boolean): Promise<void> {
  const card = (await allCards(db)).get(key);
  if (!card) throw new UserError("No such card.", 404);
  const box = known ? Math.min(card.box + 1, BOX_DAYS.length - 1) : 0;
  await db
    .prepare("INSERT OR REPLACE INTO card_reviews (card_key, box, due_at) VALUES (?, ?, ?)")
    .bind(key, box, new Date(Date.now() + BOX_DAYS[box]! * DAY).toISOString())
    .run();
}
