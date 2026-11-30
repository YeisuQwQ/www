#!/usr/bin/env node
import http from "node:http";

const PORT = Number(process.env.PORT || 8788);

const BILI_HOST = "api.bilibili.com";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

const ALLOWED_PREFIX = /^x\//;

const ALLOWED_STREAM_HOST = /^([a-z0-9-]+\.)*(bilivideo\.com|bilivideo\.cn|hdslb\.com|bilibili\.com)$/i;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges"
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...CORS,
    "content-type": "application/json; charset=utf-8"
  });
  res.end(body);
}

async function handleApi(req, res, url) {
  const rest = url.pathname.replace(/^\/bilibili-api\/?/, "");
  const segments = rest ? rest.split("/").filter(Boolean) : [];
  if (!segments.length || segments.some(s => !SAFE_SEGMENT.test(s))) {
    return sendJson(res, 403, {
      code: -1,
      message: "非法接口路径"
    });
  }
  const path = segments.join("/");
  if (!ALLOWED_PREFIX.test(path)) {
    return sendJson(res, 403, {
      code: -1,
      message: "非法接口路径"
    });
  }
  const target = `https://${BILI_HOST}/${path}${url.search}`;
  try {
    const upstream = await fetch(target, {
      headers: {
        Referer: "https://www.bilibili.com/",
        "User-Agent": req.headers["user-agent"] || UA,
        Accept: "application/json"
      }
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      ...CORS,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    });
    res.end(text);
  } catch (err) {
    sendJson(res, 502, {
      code: -1,
      message: `上游请求失败: ${err.message}`
    });
  }
}

async function handleStream(req, res, url) {
  const raw = url.searchParams.get("url");
  if (!raw) {
    res.writeHead(400, CORS).end("missing url");
    return;
  }
  let target;
  try {
    target = new URL(raw);
  } catch {
    res.writeHead(400, CORS).end("invalid url");
    return;
  }
  if (target.protocol !== "https:" || !ALLOWED_STREAM_HOST.test(target.hostname)) {
    res.writeHead(403, CORS).end("forbidden host");
    return;
  }
  const headers = {
    Referer: "https://www.bilibili.com/",
    "User-Agent": req.headers["user-agent"] || UA
  };
  if (req.headers.range) headers.Range = req.headers.range;
  try {
    const upstream = await fetch(target.toString(), {
      headers
    });
    const out = {
      ...CORS
    };
    for (const k of [ "content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified" ]) {
      const v = upstream.headers.get(k);
      if (v) out[k] = v;
    }
    res.writeHead(upstream.status, out);
    if (!upstream.body) {
      res.end();
      return;
    }
    for await (const chunk of upstream.body) {
      if (res.writableEnded) break;
      if (!res.write(chunk)) {
        await new Promise(r => res.once("drain", r));
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) res.writeHead(502, CORS);
    res.end(`upstream error: ${err.message}`);
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS).end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, CORS).end("method not allowed");
    return;
  }
  if (url.pathname === "/bilibili-stream") return handleStream(req, res, url);
  if (url.pathname === "/bilibili-api" || url.pathname.startsWith("/bilibili-api/")) {
    return handleApi(req, res, url);
  }
  sendJson(res, 404, {
    code: -1,
    message: "可用路由：/bilibili-api/* 与 /bilibili-stream?url="
  });
});

server.listen(PORT, () => {
  console.log(`B站接口代理已启动：http://127.0.0.1:${PORT}`);
  console.log(`  接口：http://127.0.0.1:${PORT}/bilibili-api/x/web-interface/view?bvid=BV1GJ411x7h7`);
  console.log(`  流：  http://127.0.0.1:${PORT}/bilibili-stream?url=<编码后的流地址>`);
});
