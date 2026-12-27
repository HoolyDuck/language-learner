import type { CardDeck, LessonSummary, LessonView, Progress, Status } from "../shared/lesson";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      keepalive,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the app. Check your connection.", 0);
  }
  if (response.status === 401) {
    location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
    return new Promise(() => {}); // the page is leaving
  }
  const data = await response.json().catch(() => ({ error: "The app sent an unreadable reply." }));
  if (!response.ok) throw new ApiError(data.error, response.status);
  return data;
}

type Answers = Record<string, string>;
export const api = {
  lessons: () => call<LessonSummary[]>("GET", "/lessons"),
  lesson: (slug: string) => call<LessonView>("GET", `/lessons/${slug}`),
  save: (slug: string, answers: Answers, keepalive = false) => call<{ status: Status }>("PUT", `/lessons/${slug}/answers`, { answers }, keepalive),
  submit: (slug: string, answers: Answers) => call<{ status: Status }>("POST", `/lessons/${slug}/submit`, { answers }),
  reopen: (slug: string) => call<{ status: Status }>("POST", `/lessons/${slug}/reopen`),
  progress: () => call<Progress>("GET", "/progress"),
  cards: () => call<CardDeck>("GET", "/cards"),
  reviewCard: (key: string, known: boolean) => call<{ ok: true }>("POST", "/cards", { key, known }),
};
