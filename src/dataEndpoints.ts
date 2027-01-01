import type { Endpoint, JsonObject, PayloadRequest, SanitizedCollectionConfig } from "payload";
import { APIError } from "payload";

import type { Connection, PluginSettings } from "./types.js";
import {
  KEY_HEADER,
  consumeAuthorizationCode,
  findConnectionByKey,
  removeConnection,
  saveConnection,
} from "./connections.js";
import { describeSite, getIdType, hasDrafts, listOpenCollections } from "./schema.js";
import { matchesCodeChallenge } from "./security.js";
import { PLUGIN_NAME, PLUGIN_VERSION } from "./version.js";

const MAX_OPTIONS = 200;
const MAX_DOCUMENTS = 20;

/** Lets a project's own hooks recognize what BlogSEO writes: `req.context.blogseo`. */
const WRITE_CONTEXT = { blogseo: true };

type Handler = (args: {
  req: PayloadRequest;
  settings: PluginSettings;
  connection: Connection;
}) => Promise<Response>;

function respond(body: JsonObject, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readBody(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await req.json?.();
    if (isRecord(body)) return body;
  } catch {
    throw new APIError("The request body is not valid JSON.", 400);
  }
  throw new APIError("The request body must be a JSON object.", 400);
}

function readText(source: Record<string, unknown>, name: string): string {
  const value = source[name];
  return typeof value === "string" ? value : "";
}

/**
 * Every request acts as the person who approved the connection, with their access rules. The plugin has no endpoint
 * that deletes, and none that writes to a collection people log in with.
 */
function withConnection(settings: PluginSettings, handler: Handler): Endpoint["handler"] {
  return async (req) => {
    const connection = await findConnectionByKey({
      payload: req.payload,
      key: req.headers.get(KEY_HEADER),
    });
    if (!connection)
      return respond({ code: "not_connected", message: "This key is not connected." }, 401);
    const { collection, id } = connection.user;
    // `overrideAccess` is always explicit: its default changes from true to false in Payload 4.
    const user = req.payload.collections[collection]
      ? await req.payload.findByID({
          collection,
          id,
          depth: 0,
          disableErrors: true,
          overrideAccess: true,
          req,
        })
      : null;
    if (!user)
      return respond(
        { code: "account_removed", message: "The account that approved this connection is gone." },
        401,
      );
    req.user = { ...user, collection };
    return handler({ req, settings, connection });
  };
}

function getOpenCollection(
  req: PayloadRequest,
  settings: PluginSettings,
): SanitizedCollectionConfig {
  const slug = req.routeParams?.collection;
  const collection = listOpenCollections(req, settings).find(
    (candidate) => candidate.slug === slug,
  );
  if (!collection) throw new APIError(`BlogSEO cannot use the collection "${String(slug)}".`, 404);
  return collection;
}

function getDocumentId(req: PayloadRequest, collectionSlug: string): number | string {
  const id = String(req.routeParams?.id ?? "");
  return getIdType(req, collectionSlug) === "number" ? Number(id) : id;
}

function getLimit(req: PayloadRequest, max: number): number {
  const limit = Number(req.searchParams.get("limit"));
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, max) : max;
}

/** The locale of the request, without borrowing the text of another locale when a translation is missing. */
function getLocaleArgs(req: PayloadRequest) {
  const { localization } = req.payload.config;
  const locale = req.searchParams.get("locale");
  if (!localization || !locale) return {};
  if (!localization.localeCodes.includes(locale))
    throw new APIError(`This site has no locale "${locale}".`, 400);
  return { locale, fallbackLocale: false as const };
}

const exchangeCode = async (req: PayloadRequest): Promise<Response> => {
  const body = await readBody(req);
  const pending = await consumeAuthorizationCode({
    payload: req.payload,
    code: readText(body, "code"),
  });
  const isValid =
    pending !== null &&
    pending.redirectUri === readText(body, "redirect_uri") &&
    matchesCodeChallenge({
      codeVerifier: readText(body, "code_verifier"),
      codeChallenge: pending.codeChallenge,
    });
  if (!isValid)
    return respond({ code: "invalid_code", message: "This code is not valid any more." }, 400);
  const { user, website } = pending;
  return respond({ key: await saveConnection({ payload: req.payload, user, website }) });
};

const describeSchema: Handler = async ({ req, settings }) =>
  respond({ ...(await describeSite(req, settings)) });

const revoke: Handler = async ({ req, connection }) => {
  await removeConnection({ payload: req.payload, id: connection.id });
  return respond({ revoked: true });
};

/** Ids and names only: this is also how an author field that points at a login collection gets its choices. */
const listOptions: Handler = async ({ req, settings }) => {
  const slug = String(req.routeParams?.collection ?? "");
  const collection = req.payload.collections[slug]?.config;
  const isOpen = listOpenCollections(req, settings).some((candidate) => candidate.slug === slug);
  if (!collection || !(isOpen || collection.auth))
    throw new APIError(`BlogSEO cannot use the collection "${slug}".`, 404);
  const titleField = collection.admin.useAsTitle || "id";
  const { docs, totalDocs } = await req.payload.find({
    collection: slug,
    depth: 0,
    limit: getLimit(req, MAX_OPTIONS),
    sort: titleField,
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  return respond({
    total: totalDocs,
    options: docs.map((document) => ({
      id: document.id,
      label: String(document[titleField] ?? document.id),
    })),
  });
};

const listDocuments: Handler = async ({ req, settings }) => {
  const { slug } = getOpenCollection(req, settings);
  const { docs, totalDocs } = await req.payload.find({
    collection: slug,
    depth: 0,
    limit: getLimit(req, MAX_DOCUMENTS),
    sort: "-createdAt",
    draft: req.searchParams.get("draft") === "true",
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  return respond({ total: totalDocs, documents: docs });
};

const getDocument: Handler = async ({ req, settings }) => {
  const { slug } = getOpenCollection(req, settings);
  const document = await req.payload.findByID({
    collection: slug,
    id: getDocumentId(req, slug),
    depth: 0,
    disableErrors: true,
    draft: req.searchParams.get("draft") === "true",
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  if (!document)
    return respond({ code: "document_not_found", message: "This document does not exist." }, 404);
  return respond({ document });
};

function readWrite(body: Record<string, unknown>, collection: SanitizedCollectionConfig) {
  if (!isRecord(body.data)) throw new APIError("The document has no data.", 400);
  if (!hasDrafts(collection)) return { data: body.data, draft: false };
  const isDraft = body.draft === true;
  return { data: { ...body.data, _status: isDraft ? "draft" : "published" }, draft: isDraft };
}

const createDocument: Handler = async ({ req, settings }) => {
  const collection = getOpenCollection(req, settings);
  const document = await req.payload.create({
    collection: collection.slug,
    ...readWrite(await readBody(req), collection),
    context: WRITE_CONTEXT,
    depth: 0,
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  return respond({ document }, 201);
};

const updateDocument: Handler = async ({ req, settings }) => {
  const collection = getOpenCollection(req, settings);
  const document = await req.payload.update({
    collection: collection.slug,
    id: getDocumentId(req, collection.slug),
    ...readWrite(await readBody(req), collection),
    context: WRITE_CONTEXT,
    depth: 0,
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  return respond({ document });
};

const uploadFile: Handler = async ({ req, settings }) => {
  const { slug, upload } = getOpenCollection(req, settings);
  if (!upload) throw new APIError(`"${slug}" is not an upload collection.`, 400);
  const form = await req.formData?.();
  const file = form?.get("file");
  if (!(file instanceof File)) throw new APIError("The request has no file.", 400);
  const fields: unknown = JSON.parse(String(form?.get("data") ?? "{}"));
  const contents = Buffer.from(await file.arrayBuffer());
  const document = await req.payload.create({
    collection: slug,
    data: isRecord(fields) ? fields : {},
    file: { data: contents, mimetype: file.type, name: file.name, size: contents.length },
    context: WRITE_CONTEXT,
    depth: 0,
    overrideAccess: false,
    req,
    user: req.user,
    ...getLocaleArgs(req),
  });
  return respond({ document }, 201);
};

export function createDataEndpoints(settings: PluginSettings): Endpoint[] {
  const connected = (handler: Handler) => withConnection(settings, handler);
  const documents = "/blogseo/documents/:collection";
  return [
    {
      path: "/blogseo/status",
      method: "get",
      handler: () => respond({ plugin: PLUGIN_NAME, version: PLUGIN_VERSION }),
    },
    { path: "/blogseo/token", method: "post", handler: exchangeCode },
    { path: "/blogseo/revoke", method: "post", handler: connected(revoke) },
    { path: "/blogseo/schema", method: "get", handler: connected(describeSchema) },
    { path: "/blogseo/options/:collection", method: "get", handler: connected(listOptions) },
    { path: documents, method: "get", handler: connected(listDocuments) },
    { path: documents, method: "post", handler: connected(createDocument) },
    { path: `${documents}/:id`, method: "get", handler: connected(getDocument) },
    { path: `${documents}/:id`, method: "patch", handler: connected(updateDocument) },
    { path: "/blogseo/uploads/:collection", method: "post", handler: connected(uploadFile) },
  ];
}
