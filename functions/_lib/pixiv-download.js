const PIXIV_REFERER = "https://www.pixiv.net/";
const PIXIV_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const PXVE_BASE = "https://api.pxve.cc";
const IMAGE_PATH_PATTERN = /^\/(?:img-original\/img|c\/[^/]+\/img-master\/img|img-master\/img)\//;
const FILENAME_PATTERN = /(\d+)_p(\d+)(?:_[a-z0-9]+)?\.([a-z0-9]+)$/i;
const FETCH_TIMEOUT_MS = 20000;

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Disposition, Content-Range, Accept-Ranges"
  };
}

function errorResponse(status, message, extraHeaders = {}) {
  const headers = new Headers(corsHeaders());
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

function parseImageTarget(raw) {
  if (!raw) return null;
  let target;
  try {
    target = new URL(raw);
  } catch {
    return null;
  }
  if (target.protocol !== "https:") return null;
  if (target.hostname.toLowerCase() !== "i.pximg.net") return null;
  if (target.username || target.password || target.port) return null;
  if (!IMAGE_PATH_PATTERN.test(target.pathname)) return null;
  if (!FILENAME_PATTERN.test(target.pathname)) return null;
  return new URL(`${target.origin}${target.pathname}`);
}

function filenameFor(target) {
  const match = target.pathname.match(FILENAME_PATTERN);
  if (!match) return "pixiv-image";
  return `pixiv_${match[1]}_p${match[2]}.${match[3].toLowerCase()}`;
}

async function fetchWithTimeout(input, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isImageResponse(response) {
  if (!response || !response.ok) return false;
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  return contentType.startsWith("image/") || contentType.startsWith("application/octet-stream");
}

async function fetchPixivImage(target, method) {
  return fetchWithTimeout(target.href, {
    method,
    headers: {
      "Referer": PIXIV_REFERER,
      "User-Agent": PIXIV_UA,
      "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
    }
  });
}

async function fetchPxveImage(match, method) {
  const [, pid, part] = match;
  return fetchWithTimeout(`${PXVE_BASE}/pid/${pid}_${part}_o`, {
    method,
    headers: {
      "Origin": "https://pxve.cc",
      "Referer": "https://pxve.cc/",
      "User-Agent": PIXIV_UA,
      "Accept": "image/*,*/*;q=0.8"
    }
  });
}

export async function handlePixivDownloadRequest(request, url) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (method !== "GET" && method !== "HEAD") {
    return errorResponse(405, "method not allowed", { "Allow": "GET, HEAD, OPTIONS" });
  }
  const target = parseImageTarget(url.searchParams.get("url"));
  if (!target) return errorResponse(400, "invalid image url");
  const match = target.pathname.match(FILENAME_PATTERN);
  let upstream = null;
  let source = "";
  try {
    const direct = await fetchPixivImage(target, method);
    if (isImageResponse(direct)) {
      upstream = direct;
      source = "pixiv";
    }
  } catch {}
  if (!upstream && match) {
    try {
      const fallback = await fetchPxveImage(match, method);
      if (isImageResponse(fallback)) {
        upstream = fallback;
        source = "pxve";
      }
    } catch {}
  }
  if (!upstream) return errorResponse(502, "image download upstream unavailable");
  const headers = new Headers(corsHeaders());
  headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/octet-stream");
  const contentLength = upstream.headers.get("Content-Length");
  if (contentLength) headers.set("Content-Length", contentLength);
  headers.set("Content-Disposition", `attachment; filename="${filenameFor(target)}"`);
  headers.set("Cache-Control", "public, max-age=86400");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Pixiv-Download-Source", source);
  return new Response(method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers
  });
}
