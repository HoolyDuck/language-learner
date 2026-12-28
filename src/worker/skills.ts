import { allItems, expectedList, SKILLS, type Exercise, type Language, type Lesson, type Section, type Skill, type SkillLevel } from "../shared/lesson";

const BY_TYPE: Partial<Record<Exercise["type"], Skill>> = {
  writing: "writing",
  translate: "translation",
  dialogue_questions: "reading",
};
const ABOUT_WORDS = /idiom|vocab|phrasal|collocation|ідіом|лексик|словник|słownictw/i;

/** What an exercise trains when the grader hasn't tagged the item. */
export function deriveSkill(section: Pick<Section, "topic">, exercise: Pick<Exercise, "id" | "type" | "instructions">): Skill {
  const skill = BY_TYPE[exercise.type];
  if (skill) return skill;
  return ABOUT_WORDS.test(`${section.topic} ${exercise.id} ${exercise.instructions}`) ? "vocabulary" : "grammar";
}

const words = (text: string) => text.normalize("NFC").toLowerCase().match(/[a-ząćęłńóśźż]+/g) ?? [];
const plain = (word: string) => word.replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "");

/**
 * Share of words written with the right Polish letters, from 0 to 1. Only words the learner got otherwise
 * right and that need ą, ć, ę, ł, ń, ó, ś, ź or ż (or were given one by mistake) say anything about it.
 */
export function spellingScore(answer: string, references: string[]): number | null {
  let best: { right: number; total: number } | null = null;
  for (const reference of references) {
    const known = words(reference);
    const result = { right: 0, total: 0 };
    for (const word of words(answer)) {
      const matches = known.filter((k) => plain(k) === plain(word));
      if (!matches.length || (plain(word) === word && matches.includes(word))) continue;
      result.total++;
      if (matches.includes(word)) result.right++;
    }
    if (result.total && (!best || result.right / result.total > best.right / best.total)) best = result;
  }
  return best && best.right / best.total;
}

/** Older lessons count less, so a level follows what the learner can do now. */
const FADE = 0.7;
/** With fewer items than this, a level stops at the first step (.1) of the hardest level practised. */
const ENOUGH_ITEMS = 5;

const BANDS = ["A1", "A2", "B1", "B2", "C1", "C2"];
const USUAL_BAND: Record<Language, string> = { en: "C1", pl: "A2" };

/** 1 for A1 to 6 for C2. Section levels are free text, so "B1+" counts as B1 and an unknown one as the learner's usual level. */
export function bandOf(level: string, language: Language): number {
  const band = level.toUpperCase().match(/[ABC][12]/)?.[0] ?? USUAL_BAND[language];
  return BANDS.indexOf(band) + 1;
}

/** Step 1 is A1.1, step 12 is C2.2. */
export const stepName = (step: number) => (step ? `${BANDS[Math.ceil(step / 2) - 1]}.${step % 2 ? 1 : 2}` : null);

/**
 * Where one score puts the learner, given how hard the exercise was. Everything right on a B1 exercise shows
 * B1.2; everything wrong shows A2.1, one level down. Harder lessons are needed to climb further.
 */
const placement = (score: number, band: number) => 2 * band - 3 + 3 * score;

export function toLevel(average: number, items: number, hardestBand: number): number {
  const top = items < ENOUGH_ITEMS ? 2 * hardestBand - 1 : 12;
  return Math.min(Math.max(Math.round(average), 1), top);
}

export interface GradedLesson {
  lesson: Lesson;
  submitted_at: string;
  answers: Map<string, string>;
  feedback: Map<string, { score: number; skill: Skill | null; correction: string }>;
}

export function computeSkills(graded: GradedLesson[], normalizeTopic: (topic: string) => string): SkillLevel[] {
  type Group = { language: Language; skill: Skill; topic: string | null; lessons: number[][]; hardest: number; last_seen: string };
  const groups = new Map<string, Group>();
  const add = (language: Language, skill: Skill, topic: string | null, index: number, seen: string, band: number, score: number) => {
    const key = [language, skill, topic].join("|");
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { language, skill, topic, lessons: [], hardest: band, last_seen: seen }));
    group.hardest = Math.max(group.hardest, band);
    (group.lessons[index] ??= []).push(placement(score, band));
  };

  const newestFirst = [...graded].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  newestFirst.forEach(({ lesson, submitted_at, answers, feedback }, index) => {
    for (const { section, exercise, item } of allItems(lesson)) {
      const mark = feedback.get(item.id);
      if (!mark) continue;
      const band = bandOf(section.level, section.language);
      const skill = mark.skill ?? deriveSkill(section, exercise);
      add(section.language, skill, skill === "grammar" ? normalizeTopic(section.topic) : null, index, submitted_at, band, mark.score);
      if (section.language === "pl" && skill !== "spelling" && exercise.type !== "multiple_choice") {
        const spelling = spellingScore(answers.get(item.id) ?? "", [mark.correction, ...expectedList(item.expected)]);
        if (spelling !== null) add("pl", "spelling", null, index, submitted_at, band, spelling);
      }
    }
  });

  const levels: SkillLevel[] = [...groups.values()].map(({ lessons, hardest, ...group }) => {
    let sum = 0;
    let weight = 0;
    let items = 0;
    // filter() drops lessons that had nothing for this skill, so only real practice makes older results fade.
    lessons.filter(Boolean).forEach((placements, age) => {
      for (const place of placements) sum += place * FADE ** age;
      weight += placements.length * FADE ** age;
      items += placements.length;
    });
    const level = toLevel(sum / weight, items, hardest);
    return { ...group, level, cefr: stepName(level), items };
  });
  // Skills not practised yet are listed at level 0, for every language that has been started.
  for (const language of new Set(levels.map((l) => l.language))) {
    for (const skill of SKILLS) {
      if (skill === "spelling" && language !== "pl") continue;
      if (!levels.some((l) => l.language === language && l.skill === skill)) levels.push({ language, skill, topic: null, level: 0, cefr: null, items: 0, last_seen: null });
    }
  }
  return levels.sort(
    (a, b) => a.language.localeCompare(b.language) || SKILLS.indexOf(a.skill) - SKILLS.indexOf(b.skill) || (a.topic ?? "").localeCompare(b.topic ?? "")
  );
}
