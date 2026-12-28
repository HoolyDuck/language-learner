import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { allItems, formatIssues, lessonSchema, PRONUNCIATION_GUIDE, skillSchema } from "../shared/lesson";
import { deriveSkill } from "./skills";
import { createLesson, getLesson, getProgress, listLessons, submitFeedback, UserError } from "./store";

const INSTRUCTIONS = `Language practice app for one learner who studies English (C1) and Polish (A2) and is a native Ukrainian speaker.

Writing a lesson: call get_progress first to pick topics (bring weak topics back from a new angle, avoid repeating strong recent ones), then list_lessons to see what was covered recently, then create_lesson. Post the returned url in the chat: the learner answers in the app, not in the chat. Do not paste the lesson itself.

Grading: call list_lessons with status "submitted", then get_answers for each, then submit_feedback. Grade English and Polish separately: each language gets its own score and its own comment. The learner sees the feedback in the app.

Language rules: explain Polish in Ukrainian, comparing with Ukrainian forms and flagging false friends. Explain English in English.`;

const lessonId = z.string().min(1).describe("lesson_id from create_lesson or list_lessons (the slug from the lesson url also works)");

const feedbackItem = z.strictObject({
  item_id: z.string().describe("Item id from get_answers"),
  correct: z.enum(["yes", "partial", "no"]).describe('"partial" for the right idea with a small mistake'),
  correction: z.string().default("").describe("The corrected answer in the studied language. Leave empty when correct is yes and there is nothing to add."),
  explanation: z.string().default("").describe("Why, in one to three sentences: Ukrainian for Polish items, English for English items. Markdown allowed."),
  score: z.number().min(0).max(1).optional().describe("From 0 to 1, NOT 0-100. Defaults to 1 for yes, 0.5 for partial, 0 for no."),
  skill: skillSchema
    .optional()
    .describe(
      'What this item shows about the learner. Leave out to keep the skill get_answers lists for the item. Set it when the mistake was about something else, e.g. "spelling" (Polish items only) when only Polish letters were wrong, or "vocabulary" for a wrong word in a grammar exercise.'
    ),
});

const reply = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

async function run(work: () => Promise<unknown>) {
  try {
    return reply(await work());
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    const text = error instanceof UserError ? error.message : "The app failed to handle this call. Try again; if it repeats, tell the learner.";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}

export function createServer(env: Env, origin: string) {
  const db = env.DB;
  const url = (slug: string) => `${origin}/l/${slug}`;
  const server = new McpServer({ name: "language-learner", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  // The lesson schema is advertised in full but checked in the handler, so every problem comes back
  // in one readable list instead of the SDK's raw validation error.
  const advertised = z.object({ lesson: z.unknown().meta({ ...z.toJSONSchema(lessonSchema, { io: "input" }), $schema: undefined }) });

  server.registerTool(
    "create_lesson",
    {
      title: "Create lesson",
      description: `Save a new lesson in the learner's practice app and get the link to it. Returns { lesson_id, url }. Post the url in the chat.

The lesson has sections (one per language and topic). Each section has an explanation (intro_markdown), vocab cards and exercises; each exercise item gets its own input box in the app.

Rules:
- Every item id must be unique across the whole lesson, for example "pl-gen-ex2-3".
- One question or one gap (___) per item. Split a sentence with two gaps into two items.
- Give "expected" for every item that has a definite answer. The learner can't see it until the lesson is graded, so never put answers in prompt, hint, instructions or intro_markdown.
- multiple_choice needs options, and expected must repeat the correct option's text exactly.
- dialogue_questions needs the dialogue: use the dialogue field, one entry per line (context_markdown still works).
- Polish sections: add pronunciation to every vocab term, vocab example (example_pronunciation) and dialogue line. It is shown under the Polish text. These fields are optional and not allowed in English sections.
- Polish sections: write intro_markdown, meanings and explanations in Ukrainian. English sections: in English.
- A usual daily lesson has one English C1 section (8 idioms, a grammar point with worked examples, exercises, a writing prompt) and one Polish A2 section (8 words, a case with a table of forms, exercises, a short dialogue with questions).

If the lesson is invalid nothing is saved and the error lists every problem with its path. Fix them all and call again with the full lesson. Each successful call creates a new lesson, so do not repeat a call that returned a url.

Pronunciation: ${PRONUNCIATION_GUIDE}`,
      inputSchema: advertised,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ lesson }) =>
      run(async () => {
        let input = lesson;
        if (typeof input === "string") {
          try {
            input = JSON.parse(input);
          } catch {
            throw new UserError("lesson was sent as text that is not valid JSON. Send it as an object.");
          }
        }
        const parsed = lessonSchema.safeParse(input);
        if (!parsed.success) throw new UserError(`The lesson was not saved. Fix these problems and send the full lesson again:\n${formatIssues(parsed.error)}`);
        const { lesson_id, slug } = await createLesson(db, parsed.data);
        return { lesson_id, url: url(slug) };
      })
  );

  server.registerTool(
    "list_lessons",
    {
      title: "List lessons",
      description: `List lessons, newest first, with topics, status, how many items are answered, and once graded the average score (0 to 1), both overall (score) and per language (scores.en, scores.pl).
Status: new (not opened), in_progress (some answers saved), submitted (finished and WAITING FOR YOU TO GRADE), graded.
Call with status "submitted" to find lessons to grade. Call without status before writing a lesson to see which topics were covered recently.`,
      inputSchema: z.object({ status: z.enum(["new", "in_progress", "submitted", "graded"]).optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ status }) =>
      run(async () => ({ lessons: (await listLessons(db, status)).map(({ slug, ...lesson }) => ({ ...lesson, url: url(slug) })) }))
  );

  server.registerTool(
    "get_lesson",
    {
      title: "Get lesson",
      description: "Get one lesson's full content as it was created, including expected answers, plus its status, and the feedback if it has been graded. To grade, use get_answers instead.",
      inputSchema: z.object({ lesson_id: lessonId }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ lesson_id }) =>
      run(async () => {
        const { slug, answers: _answers, ...lesson } = await getLesson(db, lesson_id);
        return { ...lesson, url: url(slug) };
      })
  );

  server.registerTool(
    "get_answers",
    {
      title: "Get answers",
      description: `Get everything needed to grade a lesson: each item with its prompt, expected answer and the learner's answer (null if skipped).
Grade only when ready_to_grade is true. Judge meaning and grammar, not exact match with expected: accept other correct answers. Missing Polish diacritics are a small mistake ("partial"). skill is what the item counts towards on the progress page; submit_feedback can override it per item. Then call submit_feedback.`,
      inputSchema: z.object({ lesson_id: lessonId }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ lesson_id }) =>
      run(async () => {
        const lesson = await getLesson(db, lesson_id);
        const contexts = new Map(allItems(lesson.content).map(({ section, exercise }) => [exercise.id, { section, exercise }]));
        return {
          lesson_id: lesson.lesson_id,
          title: lesson.title,
          status: lesson.status,
          ready_to_grade: lesson.status === "submitted",
          answered: lesson.answered,
          total: lesson.total,
          exercises: [...contexts.values()].map(({ section, exercise }) => ({
            exercise_id: exercise.id,
            language: section.language,
            level: section.level,
            topic: section.topic,
            type: exercise.type,
            instructions: exercise.instructions,
            context_markdown: exercise.context_markdown,
            dialogue: exercise.dialogue?.map((line) => (line.speaker ? `${line.speaker}: ${line.text}` : line.text)),
            skill: deriveSkill(section, exercise),
            items: exercise.items.map((item) => ({
              item_id: item.id,
              prompt: item.prompt,
              options: item.options,
              hint: item.hint,
              expected: item.expected ?? null,
              answer: lesson.answers[item.id]?.trim() || null,
            })),
          })),
        };
      })
  );

  server.registerTool(
    "submit_feedback",
    {
      title: "Submit feedback",
      description: `Write the grading back into the app. Marks the lesson as graded and updates topic statistics. Only for lessons with status submitted (or graded, to replace earlier feedback).
English and Polish are graded separately. The app shows a score and a comment for each language, worked out from the items in its sections, so write one comment per language in language_comments and judge each language only on its own items.
Send every answered item, of both languages, in ONE call; the call replaces all earlier feedback for the lesson. Items the learner skipped may be left out: they are marked wrong with the expected answer shown.
Each item counts towards a skill level (vocabulary, grammar, reading, translation, writing, spelling). It is derived from the exercise; set skill on an item only to override it. Polish spelling is also measured automatically by comparing the answer with correction and expected, so write the correction with full Polish letters.
If anything is wrong with the call, nothing is saved and the error lists what to fix.`,
      inputSchema: z.object({
        lesson_id: lessonId,
        language_comments: z
          .strictObject({ en: z.string().min(1).optional(), pl: z.string().min(1).optional() })
          .optional()
          .describe(
            "One comment for each language in the lesson, shown next to that language's score. Two to five sentences: what went well, the main pattern to fix, what to revise. en in English, pl in Ukrainian. Markdown allowed."
          ),
        overall_comment: z.string().min(1).optional().describe("Older, single comment for the whole lesson, shown above both results. Not needed when language_comments covers every language."),
        items: z.array(feedbackItem).min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ lesson_id, overall_comment, language_comments, items }) =>
      run(async () => {
        const { slug, ...result } = await submitFeedback(db, lesson_id, { overall: overall_comment, languages: language_comments }, items);
        return { ...result, url: url(slug) };
      })
  );

  server.registerTool(
    "get_progress",
    {
      title: "Get progress",
      description: `Get statistics for choosing the next lesson's topics and exercise types.
skills: a level per language and skill, from 1 (cefr A1.1) to 12 (C2.2), or 0 when not practised yet, with items, the number of graded items behind it, and last_seen. Grammar has one level per topic. The learner sees these levels as 12 dots.
A level comes from the scores and the CEFR level of the sections practised, recent lessons weighing more: all right on B1 exercises shows B1.2, all wrong shows A2.1. To let the learner climb past the level practised, set harder sections. Under 5 items a level stops at .1. Give more practice where levels are low or 0.
Scores below run from 0 to 1.
topics: per language and topic, attempts (graded lessons), avg_score, last_score, last_seen. weak_topics: those with an average or last score under 0.75, weakest first; bring them back from a new angle. streak: consecutive days with a submitted lesson.
Topic names are matched ignoring case. Reuse them exactly in create_lesson so the statistics add up.`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => run(() => getProgress(db, env.TIME_ZONE))
  );

  return server;
}

const handlers = new Map<string, ReturnType<typeof createMcpHandler>>();

export function handleMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { origin, hostname } = new URL(request.url);
  let handler = handlers.get(origin);
  if (!handler) {
    const hosts = [hostname];
    handler = createMcpHandler(() => createServer(env, origin), {
      allowedHostnames: hosts,
      allowedOriginHostnames: [...hosts, "claude.ai", "claude.com"],
    });
    handlers.set(origin, handler);
  }
  return handler(request, env, ctx);
}
