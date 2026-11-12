// Cloudflare Worker entry for the Percepta frontend.
//
// The browser only ever talks to this Worker's origin. Requests under /api/
// are forwarded to the Express backend on Railway (API_ORIGIN, set in
// wrangler.jsonc); everything else is served from the built static assets.
// Keeping the API same-origin makes the session cookie first-party and means
// the backend needs no CORS.

// Called when the backend cannot be reached at all (Railway down, DNS failure,
// network error) — not for normal 4xx/5xx replies, which pass straight through.
const upstreamFailure = (_err) => {
  // TODO(human): decide what the browser gets when Railway is unreachable.
  return new Response(null, { status: 502 });
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    // Same path and query, different origin. Headers are forwarded untouched:
    // Cookie carries the session, and Origin must stay the browser's origin
    // because the backend's CSRF check compares it to ALLOWED_ORIGIN.
    const target = new URL(url.pathname + url.search, env.API_ORIGIN);
    const upstream = new Request(target, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: 'manual',
    });

    try {
      const response = await fetch(upstream);
      // Re-wrap so Set-Cookie and status reach the browser unchanged.
      return new Response(response.body, response);
    } catch (err) {
      return upstreamFailure(err);
    }
  },
};
