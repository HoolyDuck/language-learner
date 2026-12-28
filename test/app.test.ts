import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createLesson, submitFeedback } from "../src/worker/store";
import { browser, call, cookiesFrom, login, ORIGIN, sampleLesson } from "./helpers";

describe("owner login", () => {
  it("keeps the API closed without a session, or with a forged one", async () => {
    expect((await call("/api/lessons")).status).toBe(401);
    const forged = `__Host-session=${Math.floor(Date.now() / 1000) + 1000}.${"0".repeat(64)}`;
    expect((await call("/api/lessons", { headers: { Cookie: forged } })).status).toBe(401);
  });

  it("signs in with the right password and returns to the lesson", async () => {
    const response = await login(undefined, "/l/abc");
    expect(response.headers.get("Location")).toBe("/l/abc");
    expect((await call("/api/lessons", { headers: { Cookie: cookiesFrom(response) } })).status).toBe(200);
  });

  it("never redirects to another site", async () => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      expect((await login(undefined, next)).headers.get("Location")).toBe("/");
    }
  });

  it("locks an address after ten wrong passwords, and only that address", async () => {
    for (let i = 0; i < 10; i++) expect((await login("nope", "/", "2.2.2.2")).status).toBe(401);
    expect((await login(undefined, "/", "2.2.2.2")).status).toBe(429);
    expect((await login(undefined, "/", "3.3.3.3")).status).toBe(302);
  });

  it("refuses writes from another site", async () => {
    const cookie = cookiesFrom(await login());
    const response = await call("/api/cards", { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example" }, body: "{}" });
    expect(response.status).toBe(403);
  });
});

describe("answering a lesson", () => {
  it("autosaves, submits, locks, and hides expected answers until grading", async () => {
    const { lesson_id, slug } = await createLesson(env.DB, sampleLesson());
    const api = await browser();
    const path = `/api/lessons/${slug}`;

    const fresh = (await api("GET", path)).body;
    expect(fresh.status).toBe("new");
    expect(JSON.stringify(fresh)).not.toContain('"expected"');

    expect((await api("PUT", `${path}/answers`, { answers: { "pl-gen-fill-1": "часу" } })).body.status).toBe("in_progress");
    await api("PUT", `${path}/answers`, { answers: { "pl-gen-fill-1": "czasu, żółć, ґ" } });
    expect((await api("GET", path)).body.answers).toEqual({ "pl-gen-fill-1": "czasu, żółć, ґ" });
    expect((await api("PUT", `${path}/answers`, { answers: { nope: "x" } })).status).toBe(400);

    expect((await api("POST", `${path}/submit`, { answers: { "pl-gen-fill-2": "cukru" } })).body.status).toBe("submitted");
    const submitted = (await api("GET", path)).body;
    expect(submitted.answered).toBe(2);
    expect(JSON.stringify(submitted)).not.toContain('"expected"');
    expect((await api("PUT", `${path}/answers`, { answers: { "pl-gen-fill-2": "x" } })).status).toBe(409);

    expect((await api("POST", `${path}/reopen`)).body.status).toBe("in_progress");
    await api("POST", `${path}/submit`, { answers: {} });
    await submitFeedback(env.DB, lesson_id, { overall: "Добре!" }, [
      { item_id: "pl-gen-fill-1", correct: "yes" },
      { item_id: "pl-gen-fill-2", correct: "yes" },
    ]);
    const graded = (await api("GET", path)).body;
    expect(graded.status).toBe("graded");
    expect(JSON.stringify(graded)).toContain('"expected"');
    expect((await api("POST", `${path}/reopen`)).status).toBe(409);
  });

  it("answers 404 for a lesson that doesn't exist", async () => {
    expect((await (await browser())("GET", "/api/lessons/nope")).status).toBe(404);
  });
});

describe("flashcards", () => {
  it("adds words once a lesson is started and brings them back later", async () => {
    const { slug } = await createLesson(env.DB, sampleLesson());
    const api = await browser();
    expect((await api("GET", "/api/cards")).body.total).toBe(0);
    await api("PUT", `/api/lessons/${slug}/answers`, { answers: { "en-idioms-1": "corners" } });

    const deck = (await api("GET", "/api/cards")).body;
    expect(deck.total).toBe(16);
    expect(deck.due).toHaveLength(16);
    await api("POST", "/api/cards", { key: "pl:sklep", known: true });
    const after = (await api("GET", "/api/cards")).body;
    expect(after.due.map((c: any) => c.key)).not.toContain("pl:sklep");
    expect(Date.parse(after.next_due_at)).toBeGreaterThan(Date.now());
  });
});

it("serves the app's own origin only for OAuth metadata", async () => {
  const metadata = (await (await call("/.well-known/oauth-protected-resource/mcp")).json()) as any;
  expect(metadata.resource).toBe(`${ORIGIN}/mcp`);
});
