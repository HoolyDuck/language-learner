# Language learner

A small practice app for one person. Claude writes a lesson through a remote MCP connector and posts the link. You answer item by item on your phone and submit. Claude reads the answers, grades them, and the corrections appear in the app.

It runs on one Cloudflare Worker: the React app, a JSON API, the MCP server and its OAuth sign-in. Lessons live in D1, OAuth tokens in KV.

## Deploy

You need Node 22 or newer and a Cloudflare account (the free plan should be enough).

```sh
git clone https://github.com/HoolyDuck/language-learner
cd language-learner
npm install
npm run setup
```

`npm run setup` opens the Cloudflare login if needed, creates the D1 database and KV namespace, applies the migrations, asks you to choose the **owner password**, deploys, and adds a sample lesson. It is safe to run again. It writes the two resource ids into `wrangler.jsonc`; they aren't secret, so commit them.

At the end it prints your address, `https://language-learner.<your-subdomain>.workers.dev`.

| | |
| --- | --- |
| App | `https://language-learner.<your-subdomain>.workers.dev` |
| MCP connector URL | `https://language-learner.<your-subdomain>.workers.dev/mcp` |

After that, `npm run deploy` builds, applies new migrations and deploys.

<details>
<summary>The same steps by hand</summary>

```sh
npx wrangler login
npx wrangler d1 create language-learner            # put database_id in wrangler.jsonc
npx wrangler kv namespace create language-learner-oauth   # put id in wrangler.jsonc
npm run build
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put OWNER_PASSWORD
npx wrangler deploy
npm run seed -- --remote                           # optional sample lesson
```

</details>

## Connect Claude

1. On claude.ai, open [Customize > Connectors](https://claude.ai/customize/connectors) and choose **Add custom connector**.
2. Paste the connector URL, ending in `/mcp`. Leave the OAuth client fields empty.
3. Press **Connect**, sign in with the owner password, and press **Allow**.

The connector then works in the mobile app too. The sign-in renews itself as long as it is used at least once every 180 days.

## Sign-in

There is one user. The owner password is the `OWNER_PASSWORD` Worker secret, and it guards both the app and the connector's consent page. A browser stays signed in for a year. Ten wrong passwords from one address lock that address out for 15 minutes.

To change it, run `npx wrangler secret put OWNER_PASSWORD`. That signs every browser out, but connectors that are already allowed keep working. Use a long passphrase, because the address is public.

## MCP tools

| Tool | What it does |
| --- | --- |
| `create_lesson(lesson)` | Validates and saves a lesson, returns `{ lesson_id, url }` |
| `list_lessons(status?)` | Lessons with topics, status and score. `submitted` means waiting for grading |
| `get_lesson(lesson_id)` | Full content, and feedback once graded |
| `get_answers(lesson_id)` | Prompts, expected answers and the learner's answers |
| `submit_feedback(lesson_id, language_comments, items)` | Grades the lesson, with one comment per language, and updates topic statistics |
| `get_progress()` | Skill levels, topic statistics, weak topics, streak |

The lesson format is defined, with descriptions, in [`src/shared/lesson.ts`](src/shared/lesson.ts). [`seed/sample-lesson.json`](seed/sample-lesson.json) is a full example.

Details worth knowing:

- Item ids must be unique across the whole lesson, because answers and feedback refer to them.
- `expected` never reaches the browser until the lesson is graded.
- Scores run from 0 to 1. A missing score defaults to 1, 0.5 or 0 for `yes`, `partial` or `no`.
- English and Polish are graded separately: each has its own score (`scores.en`, `scores.pl`) and comment. The single `overall_comment` of older calls still works.
- Skipped items count as wrong. Grading a lesson again replaces the earlier feedback and is not counted twice.
- Polish vocab, examples and dialogue lines can carry `pronunciation` in Ukrainian letters (pociąg → почьонґ). The rules are `PRONUNCIATION_GUIDE` in `src/shared/lesson.ts`; the key shown in the app is `src/client/PronunciationKey.tsx`. Keep the two in step.
- Skill levels run in 12 steps from A1.1 to C2.2. They are worked out on read in [`src/worker/skills.ts`](src/worker/skills.ts) from the scores and each section's `level`: all right on B1 exercises shows B1.2, all wrong shows A2.1. Recent lessons weigh more.
- An item's skill follows from its exercise type; `submit_feedback` can override it with `skill`. Polish spelling is also measured by comparing answers with the corrections.
- A topic is weak when its average or latest score is under 75%.

## Develop

```sh
cp .dev.vars.example .dev.vars   # local owner password
npm install
npm run dev                      # http://localhost:8787
npm run seed                     # sample lesson at /l/sample-lesson
npm test
npm run typecheck
```

`npm run dev:ui` in a second terminal adds hot reload for the frontend on http://localhost:5173. Sign in on port 8787 first.

Use Chrome or Firefox locally: the session cookie is `Secure`, and Safari doesn't accept those on plain `http://localhost`.

The streak counts days in the `TIME_ZONE` set in `wrangler.jsonc` (default `Europe/Warsaw`).

To remove the sample lesson from the deployed app:

```sh
npx wrangler d1 execute DB --remote --command "DELETE FROM lessons WHERE id = 'sample-lesson'"
```

The MCP server uses `createMcpHandler` from Cloudflare's agents SDK. It replaces `McpAgent`, which is deprecated, and needs no Durable Object.
