export async function onRequest(context) {
  const { request, env, next } = context;
  
  // Forward to Railway backend
  const railwayUrl = 'https://percepta-production-8fea.up.railway.app';
  const url = new URL(request.url);
  url.hostname = new URL(railwayUrl).hostname;
  url.protocol = new URL(railwayUrl).protocol;
  url.port = new URL(railwayUrl).port || '';
  
  const proxyRequest = new Request(url.toString(), {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: 'manual',
    credentials: 'include', // Critical for cookies
  });
  
  // Forward cookies from browser to Railway
  const cookieHeader = request.headers.get('Cookie');
  if (cookieHeader) {
    proxyRequest.headers.set('Cookie', cookieHeader);
  }
  
  const response = await fetch(proxyRequest);
  
  // Forward Set-Cookie headers back to browser
  const responseHeaders = new Headers(response.headers);
  
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}   