export const BILI_HOST = "api.bilibili.com";

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

const ALLOWED_PREFIX = /^x\//;

const ALLOWED_STREAM_HOST = /^([a-z0-9-]+\.)*(bilivideo\.com|bilivideo\.cn|hdslb\.com|bilibili\.com)$/i;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8"
    }
  });
}

function corsHeaders(request, url) {
  return {
    "Access-Control-Allow-Origin": request.headers.get("Origin") || url.origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges"
  };
}

export function preflight(request, url) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request, url)
  });
}

export async function handleApiRequest(request, url, segments) {
  if (!segments.length || segments.some(s => !SAFE_SEGMENT.test(s))) {
    return jsonResponse({
      code: -1,
      message: "非法接口路径"
    }, 403);
  }
  const path = segments.join("/");
  if (!ALLOWED_PREFIX.test(path)) {
    return jsonResponse({
      code: -1,
      message: "非法接口路径"
    }, 403);
  }
  const target = `https://${BILI_HOST}/${path}${url.search}`;
  const headers = new Headers({
    Referer: "https://www.bilibili.com/",
    "User-Agent": request.headers.get("User-Agent") || "Mozilla/5.0",
    Accept: "application/json"
  });
  let upstream;
  try {
    upstream = await fetch(target, {
      method: "GET",
      headers
    });
  } catch (err) {
    return jsonResponse({
      code: -1,
      message: `上游请求失败: ${err.message}`
    }, 502);
  }
  const outHeaders = new Headers(upstream.headers);
  outHeaders.delete("Access-Control-Allow-Origin");
  outHeaders.delete("Access-Control-Allow-Credentials");
  outHeaders.delete("content-encoding");
  outHeaders.delete("transfer-encoding");
  outHeaders.delete("content-length");
  for (const [k, v] of Object.entries(corsHeaders(request, url))) {
    outHeaders.set(k, v);
  }
  outHeaders.set("Cache-Control", "no-store");
  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders
  });
}

export async function handleStreamRequest(request, url) {
  const raw = url.searchParams.get("url");
  if (!raw) return new Response("missing url", {
    status: 400
  });
  let target;
  try {
    target = new URL(raw);
  } catch {
    return new Response("invalid url", {
      status: 400
    });
  }
  if (target.protocol !== "https:" || !ALLOWED_STREAM_HOST.test(target.hostname)) {
    return new Response("forbidden host", {
      status: 403
    });
  }
  const headers = new Headers({
    Referer: "https://www.bilibili.com/",
    "User-Agent": request.headers.get("User-Agent") || "Mozilla/5.0"
  });
  const range = request.headers.get("Range");
  if (range) headers.set("Range", range);
  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: "GET",
      headers
    });
  } catch (err) {
    return new Response(`upstream error: ${err.message}`, {
      status: 502
    });
  }
  const outHeaders = new Headers;
  for (const key of [ "content-type", "content-range", "accept-ranges", "etag", "last-modified" ]) {
    const v = upstream.headers.get(key);
    if (v) outHeaders.set(key, v);
  }
  if (!upstream.headers.get("content-encoding")) {
    const len = upstream.headers.get("content-length");
    if (len) outHeaders.set("content-length", len);
  }
  for (const [k, v] of Object.entries(corsHeaders(request, url))) {
    outHeaders.set(k, v);
  }
  outHeaders.set("Cache-Control", "public, max-age=3600");
  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders
  });
}
