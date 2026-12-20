import {
  LXMC_MAX_SHARE_BYTES,
  LXMC_MAX_SHARE_TRACKS,
  LXMC_SHARE_TTL_SECONDS,
  compactLxJson,
  inspectLxPayload,
  utf8ByteLength
} from "../../js/lxmc-core.js";

const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{20,40}$/;
const KV_BINDING = "LXMC_SHARES";
const TURNSTILE_ACTION = "lxmc_share";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 8000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(data), { status, headers });
}

function publicCors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "X-Lxmc-Expires-At"
  };
}

function sameOriginCors(request, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin === url.origin) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin"
    };
  }
  return { "Vary": "Origin" };
}

function isSameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === url.origin;
  } catch {
    return false;
  }
}

function getKv(env) {
  const kv = env?.[KV_BINDING];
  if (!kv || typeof kv.getWithMetadata !== "function" || typeof kv.put !== "function") {
    throw new HttpError(503, "临时链接服务尚未启用，请先为站点绑定 LXMC_SHARES KV 命名空间。");
  }
  return kv;
}

function getTurnstileConfig(env) {
  const siteKey = typeof env?.TURNSTILE_SITE_KEY === "string" ? env.TURNSTILE_SITE_KEY.trim() : "";
  const secretKey = typeof env?.TURNSTILE_SECRET_KEY === "string" ? env.TURNSTILE_SECRET_KEY.trim() : "";
  return {
    siteKey,
    secretKey,
    enabled: Boolean(siteKey || secretKey),
    configured: Boolean(siteKey && secretKey)
  };
}

function publicConfig(env) {
  const turnstile = getTurnstileConfig(env);
  return {
    code: 0,
    turnstile: {
      enabled: turnstile.enabled,
      configured: turnstile.configured,
      siteKey: turnstile.siteKey,
      action: TURNSTILE_ACTION
    }
  };
}

async function verifyTurnstile(token, secretKey, remoteIp) {
  const form = new URLSearchParams();
  form.set("secret", secretKey);
  form.set("response", token);
  if (remoteIp) form.set("remoteip", remoteIp);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: form.toString(),
      signal: controller.signal
    });
    if (!response.ok) {
      return {
        ok: false,
        status: 503,
        message: "安全验证服务暂时不可用，请稍后重试。"
      };
    }
    const result = await response.json();
    if (!result || result.success !== true) {
      return {
        ok: false,
        status: 403,
        message: "人机验证未通过，请刷新页面后重试。"
      };
    }
    if (typeof result.action === "string" && result.action && result.action !== TURNSTILE_ACTION) {
      return {
        ok: false,
        status: 403,
        message: "人机验证未通过，请刷新页面后重试。"
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 503,
      message: "安全验证服务暂时不可用，请稍后重试。"
    };
  } finally {
    clearTimeout(timer);
  }
}

function newShareId() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function readLimitedText(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "歌单 JSON 超过 8 MB，无法生成临时链接。");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function createShare(request, url, env) {
  if (!isSameOrigin(request, url)) {
    throw new HttpError(403, "只允许从本站页面生成临时链接。");
  }
  const kv = getKv(env);
  const turnstile = getTurnstileConfig(env);
  if (turnstile.enabled) {
    if (!turnstile.configured) {
      throw new HttpError(503, "Turnstile 配置不完整，请同时设置 TURNSTILE_SITE_KEY 和 TURNSTILE_SECRET_KEY。");
    }
    const token = (request.headers.get("x-turnstile-token") || request.headers.get("cf-turnstile-response") || "").trim();
    if (!token || token.length > 2048) {
      throw new HttpError(403, "请先完成人机验证。");
    }
    const remoteIp = request.headers.get("CF-Connecting-IP") || "";
    const check = await verifyTurnstile(token, turnstile.secretKey, remoteIp);
    if (!check.ok) throw new HttpError(check.status, check.message);
  }
  const contentType = request.headers.get("Content-Type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new HttpError(415, "请以 application/json 提交歌单数据。");
  }
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > LXMC_MAX_SHARE_BYTES) {
    throw new HttpError(413, "歌单 JSON 超过 8 MB，无法生成临时链接。");
  }
  const text = await readLimitedText(request, LXMC_MAX_SHARE_BYTES);
  if (!text.trim()) throw new HttpError(400, "请求内容为空。");
  let root;
  try {
    root = JSON.parse(text);
  } catch {
    throw new HttpError(400, "请求内容不是有效的 JSON。");
  }
  let summary;
  try {
    summary = inspectLxPayload(root, {
      fallbackName: "导入的歌单",
      maxTracks: LXMC_MAX_SHARE_TRACKS
    });
  } catch (error) {
    throw new HttpError(422, `不是可导入的洛雪歌单：${error.message}`);
  }
  const compact = compactLxJson(root);
  if (utf8ByteLength(compact) > LXMC_MAX_SHARE_BYTES) {
    throw new HttpError(413, "歌单 JSON 超过 8 MB，无法生成临时链接。");
  }
  const id = newShareId();
  const now = Date.now();
  const expiresAt = now + LXMC_SHARE_TTL_SECONDS * 1000;
  const firstPlaylist = summary.playlists[0];
  const metadata = {
    expiresAt,
    name: Array.from(firstPlaylist.name).slice(0, 80).join(""),
    trackCount: summary.trackCount
  };
  try {
    await kv.put(id, compact, {
      expirationTtl: LXMC_SHARE_TTL_SECONDS,
      metadata
    });
  } catch {
    throw new HttpError(503, "临时链接存储失败，请稍后重试。");
  }
  return jsonResponse({
    code: 0,
    id,
    url: `${url.origin}/lxmc-api/shares/${id}`,
    expiresAt: new Date(expiresAt).toISOString(),
    expiresAtMs: expiresAt,
    ttl: LXMC_SHARE_TTL_SECONDS,
    summary
  }, 201, sameOriginCors(request, url));
}

async function readShare(id, request, env) {
  const kv = getKv(env);
  if (!SHARE_ID_PATTERN.test(id)) throw new HttpError(404, "链接不存在或已过期。");
  let record;
  try {
    record = await kv.getWithMetadata(id, "text");
  } catch {
    throw new HttpError(503, "临时链接读取失败，请稍后重试。");
  }
  const value = record?.value;
  if (typeof value !== "string" || !value) {
    throw new HttpError(404, "链接不存在或已过期。");
  }
  const expiresAt = Number(record?.metadata?.expiresAt);
  if (Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= Date.now()) {
    try {
      if (typeof kv.delete === "function") await kv.delete(id);
    } catch {}
    throw new HttpError(404, "链接不存在或已过期。");
  }
  const headers = new Headers(publicCors());
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Content-Disposition", 'inline; filename="lxmc-playlist.json"');
  headers.set("Cache-Control", "no-store");
  headers.set("CDN-Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  if (Number.isFinite(expiresAt) && expiresAt > 0) {
    headers.set("X-Lxmc-Expires-At", new Date(expiresAt).toISOString());
  }
  return new Response(request.method === "HEAD" ? null : value, {
    status: 200,
    headers
  });
}

export async function handleLxmcRequest(request, url, segments, env) {
  const method = request.method.toUpperCase();
  const isCollection = segments.length === 1 && segments[0] === "shares";
  const isItem = segments.length === 2 && segments[0] === "shares";
  const isConfig = segments.length === 1 && segments[0] === "config";
  const usePublicCors = isItem || isConfig;
  if (method === "OPTIONS") {
    if (isCollection) {
      const headers = new Headers(sameOriginCors(request, url));
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type, x-turnstile-token, cf-turnstile-response");
      headers.set("Access-Control-Max-Age", "86400");
      return new Response(null, { status: 204, headers });
    }
    if (usePublicCors) {
      const headers = new Headers(publicCors());
      headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type");
      headers.set("Access-Control-Max-Age", "86400");
      return new Response(null, { status: 204, headers });
    }
    return new Response(null, { status: 204, headers: publicCors() });
  }
  try {
    if (isConfig) {
      if (method !== "GET" && method !== "HEAD") {
        const headers = new Headers(publicCors());
        headers.set("Allow", "GET, HEAD, OPTIONS");
        return jsonResponse({ code: -1, message: "不支持的请求方法。" }, 405, headers);
      }
      const headers = new Headers(publicCors());
      headers.set("Content-Type", "application/json; charset=utf-8");
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(method === "HEAD" ? null : JSON.stringify(publicConfig(env)), {
        status: 200,
        headers
      });
    }
    if (isCollection) {
      if (method !== "POST") {
        const headers = new Headers(sameOriginCors(request, url));
        headers.set("Allow", "POST, OPTIONS");
        return jsonResponse({ code: -1, message: "不支持的请求方法。" }, 405, headers);
      }
      return await createShare(request, url, env);
    }
    if (isItem) {
      if (method !== "GET" && method !== "HEAD") {
        const headers = new Headers(publicCors());
        headers.set("Allow", "GET, HEAD, OPTIONS");
        return jsonResponse({ code: -1, message: "不支持的请求方法。" }, 405, headers);
      }
      return await readShare(segments[1], request, env);
    }
    return jsonResponse({ code: -1, message: "接口不存在。" }, 404, publicCors());
  } catch (error) {
    if (error instanceof HttpError) {
      const headers = usePublicCors ? publicCors() : sameOriginCors(request, url);
      return jsonResponse({ code: -1, message: error.message }, error.status, headers);
    }
    console.error("lxmc share error", error);
    return jsonResponse({ code: -1, message: "服务器内部错误，请稍后重试。" }, 500, publicCors());
  }
}
