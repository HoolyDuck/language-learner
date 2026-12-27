import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>
:root { color-scheme: light dark; --bg: #eef1f4; --card: #fff; --ink: #18202e; --soft: #56617a; --line: #ccd3de; --accent: #2447b8; --on: #fff; --bad: #b3261e }
@media (prefers-color-scheme: dark) { :root { --bg: #10141c; --card: #181e29; --ink: #e8ebf2; --soft: #9ba6bb; --line: #303a4c; --accent: #9db4ff; --on: #10141c; --bad: #ff9a90 } }
* { box-sizing: border-box }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: var(--bg); color: var(--ink); font: 17px/1.5 system-ui, sans-serif }
main { width: 100%; max-width: 400px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 26px 22px }
h1 { font-size: 24px; font-weight: 600; line-height: 1.25; margin: 0 0 10px; text-wrap: balance }
p { margin: 0 0 14px; color: var(--soft) } strong { color: var(--ink) } .bad { color: var(--bad) }
label { display: block; font-weight: 600; margin-bottom: 6px }
input { width: 100%; font: inherit; padding: 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); color: inherit }
button { width: 100%; min-height: 48px; margin-top: 12px; font: inherit; font-weight: 600; border: 1px solid var(--accent); border-radius: 9px; background: var(--accent); color: var(--on); cursor: pointer }
button.quiet { background: transparent; color: var(--accent) }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px }
</style>
</head>
<body><main>${body}</main></body>
</html>`;

export function html(body: string, status = 200, headers = new Headers()): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "same-origin");
  return new Response(body, { status, headers });
}

export const loginPage = (next: string, error?: string) =>
  page(
    "Sign in",
    `<h1>Language practice</h1>
<p>Sign in once on each device.</p>
<form method="post" action="/login">
<input type="hidden" name="next" value="${escape(next)}">
<input type="text" name="username" value="owner" autocomplete="username" hidden>
<label for="password">Owner password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
${error ? `<p class="bad" role="alert" style="margin-top:12px">${escape(error)}</p>` : ""}
<button>Sign in</button>
</form>`
  );

export const consentPage = (details: ConsentDescription, handle: string) =>
  page(
    "Connect to language practice",
    `<h1>Let ${escape(details.clientName)} use your lessons?</h1>
<p>${details.clientDomain ? `Published by <strong>${escape(details.clientDomain)}</strong>.` : "This app registered itself, so its name is not verified."}
Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
<p>It will be able to create lessons, read your answers and progress, and write feedback.</p>
${details.redirectIsLoopback ? '<p class="bad">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>' : ""}
<form method="post">
<input type="hidden" name="handle" value="${escape(handle)}">
<button name="decision" value="approve">Allow</button>
<button class="quiet" name="decision" value="deny">Don't allow</button>
</form>`
  );

export const errorPage = (message: string) => page("Can't connect", `<h1>Can't connect</h1><p>${escape(message)}</p><p>Go back to the app you came from and start connecting again.</p>`);
