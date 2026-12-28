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

export const SKILLS = ["vocabulary", "grammar", "reading", "translation", "writing", "spelling"] as const;
export const skillSchema = z.enum(SKILLS);
export type Skill = z.infer<typeof skillSchema>;

/** How create_lesson asks for Polish sounds to be written. The app's sound key (PronunciationKey) shows the same rules. */
export const PRONUNCIATION_GUIDE = `Write Polish sounds in Ukrainian letters, not Latin or IPA:
ą → он (ом before b, p); ę → ен (ем before b, p), but plain е at the end of a word; ó → у; ł → ў; w → в;
ś, si → шь; ć, ci → чь; ź, zi → жь; dź, dzi → джь; ń → нь;
ż, rz → ж, but rz → ш after p, t, k, ch; sz → ш; cz → ч; dz → дз; dż → дж; szcz → щ;
g → ґ; h, ch → х; y → и; i → і; j → й (ja, je, ju → я, є, ю); l → л, but la, lo, lu → ля, льо, лю.
Keep ь between a soft consonant and its vowel (cia → чьа, dzie → джье). Other consonants before i + vowel: nie → нє, bia → бя.
Keep the final consonant as written, without devoicing.
Examples: pociąg → почьонґ, ciocia → чьочьа, dziękuję → джьенкує, przepraszam → пшепрашам, mały → маўи, sześć → шешьчь.`;

const pronunciation = z
  .string()
  .trim()
  .min(1, "Must not be empty")
  .refine((value) => !/\p{Script=Latin}/u.test(value), "Write the pronunciation in Ukrainian letters only, e.g. pociąg → почьонґ")
  .optional();

export const vocabSchema = z.strictObject({
  term: text,
  pronunciation: pronunciation.describe("Polish only: how the term sounds, in Ukrainian letters, e.g. почьонґ. Shown under the term."),
  meaning: text.describe("Definition. For Polish, write it in Ukrainian."),
  example: text.describe("Example sentence in the studied language"),
  example_pronunciation: pronunciation.describe("Polish only: how the example sounds, in Ukrainian letters. Shown under the example."),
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

export const dialogueLineSchema = z.strictObject({
  speaker: z.string().optional().describe("Name shown before the line"),
  text: text.describe("What is said. Plain text."),
  pronunciation: pronunciation.describe("Polish only: how the line sounds, in Ukrainian letters. Shown under the line."),
});

export const exerciseSchema = z.strictObject({
  id: id.describe("Unique across the lesson's exercises"),
  type: exerciseTypeSchema.describe(
    "fill_blank: one-line input. multiple_choice: radio buttons. writing: large text box. rewrite, translate, short_answer, dialogue_questions: small growing text box."
  ),
  instructions: text.describe("What to do. Markdown."),
  context_markdown: z.string().optional().describe("Text the items refer to, such as a reading passage. Markdown. For a dialogue, prefer the dialogue field."),
  dialogue: z
    .array(dialogueLineSchema)
    .min(1)
    .optional()
    .describe("A dialogue, line by line, so each Polish line can carry its pronunciation. dialogue_questions needs this or context_markdown."),
  items: z.array(itemSchema).min(1, "An exercise needs at least one item"),
});

export const sectionSchema = z.strictObject({
  id: id.describe("Unique across the lesson's sections"),
  language: languageSchema.describe("Language being studied in this section"),
  topic: text
    .max(80)
    .describe("Grammar topic used for progress tracking, e.g. inversion or genitive. Reuse the exact name from get_progress when the topic already exists."),
  level: text.max(20).describe("CEFR level of this section's exercises: A1, A2, B1, B2, C1 or C2. Skill levels on the progress page are worked out from it, so set it honestly."),
  intro_markdown: text.describe("The explanation: Markdown with tables, lists and examples. For Polish, write it in Ukrainian; you can add the sound of a Polish word in square brackets, e.g. *pociąg* [почьонґ]. Do not repeat the vocab here."),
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
      const polishOnly = (value: string | undefined, path: (string | number)[]) => {
        if (value && section.language !== "pl") ctx.addIssue({ code: "custom", path, message: "Pronunciation in Ukrainian letters is only for Polish sections" });
      };
      section.vocab.forEach((vocab, v) => {
        polishOnly(vocab.pronunciation, ["sections", s, "vocab", v, "pronunciation"]);
        polishOnly(vocab.example_pronunciation, ["sections", s, "vocab", v, "example_pronunciation"]);
      });
      section.exercises.forEach((exercise, e) => {
        const at = ["sections", s, "exercises", e];
        unique("exercise", exercise.id, [...at, "id"]);
        exercise.dialogue?.forEach((line, l) => polishOnly(line.pronunciation, [...at, "dialogue", l, "pronunciation"]));
        if (exercise.type === "dialogue_questions" && !exercise.dialogue && !exercise.context_markdown?.trim()) {
          ctx.addIssue({ code: "custom", path: [...at, "dialogue"], message: "dialogue_questions needs the dialogue in dialogue or context_markdown" });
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
  /** The same average for each language on its own. */
  scores: Partial<Record<Language, number>>;
  created_at: string;
  submitted_at: string | null;
  graded_at: string | null;
}
export interface LessonView extends LessonSummary {
  content: Lesson;
  answers: Record<string, string>;
  overall_comment: string | null;
  language_comments: Partial<Record<Language, string>>;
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
export interface SkillLevel {
  language: Language;
  skill: Skill;
  /** Set for grammar only, which has one level per topic. */
  topic: string | null;
  /** 1 (A1.1) to 12 (C2.2), or 0 when not practised yet. */
  level: number;
  /** The same level by name, e.g. "B1.2". */
  cefr: string | null;
  /** How many graded items the level is based on. */
  items: number;
  last_seen: string | null;
}
export interface Progress {
  skills: SkillLevel[];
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
