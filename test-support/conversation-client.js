// Node fetch has no cookie jar. Separate clients model separate browser sessions.
export function createConversationFetch({ apiKey = "test-key" } = {}) {
  const cookies = new Map();
  return async (url, options = {}) => {
    const origin = new URL(url).origin;
    const headers = new Headers(options.headers);
    if (apiKey && !headers.has("x-api-key")) headers.set("X-API-Key", apiKey);
    if (cookies.has(origin) && !headers.has("cookie")) headers.set("cookie", cookies.get(origin));
    const response = await globalThis.fetch(url, { ...options, headers });
    const cookie = response.headers.get("set-cookie");
    if (cookie) cookies.set(origin, cookie.split(";")[0]);
    return response;
  };
}
