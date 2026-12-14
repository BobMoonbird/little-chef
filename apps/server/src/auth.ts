import { createRemoteJWKSet, jwtVerify } from "jose";
import type { MiddlewareHandler } from "hono";
import { config } from "./config";
import { log } from "./log";

/**
 * Cloudflare Access stops everyone but Boris before a request reaches the Mac
 * mini. This middleware checks again: every request must carry the token that
 * Access signs, for this application, for the one allowed email. A mistake in
 * the Cloudflare settings therefore cannot open the app by itself.
 *
 * https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
export function cloudflareAccess(): MiddlewareHandler {
  if (config.auth.mode === "off") {
    if (config.host !== "127.0.0.1" && config.host !== "localhost") {
      throw new Error("AUTH_MODE=off is only allowed when the server listens on localhost.");
    }
    log.warn("auth is OFF: local development only");
    return async (_c, next) => next();
  }

  const { teamDomain, audience, allowedEmail } = config.auth;
  if (!teamDomain || !audience || !allowedEmail) {
    throw new Error("Set CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD and ALLOWED_EMAIL (or AUTH_MODE=off for local development). See docs/SETUP.md.");
  }
  const issuer = teamDomain.replace(/\/$/, "");
  const jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));

  return async (c, next) => {
    const token = c.req.header("cf-access-jwt-assertion") ?? cookie(c.req.header("cookie"), "CF_Authorization");
    if (!token) return c.json({ error: "Not signed in" }, 401);
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer, audience });
      const email = String(payload.email ?? "").toLowerCase();
      if (email !== allowedEmail) {
        log.warn("access denied", { email });
        return c.json({ error: "This account is not allowed" }, 403);
      }
    } catch (err) {
      log.warn("invalid access token", { err: String(err) });
      return c.json({ error: "Sign-in expired. Reload the app to sign in again." }, 401);
    }
    await next();
  };
}

function cookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}
