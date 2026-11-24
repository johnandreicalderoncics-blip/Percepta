const upstreamFailure = (_err) =>
  new Response(
    JSON.stringify({ error: 'The Percepta server is unreachable right now. Please try again in a minute.' }),
    { status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
  );

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const target = new URL(url.pathname + url.search, env.API_ORIGIN);
    const upstream = new Request(target, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: 'manual',
    });

    try {
      const response = await fetch(upstream);

      return new Response(response.body, response);
    } catch (err) {
      return upstreamFailure(err);
    }
  },
};
