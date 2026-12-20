import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import worker from "../worker.js";
import { handleLxmcRequest } from "../functions/_lib/lxmc-share.js";
import {
  LXMC_MAX_SHARE_BYTES,
  LXMC_MAX_SHARE_TRACKS,
  LXMC_SHARE_TTL_SECONDS
} from "../js/lxmc-core.js";

const ORIGIN = "https://www.yeisu.cn";

class MemoryKv {
  constructor() {
    this.items = new Map();
    this.puts = [];
    this.deletes = [];
  }

  async put(key, value, options = {}) {
    this.puts.push({ key, value, options });
    this.items.set(key, {
      value,
      metadata: options.metadata || null,
      expirationTtl: options.expirationTtl
    });
  }

  async getWithMetadata(key) {
    const item = this.items.get(key);
    return item ? { value: item.value, metadata: item.metadata } : { value: null, metadata: null };
  }

  async delete(key) {
    this.deletes.push(key);
    this.items.delete(key);
  }
}

function samplePayload() {
  return {
    type: "playListPart_v2",
    data: {
      id: "wanting_1794504489460",
      name: "o",
      source: null,
      sourceListId: null,
      locationUpdateTime: null,
      list: [
        {
          id: "wy_2721082429",
          name: "Oasis",
          singer: "Wollu",
          source: "wy",
          interval: "02:14",
          meta: {
            songId: "2721082429",
            albumName: "are you tired?",
            picUrl: "https://example.com/a.jpg",
            albumId: "276807035"
          }
        },
        {
          id: "wy_2637439111",
          name: "我将追随",
          singer: "俏佳人乐团",
          source: "wy",
          interval: "03:06",
          meta: { songId: "2637439111", albumName: "俏佳人2 疯狂迪士科（2）" }
        }
      ]
    }
  };
}

function callApi(request, env = { LXMC_SHARES: new MemoryKv() }) {
  const url = new URL(request.url);
  const rest = url.pathname.replace(/^\/lxmc-api\/?/, "");
  const segments = rest ? rest.split("/").filter(Boolean) : [];
  return handleLxmcRequest(request, url, segments, env);
}

function postRequest(body = JSON.stringify(samplePayload()), headers = {}) {
  return new Request(`${ORIGIN}/lxmc-api/shares`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      ...headers
    },
    body
  });
}

test("生成临时链接并按 TTL 保存，随后可 GET 与 HEAD", async () => {
  const kv = new MemoryKv();
  const before = Date.now();
  const response = await callApi(postRequest(), { LXMC_SHARES: kv });
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.code, 0);
  assert.equal(data.ttl, LXMC_SHARE_TTL_SECONDS);
  assert.match(data.url, /^https:\/\/www\.yeisu\.cn\/lxmc-api\/shares\/[A-Za-z0-9_-]{24}$/);
  assert.match(data.id, /^[A-Za-z0-9_-]{24}$/);
  assert.ok(data.expiresAtMs >= before + LXMC_SHARE_TTL_SECONDS * 1000);
  assert.ok(data.expiresAtMs <= Date.now() + LXMC_SHARE_TTL_SECONDS * 1000);
  assert.equal(data.summary.trackCount, 2);
  assert.equal(kv.puts.length, 1);
  assert.equal(kv.puts[0].key, data.id);
  assert.equal(kv.puts[0].options.expirationTtl, 3600);
  assert.equal(kv.puts[0].options.metadata.expiresAt, data.expiresAtMs);
  assert.deepEqual(JSON.parse(kv.puts[0].value), samplePayload());
  assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(response.headers.get("cache-control"), "no-store");

  const getResponse = await callApi(new Request(data.url, { method: "GET" }), { LXMC_SHARES: kv });
  assert.equal(getResponse.status, 200);
  assert.equal(getResponse.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(getResponse.headers.get("cache-control"), "no-store");
  assert.equal(getResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(getResponse.headers.get("access-control-allow-origin"), "*");
  assert.equal(getResponse.headers.get("x-lxmc-expires-at"), new Date(data.expiresAtMs).toISOString());
  assert.deepEqual(await getResponse.json(), samplePayload());

  const headResponse = await callApi(new Request(data.url, { method: "HEAD" }), { LXMC_SHARES: kv });
  assert.equal(headResponse.status, 200);
  assert.equal(await headResponse.text(), "");
  assert.equal(headResponse.headers.get("content-type"), "application/json; charset=utf-8");
});

test("未绑定 KV 时给出明确的 503 提示", async () => {
  const post = await callApi(postRequest(), {});
  assert.equal(post.status, 503);
  const postData = await post.json();
  assert.match(postData.message, /LXMC_SHARES/);
  const get = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/${"a".repeat(24)}`), {});
  assert.equal(get.status, 503);
  const getData = await get.json();
  assert.match(getData.message, /LXMC_SHARES/);
});

test("校验请求方法、来源、内容类型与 JSON", async () => {
  const kv = new MemoryKv();
  const env = { LXMC_SHARES: kv };
  const getCollection = await callApi(new Request(`${ORIGIN}/lxmc-api/shares`, { method: "GET" }), env);
  assert.equal(getCollection.status, 405);
  assert.equal(getCollection.headers.get("allow"), "POST, OPTIONS");

  const crossOrigin = await callApi(postRequest(undefined, { Origin: "https://evil.example" }), env);
  assert.equal(crossOrigin.status, 403);
  assert.equal(kv.puts.length, 0);

  const wrongType = await callApi(postRequest(undefined, { "Content-Type": "text/plain" }), env);
  assert.equal(wrongType.status, 415);
  assert.equal(kv.puts.length, 0);

  const noOrigin = await callApi(new Request(`${ORIGIN}/lxmc-api/shares`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(samplePayload())
  }), env);
  assert.equal(noOrigin.status, 201);

  const empty = await callApi(postRequest("   "), env);
  assert.equal(empty.status, 400);
  const badJson = await callApi(postRequest("{broken"), env);
  assert.equal(badJson.status, 400);
  const wrongShape = await callApi(postRequest(JSON.stringify({ hello: "world" })), env);
  assert.equal(wrongShape.status, 422);
  assert.match((await wrongShape.json()).message, /不是可导入的洛雪歌单/);
  assert.equal(kv.puts.length, 1);
});

test("超过 8 MB、超过曲目上限时拒绝存储", async () => {
  const kv = new MemoryKv();
  const env = { LXMC_SHARES: kv };
  const huge = {
    type: "playListPart_v2",
    data: {
      name: "huge",
      list: [{ name: "x".repeat(LXMC_MAX_SHARE_BYTES + 64), source: "wy", meta: { songId: "1" } }]
    }
  };
  const tooLarge = await callApi(postRequest(JSON.stringify(huge)), env);
  assert.equal(tooLarge.status, 413);
  assert.equal(kv.puts.length, 0);

  const list = Array.from({ length: LXMC_MAX_SHARE_TRACKS + 1 }, (_, index) => ({
    name: "x",
    source: "wy",
    meta: { songId: String(index + 1) }
  }));
  const tooMany = await callApi(postRequest(JSON.stringify({ type: "playListPart_v2", data: { name: "many", list } })), env);
  assert.equal(tooMany.status, 422);
  assert.match((await tooMany.json()).message, /上限/);
  assert.equal(kv.puts.length, 0);
});

test("不存在的 ID、过期条目与非法路径返回 404", async () => {
  const kv = new MemoryKv();
  const env = { LXMC_SHARES: kv };
  const missing = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/${"a".repeat(24)}`), env);
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).message, /不存在或已过期/);
  const invalid = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/bad`), env);
  assert.equal(invalid.status, 404);

  const id = "expired_share_identifier_1234";
  await kv.put(id, JSON.stringify(samplePayload()), {
    expirationTtl: 3600,
    metadata: { expiresAt: Date.now() - 1000 }
  });
  kv.puts.length = 0;
  const expired = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/${id}`), env);
  assert.equal(expired.status, 404);
  assert.deepEqual(kv.deletes, [id]);
  assert.equal(kv.items.has(id), false);

  const unknown = await callApi(new Request(`${ORIGIN}/lxmc-api/other`), env);
  assert.equal(unknown.status, 404);
  const wrongMethod = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/${id}`, { method: "POST" }), env);
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, OPTIONS");
});

test("OPTIONS 预检按接口返回正确的跨域策略", async () => {
  const collection = await callApi(new Request(`${ORIGIN}/lxmc-api/shares`, {
    method: "OPTIONS",
    headers: { Origin: ORIGIN }
  }));
  assert.equal(collection.status, 204);
  assert.equal(collection.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(collection.headers.get("access-control-allow-methods"), /POST/);
  const item = await callApi(new Request(`${ORIGIN}/lxmc-api/shares/${"a".repeat(24)}`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example" }
  }));
  assert.equal(item.status, 204);
  assert.equal(item.headers.get("access-control-allow-origin"), "*");
  assert.match(item.headers.get("access-control-allow-methods"), /GET/);
  assert.match(item.headers.get("access-control-allow-methods"), /HEAD/);
});

test("Worker 入口路由到临时链接接口并保留静态资源与旧接口", async () => {
  const kv = new MemoryKv();
  const assetPaths = [];
  const env = {
    LXMC_SHARES: kv,
    ASSETS: {
      fetch: async request => {
        assetPaths.push(new URL(request.url).pathname);
        return new Response("asset", { status: 200 });
      }
    }
  };
  const created = await worker.fetch(postRequest(), env);
  assert.equal(created.status, 201);
  const data = await created.json();
  const fetched = await worker.fetch(new Request(data.url), env);
  assert.equal(fetched.status, 200);
  assert.deepEqual(await fetched.json(), samplePayload());
  const page = await worker.fetch(new Request(`${ORIGIN}/lxmc.html`), env);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "asset");
  assert.deepEqual(assetPaths, ["/lxmc.html"]);
  const preflight = await worker.fetch(new Request(`${ORIGIN}/bilibili-api/x/test`, {
    method: "OPTIONS",
    headers: { Origin: ORIGIN }
  }), env);
  assert.equal(preflight.status, 204);
});

test("Pages Function 包装器同样可处理请求", async () => {
  const wrapperPath = fileURLToPath(new URL("../functions/lxmc-api/[[path]].js", import.meta.url));
  const mod = await import(pathToFileURL(wrapperPath).href);
  const kv = new MemoryKv();
  const response = await mod.onRequest({
    request: postRequest(),
    params: { path: ["shares"] },
    env: { LXMC_SHARES: kv }
  });
  assert.equal(response.status, 201);
  assert.equal(kv.puts.length, 1);
});
