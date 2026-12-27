// Adds the sample lesson. `npm run seed` for the local database, `npm run seed -- --remote` for the deployed one.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const target = process.argv.includes("--remote") ? "--remote" : "--local";
const lesson = JSON.parse(readFileSync("seed/sample-lesson.json", "utf8"));
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
const languages = [...new Set(lesson.sections.map((s) => s.language))].join(",");
const values = ["sample-lesson", "sample-lesson", new Date().toISOString(), lesson.title, lesson.date, languages, JSON.stringify(lesson)];

const file = "seed/.sample.sql";
writeFileSync(file, `INSERT OR IGNORE INTO lessons (id, slug, created_at, title, date, languages, content_json) VALUES (${values.map(quote).join(", ")});\n`);
const { status } = spawnSync(`npx wrangler d1 execute DB ${target} --yes --file ${file}`, { stdio: "inherit", shell: true });
process.exit(status ?? 1);
