import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { browser, call, connectClaude, ORIGIN, sampleLesson } from "./helpers";

async function mcpClient(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", ORIGIN), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (url, init) => {
        const request = new Request(url, init);
        // A real client sends this itself; the MCP handler checks it.
        request.headers.set("Host", new URL(ORIGIN).host);
        return exports.default.fetch(request);
      },
    })
  );
  return client;
}

describe("connecting", () => {
  it("answers 401 with a pointer to the metadata Claude needs", async () => {
    const response = await call("/mcp", { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);

    const server = (await (await call("/.well-known/oauth-authorization-server")).json()) as any;
    expect(server.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
    expect(server.code_challenge_methods_supported).toEqual(["S256"]);
    // Claude uses its published identity only when both of these are advertised.
    expect(server.client_id_metadata_document_supported).toBe(true);
    expect(server.token_endpoint_auth_methods_supported).toContain("none");
  });

  it("asks the owner to log in and allow, then issues refreshable tokens", async () => {
    const { toLogin, consentHtml, callback, tokens, client_id } = await connectClaude();
    expect(toLogin.headers.get("Location")).toMatch(/^\/login\?next=/);
    expect(consentHtml).toContain("claude.ai");
    expect(callback.origin).toBe("https://claude.ai");
    expect(callback.searchParams.get("state")).toBe("abc");
    const refreshed = await call("/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id }),
    });
    expect(refreshed.status).toBe(200);
  });

  it("refuses a made-up token", async () => {
    expect((await call("/mcp", { method: "POST", headers: { Authorization: "Bearer owner:x:y" }, body: "{}" })).status).toBe(401);
  });
});

describe("tools", () => {
  let client: Client;
  beforeEach(async () => {
    client = await mcpClient((await connectClaude()).tokens.access_token);
  });

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    const text = result.content[0]!.text;
    return { isError: result.isError ?? false, text, data: result.isError ? undefined : JSON.parse(text) };
  }

  async function submittedLesson(topic = "genitive") {
    const lesson = sampleLesson();
    lesson.sections = [{ ...lesson.sections[1]!, topic }];
    const { data } = await tool("create_lesson", { lesson });
    const api = await browser();
    await api("POST", `/api/lessons/${data.url.split("/l/")[1]}/submit`, { answers: { "pl-gen-fill-1": "czasu", "pl-gen-fill-2": "cukiera" } });
    return data.lesson_id as string;
  }

  it("lists the six tools, with the lesson format spelled out", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["create_lesson", "get_answers", "get_lesson", "get_progress", "list_lessons", "submit_feedback"]);
    const lesson = JSON.stringify(tools.find((t) => t.name === "create_lesson")!.inputSchema);
    for (const word of ["intro_markdown", "dialogue_questions", "context_markdown", "Unique across the WHOLE lesson"]) expect(lesson).toContain(word);
    expect(client.getInstructions()).toContain("get_progress");
  });

  it("creates a lesson and returns its link", async () => {
    const { data } = await tool("create_lesson", { lesson: sampleLesson() });
    expect(data.url).toMatch(/^https:\/\/lessons\.example\.com\/l\/2026-12-27-sample-inversion-/);
    expect((await tool("get_lesson", { lesson_id: data.lesson_id })).data.content).toEqual(sampleLesson());
    expect((await tool("list_lessons", { status: "new" })).data.lessons).toHaveLength(1);
    expect((await tool("list_lessons", { status: "graded" })).data.lessons).toHaveLength(0);
  });

  it("explains an invalid lesson and saves nothing", async () => {
    const lesson = sampleLesson() as any;
    lesson.sections[0].exercises[0].items[1].id = "en-inv-choice-1";
    delete lesson.sections[1].level;
    const result = await tool("create_lesson", { lesson });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("sections[1].level");
    expect((await tool("create_lesson", {})).isError).toBe(true);
    expect((await tool("list_lessons")).data.lessons).toHaveLength(0);
  });

  it("returns prompts, expected and given answers", async () => {
    const { data } = await tool("get_answers", { lesson_id: await submittedLesson() });
    expect(data).toMatchObject({ ready_to_grade: true, answered: 2, total: 9 });
    const [first, , third] = data.exercises[0].items;
    expect(first).toMatchObject({ item_id: "pl-gen-fill-1", prompt: "Nie mam ___ (czas).", expected: "czasu", answer: "czasu" });
    expect(third.answer).toBeNull();
  });

  it("grades, fills in skipped items, and doesn't count a regrade twice", async () => {
    const lesson_id = await submittedLesson(" Genitive ");
    const grade = (correct: string) =>
      tool("submit_feedback", {
        lesson_id,
        overall_comment: "Добре!",
        items: [
          { item_id: "pl-gen-fill-1", correct: "yes" },
          { item_id: "pl-gen-fill-2", correct, correction: "cukru", explanation: "Голосний **e** випадає." },
        ],
      });
    expect((await grade("partial")).data).toMatchObject({ status: "graded", items_graded: 9, score: 0.167 });
    const { feedback } = (await tool("get_lesson", { lesson_id })).data;
    expect(feedback["pl-gen-fill-2"]).toEqual({ correct: "partial", correction: "cukru", explanation: "Голосний **e** випадає.", score: 0.5 });
    expect(feedback["pl-dialogue-1"]).toMatchObject({ correct: "no", correction: "Marek idzie do sklepu.", score: 0 });

    await grade("yes");
    const progress = (await tool("get_progress")).data;
    expect(progress.topics).toHaveLength(1);
    expect(progress.topics[0]).toMatchObject({ language: "pl", topic: "genitive", attempts: 1, avg_score: 0.222 });
    expect(progress.weak_topics).toHaveLength(1);
    expect(progress.streak.current_days).toBe(1);
  });

  it("averages a topic over lessons", async () => {
    const all = (correct: string) => ["pl-gen-fill-1", "pl-gen-fill-2"].map((item_id) => ({ item_id, correct }));
    for (const correct of ["no", "yes"]) {
      await tool("submit_feedback", { lesson_id: await submittedLesson(), overall_comment: "ok", items: all(correct) });
    }
    expect((await tool("get_progress")).data.topics[0]).toMatchObject({ attempts: 2, avg_score: 0.111, last_score: 0.222 });
  });

  it("documents pronunciation where the lesson is written", async () => {
    const tool = (await client.listTools()).tools.find((t) => t.name === "create_lesson")!;
    expect(tool.description).toContain("pociąg → почьонґ");
    expect(JSON.stringify(tool.inputSchema)).toContain("example_pronunciation");
  });

  it("turns grading into skill levels, with or without a skill tag", async () => {
    const lesson_id = await submittedLesson();
    const suggested = (await tool("get_answers", { lesson_id })).data.exercises.map((e: any) => e.skill);
    expect(suggested).toEqual(["grammar", "translation", "reading"]);
    const grade = (skill?: string) =>
      tool("submit_feedback", { lesson_id, overall_comment: "ok", items: [{ item_id: "pl-gen-fill-1", correct: "yes" }, { item_id: "pl-gen-fill-2", correct: "yes", skill }] });
    const level = async (skill: string) => (await tool("get_progress")).data.skills.find((s: any) => s.skill === skill);

    await grade();
    expect(await level("grammar")).toMatchObject({ language: "pl", topic: "genitive", level: 3, cefr: "A2.1", items: 4 });
    expect(await level("vocabulary")).toMatchObject({ topic: null, level: 0, items: 0 });
    await grade("vocabulary");
    expect(await level("grammar")).toMatchObject({ level: 2, cefr: "A1.2", items: 3 });
    expect(await level("vocabulary")).toMatchObject({ level: 3, cefr: "A2.1", items: 1 });
    expect((await grade("juggling")).isError).toBe(true);
  });

  it("grades English and Polish separately", async () => {
    const { data } = await tool("create_lesson", { lesson: sampleLesson() });
    const { lesson_id } = data;
    await (await browser())("POST", `/api/lessons/${data.url.split("/l/")[1]}/submit`, { answers: { "en-idioms-1": "corners", "pl-gen-fill-1": "czas" } });
    const items = [{ item_id: "en-idioms-1", correct: "yes" }, { item_id: "pl-gen-fill-1", correct: "no" }];
    const send = (comments: object) => tool("submit_feedback", { lesson_id, items, ...comments });

    expect((await send({})).text).toContain("language_comments.en: missing");
    const half = await send({ language_comments: { en: "Good." } });
    expect(half.isError).toBe(true);
    expect(half.text).toContain("language_comments.pl: missing");

    expect((await send({ language_comments: { en: "Good.", pl: "Повторіть родовий." } })).data.scores).toEqual({ en: 0.125, pl: 0 });
    const lesson = (await tool("get_lesson", { lesson_id })).data;
    expect(lesson).toMatchObject({ overall_comment: null, language_comments: { en: "Good.", pl: "Повторіть родовий." }, scores: { en: 0.125, pl: 0 } });
    expect((await tool("list_lessons", { status: "graded" })).data.lessons[0].scores).toEqual({ en: 0.125, pl: 0 });

    // The first version of the tool sent one comment for everything.
    expect((await send({ overall_comment: "ok" })).isError).toBe(false);
    expect((await tool("get_lesson", { lesson_id })).data).toMatchObject({ overall_comment: "ok", language_comments: {}, scores: { en: 0.125, pl: 0 } });
  });

  it("refuses a comment for a language the lesson doesn't have", async () => {
    const lesson_id = await submittedLesson();
    const result = await tool("submit_feedback", { lesson_id, language_comments: { en: "x", pl: "y" }, items: [{ item_id: "pl-gen-fill-1", correct: "yes" }, { item_id: "pl-gen-fill-2", correct: "no" }] });
    expect(result.text).toContain("this lesson has no en section");
  });

  it("refuses feedback that is incomplete, unknown, out of range or too early", async () => {
    const lesson_id = await submittedLesson();
    const send = (items: unknown[], id = lesson_id) => tool("submit_feedback", { lesson_id: id, overall_comment: "ok", items });
    const incomplete = await send([{ item_id: "pl-gen-fill-1", correct: "yes" }, { item_id: "zzz", correct: "no" }]);
    expect(incomplete.isError).toBe(true);
    expect(incomplete.text).toContain("pl-gen-fill-2: answered by the learner but missing");
    expect(incomplete.text).toContain("zzz: no such item");
    expect((await send([{ item_id: "pl-gen-fill-1", correct: "yes", score: 100 }])).isError).toBe(true);
    expect((await tool("get_lesson", { lesson_id })).data.status).toBe("submitted");

    const { data } = await tool("create_lesson", { lesson: sampleLesson() });
    expect((await send([{ item_id: "pl-gen-fill-1", correct: "yes" }], data.lesson_id)).text).toContain("has not submitted it yet");
    expect((await tool("get_answers", { lesson_id: "missing" })).text).toContain("list_lessons");
  });
});
