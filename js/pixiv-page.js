import { ZipWriter, saveBlob } from "./jm-zip.js";

const PQ_BASE = "https://bili.yeisu.cn/pxiv";
const DOWNLOAD_BASE = "/pixiv-download";
const $ = sel => document.querySelector(sel);
const state = {
  illust: null,
  pid: null,
  quality: "m",
  originalUrls: [],
  zipping: false,
  zipCancel: false,
  zipController: null
};
let snackbarTimer = null;
function toast(msg) {
  $("#snackbar-text").textContent = msg;
  $("#snackbar").classList.add("show");
  clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => $("#snackbar").classList.remove("show"), 4200);
}
const AMP = String.fromCharCode(38);
const ENT = {
  [AMP]: AMP + "#38;",
  "<": AMP + "#60;",
  ">": AMP + "#62;",
  '"': AMP + "#34;",
  "'": AMP + "#39;"
};
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ENT[c]);

function parseId(input, pattern) {
  if (!input) return null;
  const text = String(input).trim();
  const m = text.match(pattern);
  if (m) return m[1];
  return null;
}
const parsePid = input => parseId(input, /(?:artworks\/|illust_id=|id=|\/)(\d{3,})/i) || (/^\d{3,}$/.test(String(input).trim()) ? String(input).trim() : null);
const parseUid = input => parseId(input, /users\/(\d+)/i) || (/^\d+$/.test(String(input).trim()) ? String(input).trim() : null);

function imageUrl(pid, index, quality) {
  return `${PQ_BASE}/pid/${pid}_${index}_${quality}`;
}

function downloadUrl(rawUrl) {
  return `${DOWNLOAD_BASE}?url=${encodeURIComponent(rawUrl)}`;
}

function originalUrlFor(illust, index) {
  const pages = Array.isArray(illust.meta_pages) ? illust.meta_pages : [];
  const page = pages[index];
  if (page?.image_urls?.original) return page.image_urls.original;
  if (index === 0) {
    if (illust.meta_single_page?.original_image_url) return illust.meta_single_page.original_image_url;
    if (illust.image_urls?.original) return illust.image_urls.original;
    if (illust.image_urls?.large) return illust.image_urls.large;
  }
  if (page?.image_urls?.large) return page.image_urls.large;
  return "";
}

async function fetchIllust(pid) {
  const r = await fetch(`${PQ_BASE}/api/pixiv/illust?id=${encodeURIComponent(pid)}`, {
    headers: { accept: "application/json" }
  });
  if (!r.ok) throw new Error(`接口返回 HTTP ${r.status}`);
  let j;
  try {
    j = await r.json();
  } catch {
    throw new Error("接口返回的不是 JSON");
  }
  if (!j || !j.illust) throw new Error("没有找到该作品（可能已删除或为私密作品）");
  return j.illust;
}

function renderIllust(illust) {
  state.illust = illust;
  const count = Number(illust.page_count || 1);
  state.originalUrls = Array.from({ length: count }, (_, index) => originalUrlFor(illust, index));
  const panel = $("#detail-panel");
  panel.hidden = false;
  $("#illust-id").textContent = `PID ${illust.id}`;
  $("#illust-title").textContent = illust.title || "（无标题）";
  const user = illust.user || {};
  const metaParts = [];
  if (user.id) {
    metaParts.push(`作者：<a href="https://www.pixiv.net/users/${user.id}" target="_blank" rel="noopener noreferrer">${escapeHtml(user.name || "未知")}</a>`);
  }
  metaParts.push(`${illust.page_count || 1} 张`);
  if (illust.width && illust.height) metaParts.push(`${illust.width}×${illust.height}`);
  if (illust.create_date) metaParts.push(String(illust.create_date).slice(0, 10));
  if (illust.total_view != null) metaParts.push(`${illust.total_view} 浏览`);
  $("#illust-meta").innerHTML = metaParts.join("");
  const tags = Array.isArray(illust.tags) ? illust.tags.slice(0, 12) : [];
  $("#illust-tags").innerHTML = tags.map(t => `<a class="tag" href="https://www.pixiv.net/tags/${encodeURIComponent(t.name)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.name)}</a>`).join("");
  $("#author-btn").disabled = !user.id;
  $("#author-btn").onclick = () => {
    if (user.id) window.open(`https://www.pixiv.net/users/${user.id}`, "_blank", "noopener");
  };
  $("#open-pixiv-btn").onclick = () => window.open(`https://www.pixiv.net/artworks/${illust.id}`, "_blank", "noopener");
  $("#quality-select").value = state.quality;
  $("#zip-btn").disabled = false;
  renderGallery();
}

function renderGallery() {
  const illust = state.illust;
  if (!illust) return;
  const count = Number(illust.page_count || 1);
  const pid = illust.id;
  const q = state.quality;
  $("#gallery-info").textContent = `共 ${count} 张`;
  const parts = [];
  for (let i = 0; i < count; i++) {
    const src = imageUrl(pid, i, q);
    const original = state.originalUrls[i];
    const href = original ? downloadUrl(original) : "#";
    parts.push(`
      <a class="shot" href="${escapeHtml(href)}"${original ? " download" : ""} target="_blank" rel="noopener noreferrer" title="下载第 ${i + 1} 张原图" aria-label="下载第 ${i + 1} 张原图">
        <span class="shot__no">${i + 1}/${count}</span>
        <img loading="lazy" src="${src}" alt="第 ${i + 1} 张预览" referrerpolicy="no-referrer"
             onerror="this.closest('.shot').classList.add('shot--err');this.remove();">
      </a>`);
  }
  $("#gallery").innerHTML = parts.join("");
}

async function doParsePid() {
  const raw = $("#pid-input").value;
  const pid = parsePid(raw);
  if (!pid) {
    toast("请输入作品 PID，或粘贴作品链接");
    return;
  }
  const btn = $("#pid-btn");
  btn.disabled = true;
  $("#detail-panel").hidden = true;
  $("#result-area").innerHTML = '<div class="state-box"><mdui-circular-progress></mdui-circular-progress><p>读取作品信息…</p></div>';
  try {
    const illust = await fetchIllust(pid);
    $("#result-area").innerHTML = "";
    renderIllust(illust);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    console.error(err);
    $("#result-area").innerHTML = `<div class="state-box error"><p>加载失败：${escapeHtml(err.message)}</p></div>`;
  } finally {
    btn.disabled = false;
  }
}

function goAuthor() {
  const uid = parseUid($("#uid-input").value);
  if (!uid) {
    toast("请输入作者 ID，或粘贴作者主页链接");
    return;
  }
  window.open(`https://www.pixiv.net/users/${uid}`, "_blank", "noopener");
  toast(`已打开作者主页：${uid}`);
}

function safeName(name, max = 60) {
  let s = String(name || "").replace(/[\\/:*?"<>|\r\n\t]/g, "_").trim();
  if (s.length > max) s = s.slice(0, max);
  return s || "pixiv";
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function extFromType(ct) {
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  return "jpg";
}

function formatSize(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

async function startZipDownload() {
  if (state.zipping) return;
  const illust = state.illust;
  if (!illust) {
    toast("请先解析一个作品");
    return;
  }

  const count = Number(illust.page_count || 1);
  const pid = illust.id;

  state.zipping = true;
  state.zipCancel = false;
  const controller = new AbortController();
  state.zipController = controller;

  const zip = new ZipWriter();
  $("#zip-btn").disabled = true;
  $("#zip-cancel-btn").hidden = false;
  $("#zip-progress-wrap").hidden = false;
  $("#zip-progress").value = 0;

  let done = 0;
  let okCount = 0;
  let totalBytes = 0;

  const setProgress = text => {
    $("#zip-progress").value = count > 0 ? Math.min(1, done / count) : 0;
    $("#zip-progress-text").textContent = text;
  };

  try {
    for (let i = 0; i < count; i++) {
      if (state.zipCancel) break;
      setProgress(`正在下载第 ${i + 1}/${count} 张原图…（已成功 ${okCount} 张）`);
      try {
        const original = state.originalUrls[i];
        if (!original) throw new Error("缺少原图地址");
        const r = await fetch(downloadUrl(original), { signal: controller.signal, credentials: "omit" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const blob = await r.blob();
        if (!blob.size) throw new Error("空响应");
        const ext = extFromType(blob.type || "");
        const name = `${String(i + 1).padStart(3, "0")}.${ext}`;
        zip.add(name, new Uint8Array(await blob.arrayBuffer()));
        okCount++;
        totalBytes += blob.size;
      } catch (err) {
        if (err.name === "AbortError") throw err;
        console.warn(`第 ${i + 1} 张下载失败`, err);
      }
      done++;
      // 控制节奏，避免瞬时限流
      await sleep(250);
    }

    if (state.zipCancel) {
      toast("已取消打包");
      return;
    }
    if (!okCount) {
      toast("没有成功下载任何图片");
      return;
    }

    setProgress("正在打包…");
    const blob = await zip.generate();
    saveBlob(blob, `${safeName(illust.title)}_${pid}.zip`);
    toast(`打包完成：${okCount} 张 · ${formatSize(totalBytes)}`);
  } catch (err) {
    if (err.name === "AbortError") {
      toast("已取消打包");
    } else {
      console.error(err);
      toast(`打包失败：${err.message}`);
    }
  } finally {
    state.zipping = false;
    state.zipController = null;
    $("#zip-cancel-btn").hidden = true;
    $("#zip-progress-wrap").hidden = true;
    $("#zip-btn").disabled = false;
  }
}

function bindEvents() {
  $("#pid-form").addEventListener("submit", e => {
    e.preventDefault();
    doParsePid();
  });
  $("#pid-btn").addEventListener("click", e => {
    e.preventDefault();
    doParsePid();
  });
  $("#uid-form").addEventListener("submit", e => {
    e.preventDefault();
    goAuthor();
  });
  $("#uid-btn").addEventListener("click", e => {
    e.preventDefault();
    goAuthor();
  });
  $("#quality-select").addEventListener("change", e => {
    state.quality = e.target.value;
    renderGallery();
  });
  $("#zip-btn").addEventListener("click", startZipDownload);
  $("#zip-cancel-btn").addEventListener("click", () => {
    state.zipCancel = true;
    if (state.zipController) state.zipController.abort();
  });
}

bindEvents();
