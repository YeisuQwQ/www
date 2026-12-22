import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import worker from "../worker.js";
import { handlePixivDownloadRequest } from "../functions/_lib/pixiv-download.js";

const ORIGIN = "https://www.yeisu.cn";
const ORIGINAL_URL = "https://i.pximg.net/img-original/img/2025/12/18/00/00/34/138723545_p0.jpg";

async function withFetchMock(handler, run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function downloadRequest(rawUrl = ORIGINAL_URL, init = {}) {
  return new Request(`${ORIGIN}/pixiv-download?url=${encodeURIComponent(rawUrl)}`, init);
}

function imageResponse(body = "image-bytes", init = {}) {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(Buffer.byteLength(body)),
      ...init.headers
    },
    ...init
  });
}

test("合法 Pixiv 原图地址直接下载并设置下载响应头", async () => {
  const calls = [];
  await withFetchMock(async (input, init) => {
    calls.push({ url: String(input), init });
    return imageResponse("direct-image");
  }, async () => {
    const response = await handlePixivDownloadRequest(downloadRequest(), new URL(downloadRequest().url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="pixiv_138723545_p0.jpg"');
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("x-pixiv-download-source"), "pixiv");
    assert.equal(await response.text(), "direct-image");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, ORIGINAL_URL);
    assert.equal(calls[0].init.headers.Referer, "https://www.pixiv.net/");
    assert.match(calls[0].init.headers["User-Agent"], /Mozilla\/5\.0/);
    assert.ok(calls[0].init.signal instanceof AbortSignal);
  });
});

test("HEAD 请求只返回响应头且不读取响应体", async () => {
  await withFetchMock(async () => new Response(null, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": "1234"
    }
  }), async () => {
    const request = downloadRequest("https://i.pximg.net/img-original/img/2025/12/18/00/00/34/138723545_p0.png", { method: "HEAD" });
    const response = await handlePixivDownloadRequest(request, new URL(request.url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("content-length"), "1234");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="pixiv_138723545_p0.png"');
    assert.equal(await response.text(), "");
  });
});

test("直连 Pixiv 失败时回退到备用图片上游", async () => {
  const calls = [];
  await withFetchMock(async (input, init) => {
    calls.push({ url: String(input), init });
    if (String(input).startsWith("https://i.pximg.net/")) {
      return new Response("challenge", { status: 403, headers: { "Content-Type": "text/html" } });
    }
    return imageResponse("fallback-image");
  }, async () => {
    const request = downloadRequest();
    const response = await handlePixivDownloadRequest(request, new URL(request.url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-pixiv-download-source"), "pxve");
    assert.equal(await response.text(), "fallback-image");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "https://api.pxve.cc/pid/138723545_0_o");
    assert.equal(calls[1].init.headers.Origin, "https://pxve.cc");
    assert.equal(calls[1].init.headers.Referer, "https://pxve.cc/");
  });
});

test("直连抛异常时也会回退，两个上游都失败则返回 502", async () => {
  const calls = [];
  await withFetchMock(async input => {
    calls.push(String(input));
    if (calls.length === 1) throw new TypeError("network down");
    return new Response("forbidden", { status: 403, headers: { "Content-Type": "application/json" } });
  }, async () => {
    const request = downloadRequest();
    const response = await handlePixivDownloadRequest(request, new URL(request.url));
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "image download upstream unavailable" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls.length, 2);
  });
});

test("只允许 Pixiv 图片路径，拒绝开放代理和非法请求", async () => {
  let fetched = 0;
  await withFetchMock(async () => {
    fetched++;
    return imageResponse();
  }, async () => {
    const invalidUrls = [
      "",
      "https://example.com/a.jpg",
      "http://i.pximg.net/img-original/img/2025/12/18/00/00/34/138723545_p0.jpg",
      "https://i.pximg.net/robots.txt",
      "https://i.pximg.net/img-original/img/../../etc/passwd",
      "https://user:pass@i.pximg.net/img-original/img/2025/12/18/00/00/34/138723545_p0.jpg",
      "https://i.pximg.net:8443/img-original/img/2025/12/18/00/00/34/138723545_p0.jpg"
    ];
    for (const raw of invalidUrls) {
      const request = downloadRequest(raw);
      const response = await handlePixivDownloadRequest(request, new URL(request.url));
      assert.equal(response.status, 400, raw);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
    const noParam = new Request(`${ORIGIN}/pixiv-download`);
    assert.equal((await handlePixivDownloadRequest(noParam, new URL(noParam.url))).status, 400);
    assert.equal(fetched, 0);
  });
});

test("OPTIONS 与不支持的请求方法", async () => {
  const options = new Request(`${ORIGIN}/pixiv-download`, { method: "OPTIONS" });
  const optionsResponse = await handlePixivDownloadRequest(options, new URL(options.url));
  assert.equal(optionsResponse.status, 204);
  assert.equal(optionsResponse.headers.get("access-control-allow-origin"), "*");
  assert.match(optionsResponse.headers.get("access-control-allow-methods"), /GET/);
  assert.match(optionsResponse.headers.get("access-control-allow-methods"), /HEAD/);

  const post = downloadRequest(ORIGINAL_URL, { method: "POST" });
  const postResponse = await handlePixivDownloadRequest(post, new URL(post.url));
  assert.equal(postResponse.status, 405);
  assert.equal(postResponse.headers.get("allow"), "GET, HEAD, OPTIONS");
});

test("Worker 入口路由到下载通道，静态资源继续走 ASSETS", async () => {
  const assetPaths = [];
  const env = {
    ASSETS: {
      fetch: async request => {
        assetPaths.push(new URL(request.url).pathname);
        return new Response("asset", { status: 200 });
      }
    }
  };
  await withFetchMock(async () => imageResponse("worker-image"), async () => {
    const download = await worker.fetch(downloadRequest(), env);
    assert.equal(download.status, 200);
    assert.equal(await download.text(), "worker-image");
    const page = await worker.fetch(new Request(`${ORIGIN}/pixiv.html`), env);
    assert.equal(await page.text(), "asset");
    assert.deepEqual(assetPaths, ["/pixiv.html"]);
  });
});

test("Pages Function 包装器处理下载请求", async () => {
  const wrapperPath = fileURLToPath(new URL("../functions/pixiv-download.js", import.meta.url));
  const mod = await import(pathToFileURL(wrapperPath).href);
  await withFetchMock(async () => imageResponse("pages-image"), async () => {
    const response = await mod.onRequest({ request: downloadRequest() });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "pages-image");
  });
});
