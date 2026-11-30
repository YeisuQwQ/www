import { BiliClient, BILI_CONFIG, parseVideoId, resolveShortLink, qualityName, formatDuration, formatCount, formatSize } from "./bilibili-client.js";

const $ = sel => document.querySelector(sel);

const $$ = sel => Array.from(document.querySelectorAll(sel));

const STORAGE_KEY = "bili_dl_proxy";

const STORAGE_STREAM_KEY = "bili_dl_stream_proxy";

// 早期版本的默认代理是站内相对路径，会打到 Cloudflare 出口并被 B站 判定为数据中心（-412）。
// 若浏览器里残留了这个旧值，自动迁移到当前默认代理。
if (localStorage.getItem(STORAGE_KEY) === "/bilibili-api") {
  localStorage.removeItem(STORAGE_KEY);
}

const state = {
  client: new BiliClient({
    proxy: localStorage.getItem(STORAGE_KEY) || BILI_CONFIG.defaultProxy,
    streamProxy: localStorage.getItem(STORAGE_STREAM_KEY) || BILI_CONFIG.defaultStreamProxy
  }),
  video: null,
  currentPage: null,
  playInfo: null,
  downloading: false,
  cancelRequested: false,
  controller: null
};

let snackbarTimer = null;

function toast(message) {
  const el = $("#snackbar");
  $("#snackbar-text").textContent = message;
  el.classList.add("show");
  clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => el.classList.remove("show"), 4600);
}

const AMP = String.fromCharCode(38);

const ENTITIES = {
  "&": AMP + "#38;",
  "<": AMP + "#60;",
  ">": AMP + "#62;",
  '"': AMP + "#34;",
  "'": AMP + "#39;"
};

const escapeHtml = str => String(str).replace(/[&<>"']/g, c => ENTITIES[c]);

function describeError(err) {
  const msg = String(err && err.message || err || "未知错误");
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return "网络请求失败：可能是接口代理未部署、域名不可达或被拦截";
  }
  return msg;
}

function openSettings() {
  $("#proxy-input").value = state.client.proxy;
  $("#stream-input").value = state.client.streamProxy;
  $("#settings-dialog").open = true;
}

async function testProxy() {
  const value = ($("#proxy-input").value || "").trim();
  const status = $("#proxy-status");
  status.textContent = "检测中…";
  status.style.color = "#aebbb0";
  const testClient = new BiliClient({
    proxy: value || BILI_CONFIG.defaultProxy
  });
  const result = await testClient.checkProxy();
  status.textContent = result.message;
  status.style.color = result.ok ? "#7dd58a" : "#ffb4ab";
  return result.ok;
}

function saveProxy() {
  const proxy = ($("#proxy-input").value || "").trim() || BILI_CONFIG.defaultProxy;
  const streamProxy = ($("#stream-input").value || "").trim() || BILI_CONFIG.defaultStreamProxy;
  localStorage.setItem(STORAGE_KEY, proxy);
  localStorage.setItem(STORAGE_STREAM_KEY, streamProxy);
  state.client.setProxy(proxy);
  state.client.setStreamProxy(streamProxy);
  $("#settings-dialog").open = false;
  toast(`已保存：接口=${proxy}，流=${streamProxy}`);
}

async function doParse() {
  const input = $("#url-input").value;
  let id = parseVideoId(input);
  if (!id) {
    toast("请输入正确的 B站链接或 BV 号 / av 号");
    return;
  }
  const btn = $("#parse-btn");
  btn.disabled = true;
  $("#result-area").innerHTML = '<div class="state-box"><mdui-circular-progress></mdui-circular-progress><p>解析中…</p></div>';
  $("#detail-panel").hidden = true;

  if (id.type === "short") {
    try {
      const location = await resolveShortLink(id);
      id = parseVideoId(location);
      if (!id || id.type === "short") {
        throw new Error("短链指向的地址无法识别");
      }
    } catch (err) {
      console.error(err);
      $("#result-area").innerHTML = `<div class="state-box error"><p>短链解析失败：${escapeHtml(describeError(err))}</p></div>`;
      btn.disabled = false;
      return;
    }
  }

  try {
    const video = await state.client.getVideoInfo(id);
    state.video = video;
    state.currentPage = video.pages[0] || {
      cid: video.cid,
      page: 1,
      part: video.title,
      duration: video.duration
    };
    state.playInfo = null;
    renderVideo(video);
    loadQuality();
  } catch (err) {
    console.error(err);
    $("#result-area").innerHTML = `<div class="state-box error"><p>解析失败：${escapeHtml(describeError(err))}</p>\n       <mdui-button variant="tonal" id="open-settings-2">接口设置</mdui-button></div>`;
    const b = $("#open-settings-2");
    if (b) b.addEventListener("click", openSettings);
  } finally {
    btn.disabled = false;
  }
}

function renderVideo(video) {
  $("#result-area").innerHTML = "";
  const panel = $("#detail-panel");
  panel.hidden = false;
  const cover = $("#video-cover");
  cover.style.visibility = "";
  cover.referrerPolicy = "no-referrer";
  cover.onerror = () => {
    cover.style.visibility = "hidden";
  };
  cover.src = video.cover;
  $("#cover-btn").disabled = !video.cover;
  $("#video-title").textContent = video.title;
  $("#video-bvid").textContent = video.bvid;
  $("#video-owner").textContent = video.owner.name || "未知 UP 主";
  $("#video-meta").textContent = `时长 ${formatDuration(video.duration)} · ${formatCount(video.stat.view)} 播放 · ` + `${formatCount(video.stat.like)} 点赞 · ${formatCount(video.stat.coin)} 投币`;
  $("#video-desc").textContent = video.desc || "暂无简介";
  const pageBlock = $("#page-block");
  if (video.pages.length > 1) {
    pageBlock.hidden = false;
    $("#page-list").innerHTML = video.pages.map((p, i) => `\n      <label class="page-item ${i === 0 ? "active" : ""}" data-cid="${p.cid}">\n        <input type="radio" name="page" value="${p.cid}" ${i === 0 ? "checked" : ""}>\n        <span class="page-index">P${p.page}</span>\n        <span class="page-name" title="${escapeHtml(p.part)}">${escapeHtml(p.part)}</span>\n        <span class="page-dur">${formatDuration(p.duration)}</span>\n      </label>`).join("");
    $$("#page-list .page-item").forEach(el => {
      el.addEventListener("click", () => {
        $$("#page-list .page-item").forEach(x => x.classList.remove("active"));
        el.classList.add("active");
        const p = video.pages.find(x => x.cid === el.dataset.cid);
        if (p) {
          state.currentPage = p;
          state.playInfo = null;
          $("#quality-select").innerHTML = '<option value="">解析中…</option>';
          $("#download-btn").disabled = true;
          $("#info-line").textContent = "";
          loadQuality();
        }
      });
    });
  } else {
    pageBlock.hidden = true;
  }
  $("#quality-select").innerHTML = '<option value="">解析中…</option>';
  $("#download-btn").disabled = true;
  $("#info-line").textContent = "";
  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

async function loadQuality() {
  const video = state.video;
  const page = state.currentPage;
  if (!video || !page) return;
  const wantBvid = video.bvid;
  const wantCid = page.cid;
  $("#quality-select").innerHTML = '<option value="">获取中…</option>';
  try {
    const play = await state.client.getPlayUrl({
      bvid: wantBvid,
      cid: wantCid,
      qn: 64
    });
    // 期间用户可能已切换视频或分P，丢弃过期结果
    if (!state.video || state.video.bvid !== wantBvid || !state.currentPage || state.currentPage.cid !== wantCid) return;
    state.playInfo = play;
    const list = play.acceptQuality && play.acceptQuality.length ? play.acceptQuality : [ play.quality ];
    const sorted = [ ...new Set(list) ].sort((a, b) => b - a);
    $("#quality-select").innerHTML = sorted.map(q => `<option value="${q}" ${q === play.quality ? "selected" : ""}>${qualityName(q)}</option>`).join("");
    let info;
    if (play.mode === "mp4") {
      info = `单文件 MP4 · 约 ${formatSize(play.size)}` + (play.segments.length > 1 ? ` · 分 ${play.segments.length} 段` : "");
    } else {
      info = "该视频仅有 DASH 流（音视频分离），将分别下载视频轨与音频轨，需自行合并";
    }
    if (play.corsFriendly === false) {
      info += " · 当前 CDN 节点不支持跨域，将经代理下载";
    }
    $("#info-line").textContent = info;
    $("#download-btn").disabled = false;
  } catch (err) {
    console.error(err);
    $("#quality-select").innerHTML = '<option value="">获取失败</option>';
    toast(`获取清晰度失败：${describeError(err)}`);
  }
}

function buildCandidates(seg, preferProxy = false) {
  const direct = [ seg.url, ...seg.backup || [] ].filter(Boolean);
  const proxied = direct.map(u => state.client.proxyStreamUrl(u)).filter(Boolean);
  return preferProxy ? [ ...proxied, ...direct ] : [ ...direct, ...proxied ];
}

async function downloadWithProgress(urls, onProgress, signal) {
  const candidates = (Array.isArray(urls) ? urls : [ urls ]).filter(Boolean);
  let lastError = null;
  for (const url of candidates) {
    try {
      return await downloadSingle(url, onProgress, signal);
    } catch (err) {
      if (err.name === "AbortError") throw err;
      lastError = err;
      console.warn("该地址下载失败，尝试下一个", String(url).slice(0, 90), err.message);
    }
  }
  throw lastError || new Error("没有可用的视频流地址");
}

async function downloadSingle(url, onProgress, signal) {
  const resp = await fetch(url, {
    signal,
    credentials: "omit",
    mode: "cors"
  });
  if (!resp.ok) {
    throw new Error(`视频流返回 HTTP ${resp.status}（可能是防盗链或链接已过期，请重新获取清晰度）`);
  }
  const total = Number(resp.headers.get("content-length") || 0);
  if (!resp.body) {
    const buf = await resp.arrayBuffer();
    onProgress(buf.byteLength, buf.byteLength);
    return new Blob([ buf ], {
      type: "video/mp4"
    });
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(received, total);
  }
  if (received === 0) throw new Error("视频流返回了空数据");
  return new Blob(chunks, {
    type: resp.headers.get("content-type") || "video/mp4"
  });
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
}

function safeFileName(name, max = 80) {
  let s = String(name || "").replace(/[\\/:*?"<>|\r\n\t]/g, "_").trim();
  if (s.length > max) s = s.slice(0, max);
  return s || "bilibili-video";
}

async function downloadCover() {
  const video = state.video;
  if (!video || !video.cover) return;
  const url = video.cover;
  const btn = $("#cover-btn");
  btn.disabled = true;
  try {
    let blob = null;
    try {
      const r = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer"
      });
      if (r.ok) blob = await r.blob();
    } catch {}
    if (!blob || blob.size === 0) {
      const proxied = state.client.proxyStreamUrl(url);
      const r2 = await fetch(proxied);
      if (!r2.ok) throw new Error(`封面获取失败（HTTP ${r2.status}）`);
      blob = await r2.blob();
    }
    const m = /\.(jpg|jpeg|png|webp|gif)$/i.exec(new URL(url).pathname);
    const ext = m ? m[1].toLowerCase() : "jpg";
    saveBlob(blob, `${safeFileName(video.title, 70)}_封面.${ext}`);
    toast(`封面已下载：${formatSize(blob.size)}`);
  } catch (err) {
    console.error(err);
    toast(`封面下载失败：${describeError(err)}`);
  } finally {
    btn.disabled = !state.video || !state.video.cover;
  }
}

async function startDownload() {
  if (state.downloading) return;
  const video = state.video;
  const page = state.currentPage;
  if (!video || !page) return;
  const qn = Number($("#quality-select").value) || 64;
  state.downloading = true;
  state.cancelRequested = false;
  const controller = new AbortController;
  state.controller = controller;
  $("#download-btn").disabled = true;
  $("#cancel-btn").hidden = false;
  $("#progress-wrap").hidden = false;
  $("#progress-bar").value = 0;
  $("#progress-text").textContent = "准备中…";
  const setProgress = (received, total) => {
    const bar = $("#progress-bar");
    if (total > 0) bar.value = Math.min(1, received / total);
    $("#progress-text").textContent = total > 0 ? `${formatSize(received)} / ${formatSize(total)}（${(received / total * 100).toFixed(1)}%）` : `已下载 ${formatSize(received)}`;
  };
  try {
    let play = state.playInfo;
    if (!play || play.quality !== qn) {
      play = await state.client.getPlayUrl({
        bvid: video.bvid,
        cid: page.cid,
        qn
      });
      state.playInfo = play;
    }
    const baseName = safeFileName(`${video.title}${video.pages.length > 1 ? `_P${page.page}` : ""}`, 70);
    const suffix = video.pages.length > 1 ? `_P${page.page}` : "";
    const preferProxy = play.corsFriendly === false;
    if (play.mode === "mp4") {
      if (play.segments.length === 1) {
        const seg = play.segments[0];
        const blob = await downloadWithProgress(buildCandidates(seg, preferProxy), setProgress, controller.signal);
        saveBlob(blob, `${baseName}_${qualityName(play.quality).split(" ")[0]}.mp4`);
        toast(`下载完成：${formatSize(blob.size)}`);
      } else {
        for (const seg of play.segments) {
          if (state.cancelRequested) break;
          $("#progress-text").textContent = `下载第 ${seg.order}/${play.segments.length} 段…`;
          const blob = await downloadWithProgress(buildCandidates(seg, preferProxy), setProgress, controller.signal);
          saveBlob(blob, `${baseName}${suffix}_part${seg.order}.mp4`);
        }
        toast("分段视频已全部下载");
      }
    } else {
      const seg = play.segments[0];
      $("#progress-text").textContent = "下载视频轨…";
      const videoBlob = await downloadWithProgress(buildCandidates(seg, preferProxy), setProgress, controller.signal);
      saveBlob(videoBlob, `${baseName}${suffix}_video.mp4`);
      if (play.audio && !state.cancelRequested) {
        $("#progress-bar").value = 0;
        $("#progress-text").textContent = "下载音频轨…";
        const audioSeg = {
          url: play.audio.url,
          backup: play.audio.backup || []
        };
        const audioBlob = await downloadWithProgress(buildCandidates(audioSeg, preferProxy), setProgress, controller.signal);
        saveBlob(audioBlob, `${baseName}${suffix}_audio.m4a`);
      }
      toast("已下载音视频轨，可用 ffmpeg 合并：ffmpeg -i video.mp4 -i audio.m4a -c copy out.mp4");
    }
    if (state.cancelRequested) toast("已取消下载");
  } catch (err) {
    if (err.name === "AbortError") {
      toast("已取消下载");
    } else {
      console.error(err);
      toast(`下载失败：${describeError(err)}`);
    }
  } finally {
    state.downloading = false;
    state.controller = null;
    $("#cancel-btn").hidden = true;
    $("#progress-wrap").hidden = true;
    $("#download-btn").disabled = false;
  }
}

function bindEvents() {
  $("#parse-form").addEventListener("submit", e => {
    e.preventDefault();
    doParse();
  });
  $("#parse-btn").addEventListener("click", e => {
    e.preventDefault();
    doParse();
  });
  $("#download-btn").addEventListener("click", startDownload);
  $("#cover-btn").addEventListener("click", downloadCover);
  $("#cancel-btn").addEventListener("click", () => {
    state.cancelRequested = true;
    if (state.controller) state.controller.abort();
  });
  $("#settings-btn").addEventListener("click", openSettings);
  $("#proxy-test-btn").addEventListener("click", testProxy);
  $("#proxy-save-btn").addEventListener("click", saveProxy);
  $("#quality-select").addEventListener("change", () => {
    $("#info-line").textContent = "清晰度已变更，下载时会重新获取地址";
  });
}

function main() {
  bindEvents();
}

main();
