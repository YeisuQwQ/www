import {
  LXMC_MAX_INPUT_BYTES,
  LXMC_MAX_OUTPUT_BYTES,
  LXMC_MAX_SHARE_BYTES,
  LXMC_MAX_SHARE_TRACKS,
  compactLxJson,
  inspectLxPayload,
  lxJsonFileName,
  lxSourceName,
  parseLxText,
  serializeLxJson,
  utf8ByteLength
} from "./lxmc-core.js";

const PREVIEW_LIMIT = 100;
const $ = selector => document.querySelector(selector);
const els = {
  fileLimit: $("#file-limit"),
  dropzone: $("#dropzone"),
  dropzoneMeta: $("#dropzone-meta"),
  fileInput: $("#file-input"),
  errorBox: $("#error-box"),
  result: $("#result"),
  resultFormat: $("#result-format"),
  resultFile: $("#result-file"),
  resultMeta: $("#result-meta"),
  sourceList: $("#source-list"),
  playlistList: $("#playlist-list"),
  downloadBtn: $("#download-btn"),
  copyJsonBtn: $("#copy-json-btn"),
  sizeHint: $("#size-hint"),
  trackList: $("#track-list"),
  previewCount: $("#preview-count"),
  previewMore: $("#preview-more"),
  shareBtn: $("#share-btn"),
  shareHint: $("#share-hint"),
  shareError: $("#share-error"),
  turnstileSlot: $("#turnstile-slot"),
  turnstileWidget: $("#turnstile-widget"),
  turnstileStatus: $("#turnstile-status"),
  shareResult: $("#share-result"),
  shareLink: $("#share-link"),
  copyLinkBtn: $("#copy-link-btn"),
  shareCountdown: $("#share-countdown"),
  previewLink: $("#preview-link"),
  newShareBtn: $("#new-share-btn"),
  snackbar: $("#snackbar"),
  snackbarText: $("#snackbar-text")
};
const state = {
  fileName: "",
  originalSize: 0,
  gzip: false,
  root: null,
  summary: null,
  pretty: "",
  compact: "",
  compactBytes: 0,
  share: null,
  sharing: false,
  countdownTimer: null,
  toastTimer: null,
  parseToken: 0
};
const turnstileState = {
  enabled: false,
  configured: true,
  action: "lxmc_share",
  widgetId: null,
  ready: false,
  pending: null,
  timer: null
};
let turnstileScriptPromise = null;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Number((bytes / 1024).toFixed(2))} KB`;
  return `${Number((bytes / 1024 / 1024).toFixed(2))} MB`;
}

function formatClock(timestamp) {
  return new Date(timestamp).toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function showToast(message) {
  els.snackbarText.textContent = message;
  els.snackbar.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.snackbar.classList.remove("show"), 4200);
}

function showError(message) {
  els.errorBox.textContent = message;
  els.errorBox.hidden = false;
}

function clearError() {
  els.errorBox.hidden = true;
  els.errorBox.textContent = "";
}

function showShareError(message) {
  els.shareError.textContent = message;
  els.shareError.hidden = false;
}

function clearShareError() {
  els.shareError.hidden = true;
  els.shareError.textContent = "";
}

function updateDropzoneMeta(busyText = "") {
  els.dropzoneMeta.textContent = busyText || `最大 ${formatBytes(LXMC_MAX_INPUT_BYTES)} · 解压后不超过 ${formatBytes(LXMC_MAX_OUTPUT_BYTES)}`;
}

function setBusy(busy, fileName = "") {
  els.dropzone.classList.toggle("is-busy", busy);
  els.dropzone.setAttribute("aria-busy", busy ? "true" : "false");
  updateDropzoneMeta(busy ? `正在读取并解析 ${fileName}…` : "");
}

function updateShareButton() {
  if (!state.root || !state.summary) {
    els.shareBtn.disabled = true;
    els.shareHint.textContent = "先完成本地转换";
    return;
  }
  if (state.summary.trackCount > LXMC_MAX_SHARE_TRACKS) {
    els.shareBtn.disabled = true;
    els.shareHint.textContent = `曲目超过 ${LXMC_MAX_SHARE_TRACKS} 首上限`;
    return;
  }
  if (state.compactBytes > LXMC_MAX_SHARE_BYTES) {
    els.shareBtn.disabled = true;
    els.shareHint.textContent = `JSON 超过 ${formatBytes(LXMC_MAX_SHARE_BYTES)}，无法生成临时链接`;
    return;
  }
  els.shareBtn.disabled = state.sharing;
  els.shareHint.textContent = state.share ? "当前链接到期后自动失效" : "链接有效期内可重复导入";
}

function resetShare() {
  if (state.countdownTimer) {
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }
  state.share = null;
  els.shareResult.hidden = true;
  els.shareLink.value = "";
  els.previewLink.removeAttribute("href");
  els.previewLink.style.pointerEvents = "";
  els.previewLink.style.opacity = "";
  els.shareCountdown.textContent = "";
  els.shareCountdown.classList.remove("is-expired");
  els.copyLinkBtn.disabled = false;
  clearShareError();
  updateShareButton();
}

function renderResult() {
  const { summary, fileName, pretty, originalSize, gzip } = state;
  const prettyBytes = utf8ByteLength(pretty);
  els.result.hidden = false;
  els.resultFormat.textContent = summary.format;
  els.resultFile.textContent = fileName;
  els.resultMeta.textContent = `${summary.playlists.length} 个歌单 · ${summary.trackCount} 首 · ${gzip ? "gzip 解压" : "明文 JSON"} · 原文件 ${formatBytes(originalSize)}`;
  els.sourceList.replaceChildren();
  for (const item of summary.sources) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = `${lxSourceName(item.source)} ${item.count}`;
    chip.title = item.source;
    els.sourceList.appendChild(chip);
  }
  els.playlistList.replaceChildren();
  for (const playlist of summary.playlists) {
    const card = document.createElement("div");
    card.className = "playlist-card";
    const name = document.createElement("h3");
    name.className = "playlist-card__name";
    name.textContent = playlist.name;
    const meta = document.createElement("p");
    meta.className = "playlist-card__meta";
    meta.textContent = `${playlist.trackCount} 首${playlist.id ? ` · ${playlist.id}` : ""}`;
    card.append(name, meta);
    els.playlistList.appendChild(card);
  }
  els.sizeHint.textContent = `本地 JSON ${formatBytes(prettyBytes)}${state.compactBytes <= LXMC_MAX_SHARE_BYTES ? "" : ` · 超过 ${formatBytes(LXMC_MAX_SHARE_BYTES)}，仅可本地下载`}`;
  els.trackList.replaceChildren();
  const fragment = document.createDocumentFragment();
  summary.preview.forEach((entry, index) => {
    const row = document.createElement("div");
    row.className = "track";
    const no = document.createElement("span");
    no.className = "track__no";
    no.textContent = String(index + 1);
    const main = document.createElement("div");
    main.className = "track__main";
    const title = document.createElement("span");
    title.className = "track__name";
    title.textContent = entry.name || "（无标题）";
    const sub = document.createElement("span");
    sub.className = "track__sub";
    sub.textContent = [entry.singer, entry.album].filter(Boolean).join(" · ") || "未知歌手";
    main.append(title, sub);
    const source = document.createElement("span");
    source.className = "chip track__source";
    source.textContent = lxSourceName(entry.source);
    const time = document.createElement("span");
    time.className = "track__time";
    time.textContent = entry.interval || "--:--";
    row.append(no, main, source, time);
    fragment.appendChild(row);
  });
  els.trackList.appendChild(fragment);
  const shown = summary.preview.length;
  els.previewCount.textContent = `前 ${shown} 首 / 共 ${summary.trackCount} 首`;
  const notes = [];
  if (summary.trackCount > shown) notes.push(`仅预览前 ${shown} 首，下载或复制会包含全部 ${summary.trackCount} 首。`);
  else notes.push(`已预览全部 ${summary.trackCount} 首。`);
  if (summary.skippedTracks > 0) notes.push(`已跳过 ${summary.skippedTracks} 条非曲目对象。`);
  if (summary.skippedPlaylists > 0) notes.push(`已忽略 ${summary.skippedPlaylists} 个空歌单。`);
  els.previewMore.textContent = notes.join(" ");
  els.downloadBtn.disabled = false;
  els.copyJsonBtn.disabled = false;
  updateShareButton();
}

async function gunzipText(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("当前浏览器不支持 gzip 解压，请换用新版 Chrome、Edge、Firefox 或 Safari。");
  }
  let stream;
  try {
    stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  } catch {
    throw new Error("不是有效的 lxmc 文件（gzip 解压失败）。");
  }
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  const parts = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > LXMC_MAX_OUTPUT_BYTES) {
        await reader.cancel();
        throw new Error(`解压后的 JSON 超过 ${formatBytes(LXMC_MAX_OUTPUT_BYTES)}，已停止解析。`);
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("解压后的")) throw error;
    throw new Error("不是有效的 lxmc 文件（gzip 解压失败）。");
  } finally {
    reader.releaseLock();
  }
  return parts.join("");
}

async function readPlaylistFile(file) {
  if (!file) throw new Error("没有选择文件。");
  if (file.size === 0) throw new Error("文件内容为空。");
  if (file.size > LXMC_MAX_INPUT_BYTES) {
    throw new Error(`文件超过 ${formatBytes(LXMC_MAX_INPUT_BYTES)}，无法在浏览器中转换。`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const gzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".lxmc") && !gzip) {
    throw new Error("这个 .lxmc 文件缺少 gzip 文件头，可能已损坏或不是洛雪音乐导出的歌单。");
  }
  const text = gzip ? await gunzipText(bytes) : new TextDecoder("utf-8").decode(bytes);
  return { text, gzip };
}

async function handleFile(file) {
  if (!file) return;
  clearError();
  resetShare();
  const token = ++state.parseToken;
  setBusy(true, file.name);
  try {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const { text, gzip } = await readPlaylistFile(file);
    const root = parseLxText(text);
    const fallbackName = file.name.replace(/\.(lxmc|json)$/i, "").trim() || "导入的歌单";
    const summary = inspectLxPayload(root, {
      fallbackName,
      previewLimit: PREVIEW_LIMIT
    });
    const pretty = serializeLxJson(root);
    const prettyBytes = utf8ByteLength(pretty);
    if (prettyBytes > LXMC_MAX_OUTPUT_BYTES) {
      throw new Error(`转换后的 JSON 超过 ${formatBytes(LXMC_MAX_OUTPUT_BYTES)}，无法生成文件。`);
    }
    const compact = compactLxJson(root);
    const compactBytes = utf8ByteLength(compact);
    if (token !== state.parseToken) return;
    Object.assign(state, {
      fileName: file.name,
      originalSize: file.size,
      gzip,
      root,
      summary,
      pretty,
      compact,
      compactBytes
    });
    renderResult();
    showToast(`已转换「${summary.playlists[0].name}」，共 ${summary.trackCount} 首`);
  } catch (error) {
    if (token !== state.parseToken) return;
    state.root = null;
    state.summary = null;
    state.pretty = "";
    state.compact = "";
    state.compactBytes = 0;
    els.result.hidden = true;
    resetShare();
    showError(error instanceof Error ? error.message : "转换失败，请检查文件。");
  } finally {
    if (token === state.parseToken) setBusy(false);
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.top = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadJson() {
  if (!state.pretty || !state.summary) return;
  const blob = new Blob([state.pretty], { type: "application/json;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = lxJsonFileName(state.summary.playlists[0].name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
  showToast("已开始下载 JSON");
}

async function copyJson() {
  if (!state.pretty) return;
  const ok = await copyText(state.pretty);
  showToast(ok ? "已复制完整 JSON" : "复制失败，请使用“下载 JSON”");
}

function tickCountdown() {
  if (!state.share) return;
  const remaining = Math.floor((state.share.expiresAt - Date.now()) / 1000);
  if (remaining <= 0) {
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    els.shareCountdown.textContent = "已过期，请重新生成";
    els.shareCountdown.classList.add("is-expired");
    els.copyLinkBtn.disabled = true;
    els.previewLink.style.pointerEvents = "none";
    els.previewLink.style.opacity = ".45";
    return;
  }
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");
  els.shareCountdown.classList.remove("is-expired");
  els.shareCountdown.textContent = `剩余 ${minutes}:${seconds} · ${formatClock(state.share.expiresAt)} 失效`;
  els.copyLinkBtn.disabled = false;
  els.previewLink.style.pointerEvents = "";
  els.previewLink.style.opacity = "";
}

function startCountdown() {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  tickCountdown();
  state.countdownTimer = setInterval(tickCountdown, 1000);
}

function loadTurnstileScript() {
  if (window.turnstile && typeof window.turnstile.render === "function") {
    return Promise.resolve(window.turnstile);
  }
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.lxmcTurnstile = "true";
    const timer = setTimeout(() => reject(new Error("安全验证脚本加载超时。")), 15000);
    const finish = ok => {
      clearTimeout(timer);
      if (ok && window.turnstile && typeof window.turnstile.render === "function") {
        resolve(window.turnstile);
      } else {
        reject(new Error("安全验证脚本加载失败。"));
      }
    };
    script.addEventListener("load", () => finish(true), { once: true });
    script.addEventListener("error", () => finish(false), { once: true });
    document.head.appendChild(script);
  }).catch(error => {
    turnstileScriptPromise = null;
    throw error;
  });
  return turnstileScriptPromise;
}

function settleTurnstile(error, token = "") {
  if (turnstileState.timer) {
    clearTimeout(turnstileState.timer);
    turnstileState.timer = null;
  }
  const pending = turnstileState.pending;
  turnstileState.pending = null;
  if (!pending) return;
  if (error) pending.reject(error);
  else pending.resolve(token);
}

function resetTurnstile() {
  if (turnstileState.pending) {
    settleTurnstile(new Error("人机验证已取消，请重试。"));
  }
  if (!turnstileState.ready || turnstileState.widgetId == null) return;
  try {
    window.turnstile.reset(turnstileState.widgetId);
  } catch {}
}

function requestTurnstileToken() {
  if (!turnstileState.enabled) return Promise.resolve("");
  if (!turnstileState.configured) {
    return Promise.reject(new Error("安全验证配置不完整，请检查 TURNSTILE_SITE_KEY 与 TURNSTILE_SECRET_KEY。"));
  }
  if (!turnstileState.ready || turnstileState.widgetId == null) {
    return Promise.reject(new Error("安全验证尚未就绪，请稍后重试或刷新页面。"));
  }
  if (turnstileState.pending) {
    return Promise.reject(new Error("安全验证正在进行，请稍候。"));
  }
  return new Promise((resolve, reject) => {
    turnstileState.pending = { resolve, reject };
    turnstileState.timer = setTimeout(() => {
      settleTurnstile(new Error("人机验证超时，请重试。"));
      resetTurnstile();
    }, 120000);
    try {
      window.turnstile.execute(turnstileState.widgetId);
    } catch {
      settleTurnstile(new Error("人机验证启动失败，请刷新页面后重试。"));
    }
  });
}

function setTurnstileError(message) {
  els.turnstileSlot.hidden = false;
  els.turnstileSlot.classList.add("is-error");
  els.turnstileStatus.textContent = message;
}

async function initTurnstile() {
  let data;
  try {
    const response = await fetch("/lxmc-api/config", {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    if (!response.ok) return;
    data = await response.json();
  } catch {
    return;
  }
  const config = data && data.turnstile;
  if (!config || !config.enabled) return;
  turnstileState.enabled = true;
  turnstileState.configured = config.configured === true;
  turnstileState.action = typeof config.action === "string" && config.action ? config.action : "lxmc_share";
  if (!turnstileState.configured) {
    setTurnstileError("安全验证配置不完整，请联系站点管理员。");
    return;
  }
  if (typeof config.siteKey !== "string" || !config.siteKey) {
    turnstileState.configured = false;
    setTurnstileError("安全验证配置不完整，请联系站点管理员。");
    return;
  }
  try {
    const turnstile = await loadTurnstileScript();
    els.turnstileSlot.hidden = false;
    els.turnstileSlot.classList.remove("is-error");
    els.turnstileStatus.textContent = "";
    const widgetId = turnstile.render(els.turnstileWidget, {
      sitekey: config.siteKey,
      action: turnstileState.action,
      theme: "dark",
      appearance: "interaction-only",
      execution: "execute",
      size: "flexible",
      language: "zh-cn",
      callback: token => settleTurnstile(null, token),
      "expired-callback": () => settleTurnstile(new Error("人机验证已过期，请重试。")),
      "error-callback": code => settleTurnstile(new Error(`人机验证失败（${code || "unknown"}），请重试。`)),
      "timeout-callback": () => settleTurnstile(new Error("人机验证超时，请重试。"))
    });
    if (widgetId == null) throw new Error("安全验证组件初始化失败。");
    turnstileState.widgetId = widgetId;
    turnstileState.ready = true;
  } catch {
    turnstileState.ready = false;
    setTurnstileError("安全验证加载失败，请刷新页面后重试。");
  }
}

async function createShareLink() {
  if (!state.root || !state.summary || state.sharing) return;
  if (state.compactBytes > LXMC_MAX_SHARE_BYTES) {
    showShareError(`歌单 JSON 超过 ${formatBytes(LXMC_MAX_SHARE_BYTES)}，无法生成临时链接，请改用本地下载。`);
    return;
  }
  clearShareError();
  state.sharing = true;
  els.shareBtn.disabled = true;
  els.shareBtn.textContent = "正在准备安全验证…";
  els.shareHint.textContent = "正在加载人机验证…";
  try {
    await turnstileInitPromise;
    let token = "";
    if (turnstileState.enabled) {
      els.shareBtn.textContent = "正在进行安全验证…";
      els.shareHint.textContent = "正在完成 Cloudflare 人机验证…";
      token = await requestTurnstileToken();
    }
    els.shareBtn.textContent = "正在生成…";
    els.shareHint.textContent = "正在保存到本站临时存储…";
    const headers = { "Content-Type": "application/json" };
    if (token) headers["x-turnstile-token"] = token;
    const response = await fetch("/lxmc-api/shares", {
      method: "POST",
      headers,
      body: state.compact
    });
    let data = null;
    try {
      data = await response.json();
    } catch {}
    if (!response.ok) {
      let message = data && typeof data.message === "string" ? data.message : "";
      if (!message) {
        message = response.status === 404
          ? "临时链接接口不可用（HTTP 404），请确认 Worker 或 Pages Function 已部署。"
          : `生成失败（HTTP ${response.status}）`;
      }
      throw new Error(message);
    }
    if (!data || typeof data.url !== "string" || typeof data.expiresAt !== "string") {
      throw new Error("临时链接接口返回了无法识别的数据。");
    }
    const expiresAt = Number(data.expiresAtMs) || Date.parse(data.expiresAt);
    if (!Number.isFinite(expiresAt)) throw new Error("临时链接缺少有效期信息。");
    state.share = {
      url: data.url,
      expiresAt,
      createdAt: Date.now()
    };
    els.shareLink.value = data.url;
    els.previewLink.href = data.url;
    els.shareResult.hidden = false;
    startCountdown();
    showToast("临时链接已生成，1 小时内有效");
  } catch (error) {
    showShareError(error instanceof Error ? error.message : "生成失败，请稍后重试。");
  } finally {
    state.sharing = false;
    els.shareBtn.textContent = "生成 1 小时临时链接";
    resetTurnstile();
    updateShareButton();
  }
}

async function copyShareLink() {
  if (!state.share) return;
  if (Date.now() >= state.share.expiresAt) {
    showToast("链接已过期，请重新生成");
    return;
  }
  const ok = await copyText(els.shareLink.value);
  showToast(ok ? "临时链接已复制" : "复制失败，请手动选择链接复制");
}

els.fileLimit.textContent = `文件 ≤ ${formatBytes(LXMC_MAX_INPUT_BYTES)} · 解压后 ≤ ${formatBytes(LXMC_MAX_OUTPUT_BYTES)}`;
els.fileInput.accept = ".lxmc,.json,application/gzip,application/json";
els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", () => {
  const file = els.fileInput.files && els.fileInput.files[0];
  els.fileInput.value = "";
  if (file) void handleFile(file);
});
for (const type of ["dragenter", "dragover"]) {
  els.dropzone.addEventListener(type, event => {
    event.preventDefault();
    event.stopPropagation();
    els.dropzone.classList.add("is-dragover");
  });
}
els.dropzone.addEventListener("dragleave", event => {
  event.preventDefault();
  if (!els.dropzone.contains(event.relatedTarget)) els.dropzone.classList.remove("is-dragover");
});
els.dropzone.addEventListener("drop", event => {
  event.preventDefault();
  event.stopPropagation();
  els.dropzone.classList.remove("is-dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) void handleFile(file);
});
window.addEventListener("dragover", event => event.preventDefault());
window.addEventListener("drop", event => event.preventDefault());
els.downloadBtn.addEventListener("click", downloadJson);
els.copyJsonBtn.addEventListener("click", () => void copyJson());
els.shareBtn.addEventListener("click", () => void createShareLink());
els.newShareBtn.addEventListener("click", () => void createShareLink());
els.copyLinkBtn.addEventListener("click", () => void copyShareLink());
els.previewLink.addEventListener("click", event => {
  if (!state.share || Date.now() >= state.share.expiresAt) {
    event.preventDefault();
    showToast("链接已过期，请重新生成");
  }
});
const turnstileInitPromise = initTurnstile();
updateDropzoneMeta();
updateShareButton();
