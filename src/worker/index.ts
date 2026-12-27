import { AuthorizationError, CimdFetchError, OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { handleApi } from "./api";
import { checkPassword, clearedCookie, isSignedIn, safeNext, sessionCookie } from "./auth";
import { handleMcp } from "./mcp";
import { consentPage, errorPage, html, loginPage } from "./pages";

type AppEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };
const DAY_S = 60 * 60 * 24;

const redirect = (location: string, headers = new Headers()) => {
  headers.set("Location", location);
  return new Response(null, { status: 302, headers });
};

async function login(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "POST") return html(loginPage(safeNext(url.searchParams.get("next"), url.origin)));
  if (request.headers.get("Origin") !== url.origin) return html(errorPage("That sign-in came from another site."), 403);
  const form = await request.formData();
  const next = safeNext(String(form.get("next") ?? ""), url.origin);
  const result = await checkPassword(request, env, String(form.get("password") ?? ""));
  if (result === "ok") return redirect(next, new Headers({ "Set-Cookie": await sessionCookie(env) }));
  return result === "locked"
    ? html(loginPage(next, "Too many tries. Wait 15 minutes, then try again."), 429)
    : html(loginPage(next, "That password isn't right."), 401);
}

async function authorize(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!(await isSignedIn(request, env))) return redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method !== "POST") {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return html(consentPage(details, consent.handle), 200, consent.headers);
    }
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const approved = await oauth.approveConsent(request, handle);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: "owner",
      metadata: {},
      scope: approved.request.scope,
      props: { userId: "owner" },
    });
    return redirect(redirectTo, approved.headers);
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return redirect(error.redirectTo);
    if (error instanceof AuthorizationError) return html(errorPage(error.description), 400);
    if (error instanceof CimdFetchError) return html(errorPage("The app that wants to connect could not be verified."), 400);
    throw error;
  }
}

const app = {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") return authorize(request, env);
    if (pathname === "/login") return login(request, env);
    if (pathname === "/logout") {
      return request.method === "POST" ? redirect("/login", new Headers({ "Set-Cookie": clearedCookie })) : redirect("/");
    }
    if (pathname.startsWith("/api/")) {
      return (await isSignedIn(request, env)) ? handleApi(request, env) : Response.json({ error: "Sign in first" }, { status: 401 });
    }
    if (pathname.startsWith("/.well-known/") || pathname.startsWith("/oauth/") || pathname.startsWith("/mcp")) {
      return new Response("Not found", { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },
};

const providers = new Map<string, OAuthProvider<AppEnv>>();

/** Tokens are bound to the MCP URL, which depends on where the Worker is deployed, so it comes from the request. */
function providerFor(origin: string) {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<AppEnv>({
      apiRoute: "/mcp",
      apiHandler: { fetch: (request: Request, env: AppEnv, ctx: ExecutionContext) => handleMcp(request, env, ctx) },
      defaultHandler: app,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: ["lessons", "offline_access"],
      requiredScopes: ["lessons"],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      // Slides forward on every refresh, so a daily routine never has to sign in again.
      refreshTokenIdleTTL: 180 * DAY_S,
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch: (request, env, ctx) => providerFor(new URL(request.url).origin).fetch(request, env as AppEnv, ctx),
} satisfies ExportedHandler<Env>;
