import { z } from "zod";

const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use 1-64 letters, digits, - or _")
  .describe("Short id, e.g. en-inv-1");
const text = z.string().trim().min(1, "Must not be empty");

export const languageSchema = z.enum(["en", "pl"]);
export const exerciseTypeSchema = z.enum([
  "fill_blank",
  "rewrite",
  "translate",
  "multiple_choice",
  "short_answer",
  "writing",
  "dialogue_questions",
]);

export const vocabSchema = z.strictObject({
  term: text,
  meaning: text.describe("Definition. For Polish, write it in Ukrainian."),
  example: text.describe("Example sentence in the studied language"),
  translation: z.string().optional().describe("Translation of the term or example, usually Ukrainian"),
});

export const itemSchema = z.strictObject({
  id: id.describe("Unique across the WHOLE lesson, not just the exercise. Feedback refers to it. E.g. pl-gen-ex1-3"),
  prompt: text.describe("The question or sentence. Mark a gap with ___ . One gap per item: there is one input per item. Inline Markdown allowed."),
  options: z.array(text).optional().describe("Required for multiple_choice (2-8 options), not allowed for other types"),
  hint: z.string().optional().describe("Shown on tap, e.g. the base form of a word"),
  expected: z
    .union([text, z.array(text).min(1)])
    .optional()
    .describe("Model answer, or a list of accepted answers. Hidden from the learner until grading. For multiple_choice, repeat the full text of the correct option."),
});

export const exerciseSchema = z.strictObject({
  id: id.describe("Unique across the lesson's exercises"),
  type: exerciseTypeSchema.describe(
    "fill_blank: one-line input. multiple_choice: radio buttons. writing: large text box. rewrite, translate, short_answer, dialogue_questions: small growing text box."
  ),
  instructions: text.describe("What to do. Markdown."),
  context_markdown: z.string().optional().describe("Text the items refer to, such as a dialogue or passage. Required for dialogue_questions. Markdown."),
  items: z.array(itemSchema).min(1, "An exercise needs at least one item"),
});

export const sectionSchema = z.strictObject({
  id: id.describe("Unique across the lesson's sections"),
  language: languageSchema.describe("Language being studied in this section"),
  topic: text
    .max(80)
    .describe("Grammar topic used for progress tracking, e.g. inversion or genitive. Reuse the exact name from get_progress when the topic already exists."),
  level: text.max(20).describe("CEFR level, e.g. C1 or A2"),
  intro_markdown: text.describe("The explanation: Markdown with tables, lists and examples. For Polish, write it in Ukrainian. Do not repeat the vocab here."),
  vocab: z.array(vocabSchema).default([]),
  exercises: z.array(exerciseSchema).min(1, "A section needs at least one exercise"),
});

export const lessonSchema = z
  .strictObject({
    title: text.max(160),
    date: z.iso.date("Use YYYY-MM-DD").describe("Lesson date, YYYY-MM-DD"),
    sections: z.array(sectionSchema).min(1, "A lesson needs at least one section"),
  })
  .superRefine((lesson, ctx) => {
    const seen = { section: new Map<string, string>(), exercise: new Map<string, string>(), item: new Map<string, string>() };
    const unique = (kind: keyof typeof seen, value: string, path: (string | number)[]) => {
      const first = seen[kind].get(value);
      if (first) {
        ctx.addIssue({ code: "custom", path, message: `Duplicate ${kind} id "${value}", first used at ${first}. Ids must be unique across the whole lesson.` });
      } else seen[kind].set(value, formatPath(path));
    };
    lesson.sections.forEach((section, s) => {
      unique("section", section.id, ["sections", s, "id"]);
      section.exercises.forEach((exercise, e) => {
        const at = ["sections", s, "exercises", e];
        unique("exercise", exercise.id, [...at, "id"]);
        if (exercise.type === "dialogue_questions" && !exercise.context_markdown?.trim()) {
          ctx.addIssue({ code: "custom", path: [...at, "context_markdown"], message: "dialogue_questions needs the dialogue in context_markdown" });
        }
        exercise.items.forEach((item, i) => {
          const itemAt = [...at, "items", i];
          unique("item", item.id, [...itemAt, "id"]);
          if (exercise.type !== "multiple_choice") {
            if (item.options) ctx.addIssue({ code: "custom", path: [...itemAt, "options"], message: `options is only for multiple_choice, this exercise is ${exercise.type}` });
            return;
          }
          const options = item.options ?? [];
          if (options.length < 2 || options.length > 8) {
            ctx.addIssue({ code: "custom", path: [...itemAt, "options"], message: "multiple_choice needs 2-8 options" });
          } else if (new Set(options).size !== options.length) {
            ctx.addIssue({ code: "custom", path: [...itemAt, "options"], message: "Options must be different from each other" });
          } else if (expectedList(item.expected).some((answer) => !options.includes(answer))) {
            ctx.addIssue({ code: "custom", path: [...itemAt, "expected"], message: "expected must repeat the full text of one of the options exactly, not its letter or number" });
          }
        });
      });
    });
  });

export type Lesson = z.infer<typeof lessonSchema>;
export type Section = Lesson["sections"][number];
export type Exercise = Section["exercises"][number];
export type Item = Exercise["items"][number];
export type Vocab = Section["vocab"][number];
export type Language = z.infer<typeof languageSchema>;
export type Status = "new" | "in_progress" | "submitted" | "graded";
export type Correct = "yes" | "partial" | "no";

export interface Feedback {
  correct: Correct;
  correction: string;
  explanation: string;
  score: number;
}
export interface LessonSummary {
  lesson_id: string;
  slug: string;
  title: string;
  date: string;
  languages: Language[];
  topics: { language: Language; topic: string }[];
  status: Status;
  answered: number;
  total: number;
  /** Average item score from 0 to 1, once graded. */
  score: number | null;
  created_at: string;
  submitted_at: string | null;
  graded_at: string | null;
}
export interface LessonView extends LessonSummary {
  content: Lesson;
  answers: Record<string, string>;
  overall_comment: string | null;
  feedback: Record<string, Feedback>;
}
export interface TopicStat {
  language: Language;
  topic: string;
  attempts: number;
  avg_score: number;
  last_score: number;
  last_seen: string;
}
export interface Progress {
  topics: TopicStat[];
  weak_topics: TopicStat[];
  streak: { current_days: number; longest_days: number; last_practised: string | null };
  lessons_submitted: number;
}
export interface Card extends Vocab {
  key: string;
  language: Language;
  lesson_title: string;
  box: number;
}
export interface CardDeck {
  due: Card[];
  total: number;
  next_due_at: string | null;
}

export function expectedList(expected: Item["expected"]): string[] {
  return expected === undefined ? [] : Array.isArray(expected) ? expected : [expected];
}

export function allItems(lesson: Lesson) {
  return lesson.sections.flatMap((section) =>
    section.exercises.flatMap((exercise) => exercise.items.map((item) => ({ section, exercise, item })))
  );
}

export function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((out, key) => (typeof key === "number" ? `${out}[${key}]` : out ? `${out}.${String(key)}` : String(key)), "");
}

/** One line per problem, with the path to it, so the caller can fix everything in one go. */
export function formatIssues(error: z.ZodError): string {
  const lines = error.issues.map((issue) => `- ${formatPath(issue.path) || "(root)"}: ${issue.message}`);
  const shown = lines.slice(0, 40);
  if (lines.length > shown.length) shown.push(`- ...and ${lines.length - shown.length} more`);
  return shown.join("\n");
}
