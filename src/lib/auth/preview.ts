/**
 * OAuth client configuration (server-only — NEVER import from the client).
 *
 * All values are read from the environment at runtime. No OAuth client id,
 * client secret, issuer, or allowed host is hardcoded here. When running in the
 * Grok App Builder live preview, the platform injects `GROK_AUTH_CLIENT_ID`,
 * `GROK_AUTH_CLIENT_SECRET`, `GROK_AUTH_ISSUER`, and `GROK_AUTH_ALLOWED_HOSTS`
 * (see `server.ts`). When auth is not configured, these resolve to `undefined`
 * and authentication is disabled — which is the shipped default.
 */

/** Read an env var, treating empty/whitespace as unset. */
const env = (key: string): string | undefined => {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
};

/** OAuth client id, from `GROK_AUTH_CLIENT_ID` env var. */
export const PREVIEW_CLIENT_ID = env("GROK_AUTH_CLIENT_ID");

/** OAuth client secret, from `GROK_AUTH_CLIENT_SECRET` env var. */
export const PREVIEW_CLIENT_SECRET = env("GROK_AUTH_CLIENT_SECRET");

/** OAuth issuer base URL, from `GROK_AUTH_ISSUER` env var. */
export const GROK_ISSUER_DEFAULT = env("GROK_AUTH_ISSUER");

/** Allowed OAuth callback host patterns, from `GROK_AUTH_ALLOWED_HOSTS` env var (comma-separated). */
export const PREVIEW_ALLOWED_HOSTS = (() => {
  const raw = env("GROK_AUTH_ALLOWED_HOSTS");
  return raw ? raw.split(",").map((h) => h.trim()).filter(Boolean) : [];
})();
