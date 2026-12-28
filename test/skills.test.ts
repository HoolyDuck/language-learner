import { describe, expect, it } from "vitest";
import { computeSkills, deriveSkill, bandOf, spellingScore, stepName, toLevel, type GradedLesson } from "../src/worker/skills";
import { sampleLesson } from "./helpers";

describe("deriving a skill", () => {
  it("follows the exercise type, and tells word exercises from grammar", () => {
    const skills = sampleLesson().sections.flatMap((s) => s.exercises.map((e) => [e.id, deriveSkill(s, e)]));
    expect(Object.fromEntries(skills)).toEqual({
      "en-inv-choice": "grammar",
      "en-inv-rewrite": "grammar",
      "en-idioms": "vocabulary",
      "en-writing": "writing",
      "pl-gen-fill": "grammar",
      "pl-gen-translate": "translation",
      "pl-dialogue": "reading",
    });
  });
});

describe("Polish spelling", () => {
  it.each([
    ["Idę do sklepu.", ["Idę do sklepu."], 1],
    ["Ide do sklepu.", ["Idę do sklepu."], 0],
    ["ide na łódkę", ["Idę na łódkę"], 0.5],
    ["Mój brat nie ma auta", ["Mój brat nie ma samochodu.", "Mój brat nie ma auta."], 1],
    ["Mam kawę", ["Mam kawa"], null], // a wrong case ending, not a spelling mistake
    ["dóm", ["dom"], 0],
    ["cukiera", ["cukru"], null],
    ["mleka", ["mleka"], null],
    ["", ["Idę"], null],
  ])("scores %j against %j as %j", (answer, references, score) => {
    expect(spellingScore(answer, references)).toBe(score);
  });
});

describe("levels", () => {
  it("names twelve steps from A1.1 to C2.2", () => {
    expect([1, 2, 3, 4, 11, 12].map(stepName)).toEqual(["A1.1", "A1.2", "A2.1", "A2.2", "C2.1", "C2.2"]);
    expect(stepName(0)).toBeNull();
  });

  it("reads a section's level", () => {
    expect([bandOf("A1", "pl"), bandOf("b1+", "pl"), bandOf("C2", "en"), bandOf("advanced", "en"), bandOf("?", "pl")]).toEqual([1, 3, 6, 5, 2]);
  });

  it("stops at .1 until there are five items", () => {
    expect([toLevel(4, 4, 2), toLevel(4, 5, 2), toLevel(-1, 9, 1), toLevel(12, 9, 6)]).toEqual([3, 4, 1, 12]);
  });

  const graded = (day: number, score: number, level = "A2"): GradedLesson => {
    const lesson = sampleLesson();
    lesson.sections = [{ ...lesson.sections[1]!, level }];
    const items = lesson.sections[0]!.exercises[0]!.items;
    return {
      lesson,
      submitted_at: `2026-12-${day}T10:00:00Z`,
      answers: new Map(),
      feedback: new Map(items.map((i) => [i.id, { score, skill: null, correction: "" }])),
    };
  };
  const grammar = (lessons: GradedLesson[]) => computeSkills(lessons, (t) => t).find((s) => s.skill === "grammar")!;

  it("places a score around the level of the exercises", () => {
    const level = (score: number, cefr: string) => grammar([graded(10, score, cefr), graded(11, score, cefr)]).cefr;
    expect([level(1, "A2"), level(0.7, "A2"), level(0.3, "A2"), level(0, "A2")]).toEqual(["A2.2", "A2.1", "A1.2", "A1.1"]);
    expect([level(1, "C1"), level(0, "C1"), level(1, "C2"), level(0, "A1")]).toEqual(["C1.2", "B2.1", "C2.2", "A1.1"]);
  });

  it("gives recent lessons more weight, whatever order they come in", () => {
    const improving = [graded(10, 0), graded(11, 1)];
    expect(grammar(improving)).toMatchObject({ cefr: "A2.1", items: 8, last_seen: "2026-12-11T10:00:00Z" });
    expect(grammar(improving.reverse()).cefr).toBe("A2.1");
    expect(grammar([graded(10, 1), graded(11, 0)]).cefr).toBe("A1.2");
  });

  it("lists unpractised skills at 0 and keeps spelling out of English", () => {
    const pl = computeSkills([graded(10, 1)], (t) => t);
    expect(pl.map((s) => [s.skill, s.level])).toEqual([["vocabulary", 0], ["grammar", 3], ["reading", 0], ["translation", 0], ["writing", 0], ["spelling", 0]]);
    const english = graded(10, 1);
    english.lesson.sections[0]!.language = "en";
    expect(computeSkills([english], (t) => t).map((s) => s.skill)).not.toContain("spelling");
    expect(computeSkills([], (t) => t)).toEqual([]);
  });
});
