import type { Endpoint, PayloadRequest } from "payload";

import type { Connection, PluginSettings } from "./types.js";
import { createAuthorizationCode, listConnections, removeConnection } from "./connections.js";
import {
  renderApprovedPage,
  renderConnectionsPage,
  renderConsentPage,
  renderMessagePage,
  renderSignInPage,
} from "./pages.js";
import { describeUser, listOpenCollections } from "./schema.js";
import { createFormToken, isValidFormToken } from "./security.js";
import { getApiUrl, getLoginPath } from "./urls.js";

export const CALLBACK_PATH = "/api/integrations/payload/callback";
const CONNECT_PATH = "/auth/payload/connect";
const RETRY_PARAM = "signed_in";

type Administrator = NonNullable<PayloadRequest["user"]>;

async function canOpenAdminPanel(req: PayloadRequest): Promise<boolean> {
  const { user, payload } = req;
  if (!user || user.collection !== payload.config.admin.user) return false;
  const adminAccess = payload.collections[user.collection]?.config.access.admin;
  return adminAccess ? Boolean(await adminAccess({ req })) : true;
}

/** The person using these pages, or the page to show them first. */
async function readAdministrator(
  req: PayloadRequest,
): Promise<{ administrator: Administrator } | { page: Response }> {
  if (!req.user) {
    const isRetry = req.searchParams.has(RETRY_PARAM);
    return {
      page: renderSignInPage({
        isRetry,
        loginPath: getLoginPath(req, { [RETRY_PARAM]: "1" }),
      }),
    };
  }
  if (await canOpenAdminPanel(req)) return { administrator: req.user };
  return {
    page: renderMessagePage({
      status: 403,
      title: "This account cannot connect BlogSEO",
      message: `${describeUser(req.user)} cannot open the admin panel. Sign in with an administrator account, then try again.`,
    }),
  };
}

async function readForm(req: PayloadRequest): Promise<URLSearchParams> {
  return new URLSearchParams((await req.text?.()) ?? "");
}

function isAuthorizationRequestValid({
  redirectUri,
  codeChallenge,
  state,
  appUrl,
  params,
}: AuthorizationRequest & { appUrl: string; params: URLSearchParams }): boolean {
  return (
    params.get("response_type") === "code" &&
    params.get("code_challenge_method") === "S256" &&
    /^[\w-]{43}$/.test(codeChallenge) &&
    state.length > 0 &&
    state.length <= 512 &&
    redirectUri === `${appUrl}${CALLBACK_PATH}`
  );
}

interface AuthorizationRequest {
  redirectUri: string;
  codeChallenge: string;
  state: string;
  website: string;
}

function readAuthorizationRequest(
  req: PayloadRequest,
  { appUrl }: PluginSettings,
): AuthorizationRequest | null {
  const params = req.searchParams;
  const request: AuthorizationRequest = {
    redirectUri: params.get("redirect_uri") ?? "",
    codeChallenge: params.get("code_challenge") ?? "",
    state: params.get("state") ?? "",
    website: (params.get("website") ?? "").slice(0, 120),
  };
  return isAuthorizationRequestValid({ ...request, appUrl, params }) ? request : null;
}

function buildCallbackUrl(
  { redirectUri, state }: AuthorizationRequest,
  result: Record<string, string>,
): string {
  return `${redirectUri}?${new URLSearchParams({ ...result, state }).toString()}`;
}

function getConsentParts(
  user: Administrator,
  { state, codeChallenge }: AuthorizationRequest,
): string[] {
  return ["authorize", user.collection, String(user.id), state, codeChallenge];
}

function getDisconnectParts(user: Administrator, connectionId: string): string[] {
  return ["disconnect", user.collection, String(user.id), connectionId];
}

function renderInvalidRequest(): Response {
  return renderMessagePage({
    status: 400,
    title: "This link is not valid",
    message:
      "It may be incomplete, or this site only accepts connections from another BlogSEO address. Start again from BlogSEO, under Integrations, Payload.",
  });
}

function renderExpiredForm(): Response {
  return renderMessagePage({
    status: 403,
    title: "This page has expired",
    message: "Go back, reload the page and try again.",
  });
}

/** The key-value table is part of Payload since 3.62, but a project can still have to migrate its database. */
function renderStorageError(req: PayloadRequest, error: unknown): Response {
  req.payload.logger.error({ err: error, msg: "BlogSEO could not use Payload's key-value store" });
  return renderMessagePage({
    status: 500,
    title: "Your database is missing a Payload table",
    message:
      "BlogSEO keeps its connection in Payload's own key-value store, and this database does not have it yet. Run `payload migrate:create` and `payload migrate`, then try again. The full error is in your server logs.",
  });
}

async function showConsent(req: PayloadRequest, settings: PluginSettings): Promise<Response> {
  const request = readAuthorizationRequest(req, settings);
  if (!request) return renderInvalidRequest();
  const session = await readAdministrator(req);
  if ("page" in session) return session.page;
  return renderConsentPage({
    website: request.website,
    userLabel: describeUser(session.administrator),
    collections: listOpenCollections(req, settings).map(({ slug }) => slug),
    formToken: createFormToken({
      secret: req.payload.secret,
      parts: getConsentParts(session.administrator, request),
    }),
    cancelUrl: buildCallbackUrl(request, { error: "access_denied" }),
  });
}

async function approve(req: PayloadRequest, settings: PluginSettings): Promise<Response> {
  const request = readAuthorizationRequest(req, settings);
  if (!request) return renderInvalidRequest();
  const session = await readAdministrator(req);
  if ("page" in session) return session.page;
  const { administrator } = session;
  const token = (await readForm(req)).get("form_token") ?? "";
  const parts = getConsentParts(administrator, request);
  if (!isValidFormToken({ secret: req.payload.secret, parts, token })) return renderExpiredForm();
  try {
    const code = await createAuthorizationCode({
      payload: req.payload,
      codeChallenge: request.codeChallenge,
      redirectUri: request.redirectUri,
      website: request.website,
      user: { collection: administrator.collection, id: administrator.id },
    });
    return renderApprovedPage(buildCallbackUrl(request, { code }));
  } catch (error) {
    return renderStorageError(req, error);
  }
}

async function findUserLabel(req: PayloadRequest, { user }: Connection): Promise<string | null> {
  const document = await req.payload.findByID({
    collection: user.collection,
    id: user.id,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req,
  });
  return document ? describeUser({ ...document, collection: user.collection }) : null;
}

async function showConnections(req: PayloadRequest, settings: PluginSettings): Promise<Response> {
  const session = await readAdministrator(req);
  if ("page" in session) return session.page;
  const { administrator } = session;
  let connections: Connection[];
  try {
    connections = await listConnections(req.payload);
  } catch (error) {
    return renderStorageError(req, error);
  }
  const site = new URLSearchParams({ site: getApiUrl(req) });
  return renderConnectionsPage({
    connectUrl: `${settings.appUrl}${CONNECT_PATH}?${site.toString()}`,
    connections: await Promise.all(
      connections.map(async (connection) => ({
        connection,
        userLabel: await findUserLabel(req, connection),
        formToken: createFormToken({
          secret: req.payload.secret,
          parts: getDisconnectParts(administrator, connection.id),
        }),
      })),
    ),
  });
}

async function disconnect(req: PayloadRequest, settings: PluginSettings): Promise<Response> {
  const session = await readAdministrator(req);
  if ("page" in session) return session.page;
  const form = await readForm(req);
  const connectionId = form.get("connection") ?? "";
  const isValid = isValidFormToken({
    secret: req.payload.secret,
    parts: getDisconnectParts(session.administrator, connectionId),
    token: form.get("form_token") ?? "",
  });
  if (!isValid) return renderExpiredForm();
  await removeConnection({ payload: req.payload, id: connectionId });
  return showConnections(req, settings);
}

export function createPageEndpoints(settings: PluginSettings): Endpoint[] {
  return [
    { path: "/blogseo", method: "get", handler: (req) => showConnections(req, settings) },
    { path: "/blogseo", method: "post", handler: (req) => disconnect(req, settings) },
    { path: "/blogseo/authorize", method: "get", handler: (req) => showConsent(req, settings) },
    { path: "/blogseo/authorize", method: "post", handler: (req) => approve(req, settings) },
  ];
}
