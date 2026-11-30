import { md5hex, decodeJmResponse } from "./jm-crypto.js";

export const JM_CONFIG = {
  apiDomains: [ "www.cdnhjk.net", "www.cdngwc.cc", "www.cdngwc.net", "www.cdngwc.club" ],
  imageDomains: [ "cdn-msp.jmapiproxy1.cc", "cdn-msp.jmapiproxy2.cc", "cdn-msp2.jmapiproxy2.cc", "cdn-msp3.jmapiproxy2.cc", "cdn-msp.jmapinodeudzn.net", "cdn-msp3.jmapinodeudzn.net" ],
  tokenSecret: "185Hcomic3PAPP7R",
  scrambleSecret: "18comicAPPContent",
  dataSecret: "185Hcomic3PAPP7R",
  appVersion: "2.1.13",
  userAgent: "Mozilla/5.0 (Linux; Android 9; V1938CT Build/PQ3A.190705.11211812; wv) " + "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/91.0.4472.114 Safari/537.36",
  scramble220980: 220980,
  scramble268850: 268850,
  scramble421926: 421926
};

const nowSeconds = () => String(Math.floor(Date.now() / 1e3));

export class JmClient {
  constructor(options = {}) {
    this.domains = options.domains?.length ? options.domains.slice() : JM_CONFIG.apiDomains.slice();
    this.imageDomains = options.imageDomains?.length ? options.imageDomains.slice() : JM_CONFIG.imageDomains.slice();
    this.domain = null;
    this.imgHost = null;
    this.appVersion = JM_CONFIG.appVersion;
    this.failCount = new Map;
    this.imageFailCount = new Map;
    this.scrambleCache = new Map;
    this.scrambleEndpointOk = null;
    this.initialized = false;
  }
  buildHeaders(ts, secret = JM_CONFIG.tokenSecret, extra = {}) {
    return {
      token: md5hex(`${ts}${secret}`),
      tokenparam: `${ts},${this.appVersion}`,
      accept: "application/json, text/plain, */*",
      ...extra
    };
  }
  pickDomain(candidates, counter = this.failCount) {
    let best = candidates[0];
    let bestCount = Infinity;
    for (const d of candidates) {
      const c = counter.get(d) || 0;
      if (c < bestCount) {
        best = d;
        bestCount = c;
      }
    }
    return best;
  }
  async request(path, params = {}, opts = {}) {
    const secret = opts.secret || JM_CONFIG.tokenSecret;
    const method = opts.method || "GET";
    const candidates = this.domain ? [ this.domain, ...this.domains.filter(d => d !== this.domain) ] : this.domains;
    let lastError = null;
    for (const domain of candidates) {
      const ts = nowSeconds();
      const url = `https://${domain}${path}?${new URLSearchParams(params).toString()}`;
      try {
        const resp = await fetch(url, {
          method,
          headers: this.buildHeaders(ts, secret),
          mode: "cors",
          credentials: "omit",
          cache: "no-store"
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const text = await resp.text();
        this.domain = domain;
        this.failCount.delete(domain);
        if (opts.raw) return text;
        return decodeJmResponse(text, ts, JM_CONFIG.dataSecret);
      } catch (err) {
        lastError = err;
        this.failCount.set(domain, (this.failCount.get(domain) || 0) + 1);
      }
    }
    const reason = lastError ? lastError.message : "未知原因";
    throw new Error(`禁漫接口请求失败（已尝试 ${candidates.length} 个域名）：${reason}`);
  }
  async init() {
    if (this.initialized) return this;
    const data = await this.request("/setting");
    if (data && data.img_host) {
      const host = this.normalizeHost(data.img_host);
      if (host && !this.imageDomains.includes(host)) {
        this.imageDomains.unshift(host);
      }
      this.imgHost = host;
    }
    if (data && data.jm3_version) {
      const v = String(data.jm3_version);
      if (this.compareVersion(v, this.appVersion) > 0) this.appVersion = v;
    }
    this.initialized = true;
    return this;
  }
  normalizeHost(host) {
    if (!host) return null;
    return String(host).replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim();
  }
  compareVersion(a, b) {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = pa[i] || 0;
      const vb = pb[i] || 0;
      if (va > vb) return 1;
      if (va < vb) return -1;
    }
    return 0;
  }
  async search(keyword, page = 1) {
    const data = await this.request("/search", {
      main_tag: 0,
      search_query: keyword,
      page,
      o: "mr",
      t: "a"
    });
    if (!data) return {
      content: [],
      total: 0,
      redirectAid: null
    };
    return {
      content: Array.isArray(data.content) ? data.content : [],
      total: Number(data.total || 0),
      redirectAid: data.redirect_aid ? String(data.redirect_aid) : null
    };
  }
  async getAlbum(albumId) {
    const data = await this.request("/album", {
      id: String(albumId)
    });
    if (!data || !data.name) {
      throw new Error(`本子 ${albumId} 不存在或已被删除`);
    }
    return this.normalizeAlbum(data);
  }
  async getChapter(photoId) {
    const data = await this.request("/chapter", {
      id: String(photoId)
    });
    if (!data || !data.name) {
      throw new Error(`章节 ${photoId} 不存在或已被删除`);
    }
    return this.normalizeChapter(data);
  }
  async getScrambleId(photoId) {
    const cacheKey = String(photoId);
    if (this.scrambleCache.has(cacheKey)) {
      return this.scrambleCache.get(cacheKey);
    }
    let result = null;
    if (this.scrambleEndpointOk !== false) {
      try {
        const ts = nowSeconds();
        const domain = this.pickDomain(this.domains);
        const url = `https://${domain}/chapter_view_template` + `?id=${encodeURIComponent(photoId)}&mode=vertical&page=0&app_img_shunt=1&express=off&v=${ts}`;
        const resp = await fetch(url, {
          headers: this.buildHeaders(ts, JM_CONFIG.scrambleSecret),
          mode: "cors",
          credentials: "omit",
          cache: "no-store"
        });
        if (resp.ok) {
          const text = await resp.text();
          const match = text.match(/var scramble_id = (\d+);/);
          if (match) {
            this.scrambleEndpointOk = true;
            result = match[1];
          }
        }
      } catch {
        this.scrambleEndpointOk = false;
      }
    }
    if (result === null) {
      result = String(JM_CONFIG.scramble220980);
      this.scrambleEndpointOk = false;
    }
    this.scrambleCache.set(cacheKey, result);
    return result;
  }
  normalizeAlbum(data) {
    const series = Array.isArray(data.series) ? data.series : [];
    return {
      id: String(data.id),
      name: String(data.name || "").trim(),
      author: Array.isArray(data.author) ? data.author.join(" / ") : String(data.author || ""),
      description: String(data.description || ""),
      tags: Array.isArray(data.tags) ? data.tags : [],
      likes: String(data.likes || "0"),
      views: String(data.total_views || "0"),
      totalPhotos: Number(data.total_photos || 0),
      seriesId: String(data.series_id || "0"),
      pubDate: data.addtime ? new Date(Number(data.addtime) * 1e3).toISOString().slice(0, 10) : "",
      episodes: series.map(s => ({
        id: String(s.id),
        name: String(s.name || ""),
        sort: Number(s.sort || 0)
      }))
    };
  }
  normalizeChapter(data) {
    return {
      id: String(data.id),
      name: String(data.name || "").trim(),
      seriesId: String(data.series_id || "0"),
      tags: Array.isArray(data.tags) ? data.tags : String(data.tags || "").split(" ").filter(Boolean),
      images: Array.isArray(data.images) ? data.images.slice() : [],
      sort: Number(data.sort || 0)
    };
  }
  getCoverCandidates(albumId) {
    const hosts = [];
    if (this.imgHost) hosts.push(this.imgHost);
    for (const h of this.imageDomains) {
      if (!hosts.includes(h)) hosts.push(h);
    }
    return hosts.map(h => `https://${h}/media/albums/${albumId}.jpg`);
  }
  getCoverUrl(albumId) {
    return this.getCoverCandidates(albumId)[0];
  }
  async downloadImage(photoId, fileName) {
    const candidates = [ ...this.imageDomains ];
    const path = `/media/photos/${photoId}/${fileName}`;
    let lastError = null;
    for (const host of candidates) {
      const url = `https://${host}${path}`;
      try {
        const resp = await fetch(url, {
          headers: {
            accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"
          },
          mode: "cors",
          credentials: "omit"
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (!blob.size) throw new Error("空响应");
        this.imageFailCount.delete(host);
        return {
          blob,
          url
        };
      } catch (err) {
        lastError = err;
        this.imageFailCount.set(host, (this.imageFailCount.get(host) || 0) + 1);
      }
    }
    throw new Error(`图片下载失败：${lastError ? lastError.message : "所有图床均不可用"}`);
  }
}

export function getScrambleNum(scrambleId, aid, fileName) {
  const s = parseInt(String(scrambleId), 10);
  const a = parseInt(String(aid), 10);
  if (Number.isNaN(s) || Number.isNaN(a)) return 0;
  if (a < s) return 0;
  if (a < JM_CONFIG.scramble268850) return 10;
  const x = a < JM_CONFIG.scramble421926 ? 10 : 8;
  const hex = md5hex(`${a}${fileName}`);
  const last = hex.charCodeAt(hex.length - 1);
  return last % x * 2 + 2;
}
