export const BILI_CONFIG = {
  defaultProxy: "https://bili.yeisu.cn/bilibili-api",
  defaultStreamProxy: "/bilibili-stream",
  apiHost: "api.bilibili.com",
  timeout: 2e4,
  playUrlAttempts: 5
};

export function isCorsFriendlyHost(host) {
  const h = String(host || "").toLowerCase();
  return h.startsWith("cn-") || h.startsWith("cdn-") || h.startsWith("b0-");
}

export const QUALITY_NAMES = {
  6: "240P 极速",
  16: "360P 流畅",
  32: "480P 清晰",
  64: "720P 高清",
  74: "720P60 高帧率",
  80: "1080P 高清",
  100: "智能修复",
  112: "1080P+ 高码率",
  116: "1080P60 高帧率",
  120: "4K 超清",
  125: "HDR 真彩色",
  126: "杜比视界",
  127: "8K 超高清",
  129: "HDR Vivid"
};

export const AUDIO_NAMES = {
  30216: "64K",
  30232: "132K",
  30280: "192K",
  30250: "杜比全景声",
  30251: "Hi-Res 无损"
};

export function qualityName(qn) {
  return QUALITY_NAMES[qn] || `清晰度 ${qn}`;
}

const SHORT_RESOLVE_BASE = "https://bili.yeisu.cn/bili-resolve";

export async function resolveShortLink(short) {
  const url = `${SHORT_RESOLVE_BASE}/${short.host}/${short.code}`;
  let resp;
  try {
    resp = await fetch(url, { headers: { accept: "application/json" } });
  } catch (err) {
    throw new Error("短链解析服务不可用，请手动打开短链后复制完整地址");
  }
  if (!resp.ok) throw new Error(`短链解析失败（HTTP ${resp.status}）`);
  let json;
  try {
    json = await resp.json();
  } catch {
    throw new Error("短链解析服务返回异常");
  }
  if (!json || !json.location) throw new Error("短链没有返回跳转地址");
  return json.location;
}

export function parseVideoId(input) {
  if (!input) return null;
  const text = String(input).trim();
  const short = /(?:https?:\/\/)?(b23\.tv|bili2233\.cn|bili\.link)\/([A-Za-z0-9_-]+)/i.exec(text);
  if (short) {
    const host = short[1].toLowerCase();
    const code = short[2];
    return {
      type: "short",
      host,
      code,
      url: `https://${host}/${code}`
    };
  }
  const bv = /BV([0-9A-Za-z]{10})/i.exec(text);
  if (bv) return {
    type: "bvid",
    value: `BV${bv[1]}`
  };
  const av = /\bav(\d+)\b/i.exec(text);
  if (av) return {
    type: "avid",
    value: av[1]
  };
  if (/^\d+$/.test(text)) return {
    type: "avid",
    value: text
  };
  return null;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const sec = s % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 1e8) return `${(num / 1e8).toFixed(1)}亿`;
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}万`;
  return String(num);
}

export function formatSize(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

export class BiliClient {
  constructor(opts = {}) {
    this.proxy = (opts.proxy || BILI_CONFIG.defaultProxy).replace(/\/+$/, "");
    this.streamProxy = (opts.streamProxy || BILI_CONFIG.defaultStreamProxy).replace(/\/+$/, "");
  }
  setProxy(proxy) {
    this.proxy = String(proxy || BILI_CONFIG.defaultProxy).replace(/\/+$/, "");
  }
  setStreamProxy(streamProxy) {
    this.streamProxy = String(streamProxy || BILI_CONFIG.defaultStreamProxy).replace(/\/+$/, "");
  }
  proxyStreamUrl(url) {
    if (!this.streamProxy) return null;
    return `${this.streamProxy}?url=${encodeURIComponent(url)}`;
  }
  buildUrl(path, params = {}) {
    const qs = new URLSearchParams(params).toString();
    return `${this.proxy}${path}${qs ? `?${qs}` : ""}`;
  }
  async request(path, params = {}, init = {}) {
    const url = this.buildUrl(path, params);
    let resp;
    try {
      resp = await fetch(url, {
        method: "GET",
        ...init,
        headers: {
          accept: "application/json",
          ...init.headers || {}
        }
      });
    } catch (err) {
      throw new Error(`无法连接接口代理（${this.proxy}）。` + "请先按 bilibili-proxy.md 部署反向代理，或在页面「接口设置」里填写可用的代理地址。");
    }
    if (resp.status === 404) {
      throw new Error(`接口代理返回 404（${this.proxy}）。请确认反向代理已部署，且路径前缀填写正确。`);
    }
    if (!resp.ok) {
      throw new Error(`接口代理返回 HTTP ${resp.status}`);
    }
    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("接口返回的不是 JSON，多半是代理未正确转发到 api.bilibili.com");
    }
    if (json.code !== 0) {
      throw new Error(describeBiliCode(json.code, json.message));
    }
    return json.data;
  }
  async getVideoInfo(id) {
    const params = id.type === "avid" ? {
      aid: id.value
    } : {
      bvid: id.value
    };
    const data = await this.request("/x/web-interface/view", params);
    return {
      bvid: data.bvid,
      avid: String(data.aid),
      title: data.title,
      cover: (data.pic || "").replace(/^http:/, "https:"),
      desc: data.desc || "",
      duration: data.duration,
      pubdate: data.pubdate,
      owner: {
        mid: String(data.owner?.mid || ""),
        name: data.owner?.name || "",
        face: data.owner?.face || ""
      },
      stat: {
        view: data.stat?.view || 0,
        danmaku: data.stat?.danmaku || 0,
        reply: data.stat?.reply || 0,
        favorite: data.stat?.favorite || 0,
        coin: data.stat?.coin || 0,
        like: data.stat?.like || 0,
        share: data.stat?.share || 0
      },
      pages: (data.pages || []).map(p => ({
        cid: String(p.cid),
        page: p.page,
        part: p.part || `P${p.page}`,
        duration: p.duration
      })),
      cid: String(data.cid)
    };
  }
  async getPlayUrl({bvid, cid, qn = 64}) {
    let fallback = null;
    const attempts = Math.max(1, BILI_CONFIG.playUrlAttempts);
    for (let i = 0; i < attempts; i++) {
      const result = await this.requestPlayUrlOnce({
        bvid,
        cid,
        qn
      });
      const firstUrl = result.mode === "mp4" ? result.segments[0]?.url : result.segments[0]?.url;
      const host = firstUrl ? safeHost(firstUrl) : "";
      if (isCorsFriendlyHost(host)) {
        result.corsFriendly = true;
        return result;
      }
      result.corsFriendly = false;
      fallback = result;
      if (i < attempts - 1) {
        await new Promise(r => setTimeout(r, 600 + Math.random() * 600));
      }
    }
    return fallback;
  }
  async requestPlayUrlOnce({bvid, cid, qn}) {
    const mp4 = await this.request("/x/player/playurl", {
      bvid,
      cid,
      qn,
      fnval: 1,
      fnver: 0,
      fourk: 0,
      platform: "html5",
      high_quality: 1
    });
    const durl = mp4?.durl;
    if (Array.isArray(durl) && durl.length > 0) {
      return {
        mode: "mp4",
        quality: mp4.quality,
        acceptQuality: mp4.accept_quality || [],
        segments: durl.map((d, i) => ({
          order: i + 1,
          url: d.url,
          backup: d.backup_url || [],
          size: d.size || 0
        })),
        size: durl.reduce((sum, d) => sum + (d.size || 0), 0)
      };
    }
    const dashResp = await this.request("/x/player/playurl", {
      bvid,
      cid,
      qn: 80,
      fnval: 4048,
      fnver: 0,
      fourk: 1
    });
    const dash = dashResp?.dash;
    if (!dash || !dash.video?.length) {
      throw new Error("该视频没有取到可用的流地址（可能是付费、地区限制或需要登录）");
    }
    const video = dash.video[0];
    const audio = (dash.audio || [])[0];
    return {
      mode: "dash",
      quality: video.id,
      acceptQuality: dashResp.accept_quality || [],
      segments: [ {
        order: 1,
        url: video.baseUrl,
        backup: video.backupUrl || [],
        size: 0
      } ],
      audio: audio ? {
        url: audio.baseUrl,
        backup: audio.backupUrl || [],
        id: audio.id
      } : null,
      size: 0
    };
  }
  async checkProxy() {
    try {
      const data = await this.request("/x/web-interface/view", {
        bvid: "BV1GJ411x7h7"
      });
      return {
        ok: true,
        message: `代理可用，已连通 api.bilibili.com（测试稿件：${data.title}）`
      };
    } catch (err) {
      return {
        ok: false,
        message: err.message
      };
    }
  }
}

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export function describeBiliCode(code, message) {
  const map = {
    "-400": "请求参数错误",
    "-403": "权限不足，可能被风控拦截",
    "-404": "视频不存在",
    "-412": "请求被 B站 风控拦截：该出口 IP 被判定为数据中心。" + "Cloudflare Workers 的出口网段已被 B站 封禁，" + "请把「接口代理」指向非 Cloudflare 的主机（见 bilibili-proxy.md）",
    62002: "稿件不可见（可能已删除或仅作者可见）",
    62004: "稿件正在审核中",
    62012: "仅 UP 主自己可见",
    "-10403": "该视频仅限大会员观看",
    87007: "充电专属视频暂不支持下载",
    87008: "充电专属视频暂不支持下载"
  };
  const tip = map[code] || map[String(code)];
  return tip ? `${tip}（code=${code}${message ? `，${message}` : ""}）` : `接口返回错误 code=${code}：${message || "未知错误"}`;
}
