// First deploy, in one go: creates the D1 database and KV namespace, applies migrations, deploys,
// sets the owner password and adds the sample lesson. Safe to run again: it reuses what exists.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const NAME = "language-learner";
const CONFIG = "wrangler.jsonc";
process.env.WRANGLER_HIDE_BANNER = "true";
process.env.NO_COLOR = "1";

function run(command, { capture = false } = {}) {
  const result = spawnSync(command, { shell: true, encoding: "utf8", stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"] });
  if (result.status !== 0) {
    if (capture) console.error(result.stdout);
    console.error(`\nStopped: "${command}" failed. Fix the problem above and run npm run setup again.`);
    process.exit(1);
  }
  return result.stdout ?? "";
}
// Wrangler may print notices around the JSON, so start at the line that opens the list.
const json = (command) => {
  const out = run(command, { capture: true });
  return JSON.parse(out.slice(out.search(/^\[\s*(\{|\]|$)/m), out.lastIndexOf("]") + 1));
};
const step = (text) => console.log(`\n> ${text}`);

step("Checking the Cloudflare login");
if (spawnSync("npx wrangler whoami --json", { shell: true, stdio: "ignore" }).status !== 0) run("npx wrangler login");

step("Database and OAuth storage");
const findDatabase = () => json("npx wrangler d1 list --json").find((d) => d.name === NAME)?.uuid;
let databaseId = findDatabase();
if (!databaseId) {
  run(`npx wrangler d1 create ${NAME}`, { capture: true });
  databaseId = findDatabase();
}
const kvTitle = `${NAME}-oauth`;
const findKv = () => json("npx wrangler kv namespace list").find((n) => n.title === kvTitle)?.id;
let kvId = findKv();
if (!kvId) {
  run(`npx wrangler kv namespace create ${kvTitle}`, { capture: true });
  kvId = findKv();
}
if (!databaseId || !kvId) {
  console.error("Could not find the database or KV namespace after creating them.");
  process.exit(1);
}
const config = readFileSync(CONFIG, "utf8")
  .replace(/("database_id":\s*")[^"]*/, `$1${databaseId}`)
  .replace(/("binding":\s*"OAUTH_KV",\s*"id":\s*")[^"]*/, `$1${kvId}`);
writeFileSync(CONFIG, config);

step("Building and applying migrations");
run("npm run build");
run("npx wrangler d1 migrations apply DB --remote");

const hasPassword = spawnSync("npx wrangler secret list", { shell: true, encoding: "utf8" }).stdout?.includes("OWNER_PASSWORD");
if (!hasPassword) {
  step("Choose the owner password (you will type it to sign in to the app and to connect Claude)");
  run("npx wrangler secret put OWNER_PASSWORD");
}

step("Deploying");
run("npx wrangler deploy");
run("node scripts/seed.mjs --remote");

console.log(`
Done. The app is at the https://${NAME}.<your-subdomain>.workers.dev address printed above.
The connector URL for Claude is the same address with /mcp at the end.
Commit the ids that were written to ${CONFIG}, so later deploys use the same database.`);
