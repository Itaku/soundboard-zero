// Gating + signaling Worker for the soundboard's static-asset deployment.
//
// Everything except /addons/*, /api/rt/*, /stream/* and /mobile/* is served straight from
// the edge (the Worker is never invoked for those paths — see
// `run_worker_first` in wrangler.jsonc).
//
// /addons/* holds private add-on code that a non-installed visitor must not be
// able to browse, scrape, or have indexed. The app itself loads add-on files
// same-origin (index.html document.writes <script>/<link> tags), so we allow
// genuine same-origin sub-resource loads and return 403 for everything else:
// direct URL navigation, hotlinks from other sites, curl/scrapers, and crawlers.
//
// This is deliberately generic — it knows nothing about which add-ons exist.

export { Relay } from "./relay.js";

function isSameOrigin(request, origin) {
  // Modern browsers set Sec-Fetch-Site on every request. A same-origin
  // sub-resource load (script/stylesheet from our own page) reports
  // "same-origin"; a typed URL / bookmark reports "none"; another site reports
  // "cross-site". Trust it when present.
  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite) return secFetchSite === "same-origin";

  // Fallback for clients that omit Sec-Fetch-* (older browsers): require a
  // Referer that points back at this origin.
  const referer = request.headers.get("Referer");
  return !!referer && (referer === origin || referer.startsWith(origin + "/"));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/addons/")) {
      if (!isSameOrigin(request, url.origin)) {
        return new Response("Forbidden", {
          status: 403,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            // The gate is request-header dependent — never let an allowed
            // response get cached and replayed to an ungated request.
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex, nofollow",
          },
        });
      }

      // Allowed: serve the asset, but keep it out of shared caches so the gate
      // is re-evaluated on every request.
      const assetResponse = await env.ASSETS.fetch(request);
      const res = new Response(assetResponse.body, assetResponse);
      res.headers.set("Cache-Control", "no-store");
      res.headers.set("X-Robots-Tag", "noindex, nofollow");
      return res;
    }

    // ── Relay: signaling + control, plus the listener / remote pages ────────
    if (url.pathname === "/api/rt/ws") {
      const session = (url.searchParams.get("session") || "")
        .replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
      if (!session) return new Response("Missing session", { status: 400 });
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      // One Durable Object per session id; it relays signaling only — the
      // audio itself is peer-to-peer between player and listeners.
      const stub = env.RELAY.get(env.RELAY.idFromName(session));
      return stub.fetch(request);
    }
    if (url.pathname === "/api/rt/health") {
      return new Response(null, { status: 204 });
    }
    // /stream/<session id> and /mobile/<session id> each serve the same static
    // page for every session; the page reads the session id from its own URL.
    // Request the canonical extension-less path (html_handling would 307 an
    // explicit .html), and defensively follow one asset-router redirect rather
    // than leaking it.
    const page = ["/stream", "/mobile"].find(p => url.pathname.startsWith(p + "/"));
    if (page) {
      let res = await env.ASSETS.fetch(new URL(page, url.origin));
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        if (loc) res = await env.ASSETS.fetch(new URL(loc, url.origin));
      }
      return res;
    }

    // Should not normally be reached (run_worker_first covers every routed
    // path), but fall back to serving assets just in case.
    return env.ASSETS.fetch(request);
  },
};
