import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function createSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function createShortId(): string {
  return randomBytes(8).toString("hex");
}

export function isSameSecret(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/** RFC 7636, S256: the challenge is the base64url SHA-256 of the verifier. */
export function matchesCodeChallenge({
  codeVerifier,
  codeChallenge,
}: {
  codeVerifier: string;
  codeChallenge: string;
}): boolean {
  const expected = createHash("sha256").update(codeVerifier).digest("base64url");
  return isSameSecret(expected, codeChallenge);
}

const FORM_LIFETIME_MS = 15 * 60 * 1000;

function signForm({ secret, parts }: { secret: string; parts: string[] }): string {
  return createHmac("sha256", secret)
    .update(JSON.stringify(["blogseo-form", ...parts]))
    .digest("hex");
}

/**
 * Proves that a form was rendered by this site for this person. Session cookies are SameSite=Lax by default, but a
 * project can relax that, and approving a connection must never be possible from another site.
 */
export function createFormToken({ secret, parts }: { secret: string; parts: string[] }): string {
  const expiresAt = String(Date.now() + FORM_LIFETIME_MS);
  return `${expiresAt}.${signForm({ secret, parts: [...parts, expiresAt] })}`;
}

export function isValidFormToken({
  secret,
  parts,
  token,
}: {
  secret: string;
  parts: string[];
  token: string;
}): boolean {
  const [expiresAt, signature] = token.split(".");
  if (!expiresAt || !signature || !(Number(expiresAt) > Date.now())) return false;
  return isSameSecret(signature, signForm({ secret, parts: [...parts, expiresAt] }));
}
