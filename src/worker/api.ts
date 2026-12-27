import { z } from "zod";
import { formatIssues } from "../shared/lesson";
import { forLearner, getCards, getLesson, getProgress, listLessons, reopenLesson, reviewCard, saveAnswers, UserError } from "./store";

const answersBody = z.object({ answers: z.record(z.string(), z.string().max(20_000)) });
const cardBody = z.object({ key: z.string(), known: z.boolean() });

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new UserError(formatIssues(parsed.error));
  return parsed.data;
}

async function route(request: Request, env: Env, path: string): Promise<unknown> {
  const call = `${request.method} ${path}`;
  if (call === "GET /lessons") return listLessons(env.DB);
  if (call === "GET /progress") return getProgress(env.DB, env.TIME_ZONE);
  if (call === "GET /cards") return getCards(env.DB);
  if (call === "POST /cards") {
    const { key, known } = await body(request, cardBody);
    await reviewCard(env.DB, key, known);
    return { ok: true };
  }
  const match = call.match(/^(GET|PUT|POST) \/lessons\/([^/]+)(?:\/(answers|submit|reopen))?$/);
  if (match) {
    const [, method, slug, action] = match as unknown as [string, string, string, string | undefined];
    if (method === "GET" && !action) return forLearner(await getLesson(env.DB, slug));
    if (method === "PUT" && action === "answers") return { status: await saveAnswers(env.DB, slug, (await body(request, answersBody)).answers) };
    if (method === "POST" && action === "submit") return { status: await saveAnswers(env.DB, slug, (await body(request, answersBody)).answers, true) };
    if (method === "POST" && action === "reopen") {
      await reopenLesson(env.DB, slug);
      return { status: "in_progress" };
    }
  }
  throw new UserError("Not found", 404);
}

/** The caller has already checked the session. */
export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const headers = { "Cache-Control": "no-store" };
  try {
    const origin = request.headers.get("Origin");
    if (request.method !== "GET" && origin !== url.origin) throw new UserError("Cross-site request refused", 403);
    return Response.json(await route(request, env, url.pathname.slice("/api".length)), { headers });
  } catch (error) {
    if (error instanceof UserError) return Response.json({ error: error.message }, { status: error.status, headers });
    console.error(error);
    return Response.json({ error: "Something went wrong on the server." }, { status: 500, headers });
  }
}
