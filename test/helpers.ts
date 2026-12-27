import { exports } from "cloudflare:workers";
import sample from "../seed/sample-lesson.json";
import type { Lesson } from "../src/shared/lesson";

export const ORIGIN = "https://lessons.example.com";
export const PASSWORD = "test-password";
export const sampleLesson = () => structuredClone(sample) as unknown as Lesson;

export const call = (path: string, init: RequestInit = {}) =>
  exports.default.fetch(new Request(new URL(path, ORIGIN), { redirect: "manual", ...init }));

export const cookiesFrom = (response: Response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

export function login(password = PASSWORD, next = "/", ip = "1.1.1.1") {
  return call("/login", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": ip },
    body: new URLSearchParams({ password, next }),
  });
}

/** An API client signed in as the owner. */
export async function browser() {
  const cookie = cookiesFrom(await login());
  return async (method: string, path: string, body?: unknown) => {
    const response = await call(path, {
      method,
      headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
}

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The whole sign-in Claude does: register, send the owner to log in and allow, swap the code for tokens. */
export async function connectClaude() {
  const registration = await call("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }),
  });
  const { client_id } = (await registration.json()) as { client_id: string };
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const authorizePath = `/authorize?${new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: CALLBACK,
    scope: "lessons offline_access",
    state: "abc",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${ORIGIN}/mcp`,
  })}`;

  const toLogin = await call(authorizePath);
  const next = new URL(toLogin.headers.get("Location")!, ORIGIN).searchParams.get("next")!;
  const signedIn = await login(PASSWORD, next);
  const session = cookiesFrom(signedIn);
  const consent = await call(signedIn.headers.get("Location")!, { headers: { Cookie: session } });
  const consentHtml = await consent.text();
  const handle = consentHtml.match(/name="handle" value="([^"]+)"/)![1]!;
  const allowed = await call(authorizePath, {
    method: "POST",
    headers: { Cookie: `${session}; ${cookiesFrom(consent)}`, Origin: ORIGIN },
    body: new URLSearchParams({ handle, decision: "approve" }),
  });
  const callback = new URL(allowed.headers.get("Location")!);
  const tokenResponse = await call("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code: callback.searchParams.get("code")!, client_id, redirect_uri: CALLBACK, code_verifier: verifier }),
  });
  const tokens = (await tokenResponse.json()) as { access_token: string; refresh_token: string };
  return { toLogin, consentHtml, callback, tokens, client_id };
}
