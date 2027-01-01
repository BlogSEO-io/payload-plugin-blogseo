import type { PayloadRequest } from "payload";

function joinPath(...parts: Array<string | undefined>): string {
  const path = parts
    .flatMap((part) => (part ?? "").split("/"))
    .filter(Boolean)
    .join("/");
  return `/${path}`;
}

/** The address in the visitor's browser. Behind a proxy, `req.url` can hold the server's internal address. */
function getOrigin(req: PayloadRequest): string {
  if (req.payload.config.serverURL) return new URL(req.payload.config.serverURL).origin;
  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  if (!host) return new URL(req.url ?? "http://localhost").origin;
  const isLocal = /^(localhost|127\.|\[::1\])/.test(host);
  const forwardedProtocol = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return `${forwardedProtocol || (isLocal ? "http" : "https")}://${host}`;
}

export function getAdminUrl(req: PayloadRequest): string {
  return `${getOrigin(req)}${joinPath(process.env.NEXT_BASE_PATH, req.payload.config.routes.admin)}`;
}

export function getApiUrl(req: PayloadRequest): string {
  return `${getOrigin(req)}${joinPath(process.env.NEXT_BASE_PATH, req.payload.config.routes.api)}`;
}

/**
 * The login page, coming back to the current page with extra parameters. Payload only follows a `redirect` that is a
 * path, and its router adds the base path itself.
 */
export function getLoginPath(req: PayloadRequest, params: Record<string, string>): string {
  const { admin, routes } = req.payload.config;
  const { pathname, searchParams } = new URL(req.url ?? "", "http://localhost");
  for (const [name, value] of Object.entries(params)) searchParams.set(name, value);
  const loginPath = joinPath(process.env.NEXT_BASE_PATH, routes.admin, admin.routes.login);
  const redirect = `${pathname}?${searchParams.toString()}`;
  return `${loginPath}?${new URLSearchParams({ redirect }).toString()}`;
}
