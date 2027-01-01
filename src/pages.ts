import type { Connection } from "./types.js";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLES = `
:root { color-scheme: light dark; --bg: #f5f5f5; --card: #fff; --text: #141414; --muted: #5c5c5c; --line: #e3e3e3; --button: #141414; --button-text: #fff; }
@media (prefers-color-scheme: dark) { :root { --bg: #0f0f0f; --card: #1b1b1b; --text: #f2f2f2; --muted: #a8a8a8; --line: #333; --button: #f2f2f2; --button-text: #141414; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { width: 100%; max-width: 460px; padding: 32px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
h1 { margin: 0 0 12px; font-size: 22px; line-height: 1.3; }
p { margin: 0 0 16px; }
ul { margin: 0 0 16px; padding-left: 20px; }
li { margin-bottom: 6px; }
.muted { color: var(--muted); font-size: 13px; }
.actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 12px; margin-top: 24px; }
.button { display: inline-block; padding: 10px 18px; border: 1px solid var(--button); border-radius: 4px; background: var(--button); color: var(--button-text); font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
.button.secondary { background: transparent; border-color: var(--line); color: var(--text); }
.button:focus-visible, a:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
.connection { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; border-top: 1px solid var(--line); }
.connection strong { display: block; overflow-wrap: anywhere; }
.connection form { flex-shrink: 0; }
`;

function respondWithPage({
  title,
  body,
  refreshTo,
  status = 200,
}: {
  title: string;
  body: string;
  refreshTo?: string;
  status?: number;
}): Response {
  const refresh = refreshTo
    ? `<meta http-equiv="refresh" content="0;url=${escapeHtml(refreshTo)}">`
    : "";
  const document = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${refresh}
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body>
</html>`;
  return new Response(document, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      // Not "no-referrer": the forms would then send "Origin: null", and Payload ignores the session of such a request.
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

/**
 * The page moves on by itself, as a navigation that starts on this site. An HTTP redirect would still count as coming
 * from BlogSEO, and a strict session cookie is not sent along then.
 */
export function renderSignInPage({
  loginPath,
  isRetry,
}: {
  loginPath: string;
  isRetry: boolean;
}): Response {
  return respondWithPage({
    title: "Sign in to continue",
    ...(!isRetry && { refreshTo: loginPath }),
    body: `<p>${
      isRetry
        ? "We could not see your admin session. Sign in to your admin panel, then this page opens again."
        : "Taking you to your admin panel."
    }</p><div class="actions"><a class="button" href="${escapeHtml(loginPath)}">Sign in</a></div>`,
  });
}

/**
 * Browsers apply `form-action` to every redirect that follows a form, and block the rest without a word. Going back
 * from a page of its own keeps working wherever BlogSEO sends people next.
 */
export function renderApprovedPage(callbackUrl: string): Response {
  return respondWithPage({
    title: "Approved",
    refreshTo: callbackUrl,
    body: `<p>Taking you back to BlogSEO.</p><div class="actions"><a class="button" href="${escapeHtml(callbackUrl)}">Continue</a></div>`,
  });
}

export function renderMessagePage({
  title,
  message,
  status,
}: {
  title: string;
  message: string;
  status: number;
}): Response {
  return respondWithPage({
    title,
    status,
    body: `<p>${escapeHtml(message)}</p>`,
  });
}

export function renderConsentPage({
  website,
  userLabel,
  collections,
  formToken,
  cancelUrl,
}: {
  website: string;
  userLabel: string;
  collections: string[];
  formToken: string;
  cancelUrl: string;
}): Response {
  const target = website ? ` for <strong>${escapeHtml(website)}</strong>` : "";
  return respondWithPage({
    title: "Connect BlogSEO to this site",
    body: `
<p>BlogSEO will publish your articles${target} here.</p>
<p>It can:</p>
<ul>
<li>read, create and update documents in ${escapeHtml(formatList(collections))}</li>
<li>upload images</li>
<li>see the structure of your collections, and the names of your authors</li>
</ul>
<p>It can never delete anything, change accounts or change your settings.</p>
<p class="muted">BlogSEO acts as ${escapeHtml(userLabel)}, with the same access rules. If this account is removed, publishing stops. You can disconnect at any time.</p>
<form method="post">
<input type="hidden" name="form_token" value="${escapeHtml(formToken)}">
<div class="actions">
<a class="button secondary" href="${escapeHtml(cancelUrl)}">Cancel</a>
<button class="button" type="submit">Connect</button>
</div>
</form>`,
  });
}

function formatList(items: string[]): string {
  const visible = items.slice(0, 6);
  const rest = items.length - visible.length;
  if (rest > 0) return `${visible.join(", ")} and ${rest} more`;
  if (visible.length < 2) return visible.join("") || "your collections";
  return `${visible.slice(0, -1).join(", ")} and ${visible[visible.length - 1]}`;
}

export function renderConnectionsPage({
  connectUrl,
  connections,
}: {
  connectUrl: string;
  connections: Array<{ connection: Connection; userLabel: string | null; formToken: string }>;
}): Response {
  const rows = connections
    .map(
      ({ connection, userLabel, formToken }) => `
<div class="connection">
<div><strong>${escapeHtml(connection.website || "BlogSEO")}</strong>
<span class="muted">${
        userLabel === null
          ? "The account that approved this connection no longer exists. Connect again to resume publishing."
          : `Acts as ${escapeHtml(userLabel)}, since ${escapeHtml(connection.connectedAt.slice(0, 10))}`
      }</span></div>
<form method="post">
<input type="hidden" name="connection" value="${escapeHtml(connection.id)}">
<input type="hidden" name="form_token" value="${escapeHtml(formToken)}">
<button class="button secondary" type="submit">Disconnect</button>
</form>
</div>`,
    )
    .join("");
  const hasConnections = connections.length > 0;
  return respondWithPage({
    title: "BlogSEO",
    body: `
<p>${
      hasConnections
        ? "BlogSEO publishes to this site."
        : "BlogSEO finds the topics your customers search for, writes the articles and publishes them here."
    }</p>
${rows}
<div class="actions">
<a class="button${hasConnections ? " secondary" : ""}" href="${escapeHtml(connectUrl)}">${
      hasConnections ? "Connect another website" : "Connect to BlogSEO"
    }</a>
</div>`,
  });
}
