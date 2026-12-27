const COOKIE = "__Host-session";
const MAX_AGE = 60 * 60 * 24 * 365;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const encoder = new TextEncoder();

async function hmac(env: Env, message: string): Promise<ArrayBuffer> {
  if (!env.OWNER_PASSWORD) throw new Error("OWNER_PASSWORD is not set");
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.OWNER_PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, encoder.encode(message));
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sameSecret(env: Env, a: string, b: string): Promise<boolean> {
  // Comparing MACs keeps the comparison constant-time for inputs of any length.
  return crypto.subtle.timingSafeEqual(await hmac(env, `cmp:${a}`), await hmac(env, `cmp:${b}`));
}

/** The session is signed with the password, so changing the password signs every browser out. */
export async function sessionCookie(env: Env): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + MAX_AGE;
  const value = `${expires}.${hex(await hmac(env, `session:${expires}`))}`;
  return `${COOKIE}=${value}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export const clearedCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function isSignedIn(request: Request, env: Env): Promise<boolean> {
  const cookies = (request.headers.get("Cookie") ?? "").split(/;\s*/);
  const value = cookies.find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [expires, signature] = value?.split(".") ?? [];
  if (!expires || !signature || !(Number(expires) > Date.now() / 1000)) return false;
  return sameSecret(env, signature, hex(await hmac(env, `session:${expires}`)));
}

export type LoginResult = "ok" | "wrong" | "locked";

export async function checkPassword(request: Request, env: Env, password: string): Promise<LoginResult> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const since = Date.now() - WINDOW_MS;
  const failures = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ? AND at > ?").bind(ip, since).first<number>("n");
  if ((failures ?? 0) >= MAX_FAILURES) return "locked";
  if (await sameSecret(env, password, env.OWNER_PASSWORD)) {
    await env.DB.prepare("DELETE FROM login_failures WHERE ip = ? OR at <= ?").bind(ip, since).run();
    return "ok";
  }
  await env.DB.prepare("INSERT INTO login_failures (ip, at) VALUES (?, ?)").bind(ip, Date.now()).run();
  return "wrong";
}

/** Only same-site paths, so /login can't be used to bounce someone to another site. */
export function safeNext(next: string | null, origin: string): string {
  if (!next) return "/";
  try {
    const url = new URL(next, origin);
    return url.origin === origin ? url.pathname + url.search : "/";
  } catch {
    return "/";
  }
}
