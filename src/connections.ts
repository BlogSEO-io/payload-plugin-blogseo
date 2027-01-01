import type { PayloadRequest } from "payload";

import type { Connection, PendingAuthorization } from "./types.js";
import { createSecret, createShortId, isSameSecret, sha256 } from "./security.js";

const CONNECTION_PREFIX = "blogseo:connection:";
const PENDING_KEY = "blogseo:pending-authorization";
const KEY_PREFIX = "blogseo_pl";
export const KEY_HEADER = "x-blogseo-key";

type Payload = PayloadRequest["payload"];

/**
 * Connections live in Payload's own key-value store, which every project already has since Payload 3.62, so the plugin
 * adds no collection and needs no database migration. Only the hash of a key is stored.
 */
export async function saveConnection({
  payload,
  user,
  website,
}: { payload: Payload } & Pick<Connection, "user" | "website">): Promise<string> {
  const id = createShortId();
  const secret = createSecret();
  const connection: Connection = {
    id,
    keyHash: sha256(secret),
    user,
    website,
    connectedAt: new Date().toISOString(),
  };
  await payload.kv.set(`${CONNECTION_PREFIX}${id}`, connection);
  return `${KEY_PREFIX}_${id}_${secret}`;
}

export async function findConnectionByKey({
  payload,
  key,
}: {
  payload: Payload;
  key: string | null;
}): Promise<Connection | null> {
  const match = key?.match(/^blogseo_pl_([0-9a-f]{16})_([\w-]{43})$/);
  if (!match?.[1] || !match[2]) return null;
  const connection = await payload.kv.get<Connection>(`${CONNECTION_PREFIX}${match[1]}`);
  return connection && isSameSecret(connection.keyHash, sha256(match[2])) ? connection : null;
}

export async function listConnections(payload: Payload): Promise<Connection[]> {
  const keys = (await payload.kv.keys()).filter((key) => key.startsWith(CONNECTION_PREFIX));
  const connections = await Promise.all(keys.map((key) => payload.kv.get<Connection>(key)));
  return connections
    .filter((connection) => connection !== null)
    .sort((left, right) => left.connectedAt.localeCompare(right.connectedAt));
}

export async function removeConnection({
  payload,
  id,
}: {
  payload: Payload;
  id: string;
}): Promise<void> {
  await payload.kv.delete(`${CONNECTION_PREFIX}${id}`);
}

const AUTHORIZATION_LIFETIME_MS = 5 * 60 * 1000;

export async function createAuthorizationCode({
  payload,
  ...authorization
}: { payload: Payload } & Omit<PendingAuthorization, "codeHash" | "expiresAt">): Promise<string> {
  const code = createSecret();
  const pending: PendingAuthorization = {
    ...authorization,
    codeHash: sha256(code),
    expiresAt: Date.now() + AUTHORIZATION_LIFETIME_MS,
  };
  await payload.kv.set(PENDING_KEY, pending);
  return code;
}

/** A code works once: presenting it removes it, also when it has expired. */
export async function consumeAuthorizationCode({
  payload,
  code,
}: {
  payload: Payload;
  code: string;
}): Promise<PendingAuthorization | null> {
  const pending = await payload.kv.get<PendingAuthorization>(PENDING_KEY);
  if (!pending || !isSameSecret(pending.codeHash, sha256(code))) return null;
  await payload.kv.delete(PENDING_KEY);
  return pending.expiresAt > Date.now() ? pending : null;
}
