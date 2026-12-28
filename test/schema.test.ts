import { describe, expect, it } from "vitest";
import { formatIssues, lessonSchema, type Lesson } from "../src/shared/lesson";
import { computeStreak } from "../src/worker/store";
import { sampleLesson } from "./helpers";

function problems(change: (lesson: any) => void): string {
  const lesson = sampleLesson();
  change(lesson);
  const parsed = lessonSchema.safeParse(lesson);
  return parsed.success ? "" : formatIssues(parsed.error);
}

describe("lesson schema", () => {
  it("accepts the sample lesson and keeps Polish and Ukrainian text intact", () => {
    const parsed: Lesson = lessonSchema.parse(sampleLesson());
    expect(parsed).toEqual(sampleLesson());
    expect(JSON.stringify(parsed)).toContain("książk**i**");
  });

  it("treats vocab as optional", () => {
    expect(problems((l) => delete l.sections[0].vocab)).toBe("");
  });

  it.each<[string, (l: any) => void, string]>([
    ["missing title", (l) => delete l.title, "- title:"],
    ["bad date", (l) => (l.date = "27.12.2026"), "- date: Use YYYY-MM-DD"],
    ["no sections", (l) => (l.sections = []), "- sections: A lesson needs at least one section"],
    ["unknown language", (l) => (l.sections[0].language = "de"), "- sections[0].language:"],
    ["unknown exercise type", (l) => (l.sections[0].exercises[1].type = "essay"), "- sections[0].exercises[1].type:"],
    ["misspelled key", (l) => (l.sections[0].vocabulary = []), 'Unrecognized key: "vocabulary"'],
    ["empty prompt", (l) => (l.sections[0].exercises[0].items[0].prompt = " "), "- sections[0].exercises[0].items[0].prompt: Must not be empty"],
    ["choice without options", (l) => delete l.sections[0].exercises[0].items[0].options, "options: multiple_choice needs 2-8 options"],
    ["choice answer given as a letter", (l) => (l.sections[0].exercises[0].items[0].expected = "B"), "expected must repeat the full text"],
    ["options on a text exercise", (l) => (l.sections[0].exercises[1].items[0].options = ["a", "b"]), "options is only for multiple_choice"],
    ["dialogue without a dialogue", (l) => delete l.sections[1].exercises[2].dialogue, "dialogue_questions needs the dialogue"],
  ])("explains %s", (_name, change, message) => {
    expect(problems(change)).toContain(message);
  });

  it("still accepts lessons in the first format, without pronunciation and with the dialogue as Markdown", () => {
    expect(
      problems((l) => {
        for (const v of l.sections[1].vocab) {
          delete v.pronunciation;
          delete v.example_pronunciation;
        }
        delete l.sections[1].exercises[2].dialogue;
        l.sections[1].exercises[2].context_markdown = "**Ola:** Cześć!";
      })
    ).toBe("");
  });

  it("wants pronunciation in Ukrainian letters, and only for Polish", () => {
    expect(problems((l) => (l.sections[1].vocab[0].pronunciation = "sklep"))).toContain("sections[1].vocab[0].pronunciation: Write the pronunciation in Ukrainian letters");
    expect(problems((l) => (l.sections[1].exercises[2].dialogue[0].pronunciation = "t͡ʂɛɕt͡ɕ"))).toContain("dialogue[0].pronunciation");
    expect(problems((l) => (l.sections[0].vocab[0].pronunciation = "кат"))).toContain("only for Polish sections");
  });

  it("points at the first use of an id repeated in another section", () => {
    const text = problems((l) => (l.sections[1].exercises[0].items[0].id = "en-idioms-1"));
    expect(text).toContain('- sections[1].exercises[0].items[0].id: Duplicate item id "en-idioms-1", first used at sections[0].exercises[2].items[0].id');
  });

  it("reports every problem at once", () => {
    const text = problems((l) => {
      l.date = "today";
      l.sections[0].language = "de";
    });
    expect(text.split("\n")).toHaveLength(2);
  });
});

describe("streak", () => {
  it("counts consecutive days and survives until the end of the next day", () => {
    const days = ["2026-12-20", "2026-12-21", "2026-12-21", "2026-12-22", "2026-12-25", "2026-12-26"];
    expect(computeStreak(days, "2026-12-27")).toEqual({ current_days: 2, longest_days: 3, last_practised: "2026-12-26" });
    expect(computeStreak(days, "2026-12-28").current_days).toBe(0);
    expect(computeStreak([], "2026-12-28")).toEqual({ current_days: 0, longest_days: 0, last_practised: null });
  });
});
