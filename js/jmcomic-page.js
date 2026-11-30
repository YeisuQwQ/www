import { JmClient, getScrambleNum } from "./jm-client.js";

import { decodeImage, safeFileName } from "./jm-image.js";

import { ZipWriter, saveBlob } from "./jm-zip.js";

const $ = sel => document.querySelector(sel);

const $$ = sel => Array.from(document.querySelectorAll(sel));

const state = {
  client: new JmClient,
  album: null,
  selected: new Set,
  downloading: false,
  cancelRequested: false,
  searching: false,
  lastResult: null
};

let snackbarTimer = null;

function toast(message, actionText = "") {
  const el = $("#snackbar");
  $("#snackbar-text").textContent = message;
  const action = $("#snackbar-action");
  action.textContent = actionText;
  action.style.display = actionText ? "" : "none";
  el.classList.add("show");
  clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => el.classList.remove("show"), 4200);
}

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}万`;
  return String(num);
}

function fileExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "jpg";
}

function pad(n, len = 3) {
  return String(n).padStart(len, "0");
}

const AMP = String.fromCharCode(38);

const HTML_ENTITIES = {
  "&": AMP + "#38;",
  "<": AMP + "#60;",
  ">": AMP + "#62;",
  '"': AMP + "#34;",
  "'": AMP + "#39;"
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => HTML_ENTITIES[c]);
}

function describeError(err) {
  const msg = String(err && err.message || err || "未知错误");
  if (/Failed to fetch|NetworkError|Load failed|network error/i.test(msg)) {
    return "网络请求失败（网络不通、被防火墙/运营商拦截，或该域名当前不可用），请稍后重试";
  }
  return msg;
}

function bindImage(img, candidates) {
  let index = 0;
  img.onerror = function() {
    index++;
    if (index < candidates.length) {
      this.src = candidates[index];
    } else {
      this.style.visibility = "hidden";
    }
  };
  img.style.visibility = "";
  img.src = candidates[0];
}

async function doSearch() {
  if (state.searching) return;
  const keyword = ($("#search-input").value || "").trim();
  if (!keyword) {
    toast("请输入车号或关键词");
    return;
  }
  state.searching = true;
  const btn = $("#search-btn");
  btn.disabled = true;
  $("#result-area").innerHTML = '<div class="state-box"><mdui-circular-progress></mdui-circular-progress><p>搜索中…</p></div>';
  $("#detail-panel").hidden = true;
  try {
    await state.client.init();
    const result = await state.client.search(keyword, 1);
    if (result.redirectAid) {
      await showAlbum(result.redirectAid);
      return;
    }
    renderResults(result);
  } catch (err) {
    console.error(err);
    $("#result-area").innerHTML = `<div class="state-box error"><p>搜索失败：${escapeHtml(describeError(err))}</p></div>`;
  } finally {
    state.searching = false;
    btn.disabled = false;
  }
}

function renderResults(result) {
  state.lastResult = result;
  const area = $("#result-area");
  if (!result.content.length) {
    area.innerHTML = '<div class="state-box"><p>没有找到相关内容</p></div>';
    return;
  }
  const items = result.content.map(item => {
    const id = String(item.id);
    const title = escapeHtml(item.name || `JM${id}`);
    const cover = state.client.getCoverCandidates(id)[0];
    const tags = Array.isArray(item.tags) ? item.tags.slice(0, 4) : [];
    return `\n      <article class="result-item" data-id="${id}">\n        <div class="result-cover">\n          <img loading="lazy" src="${cover}" alt="${title}">\n        </div>\n        <div class="result-info">\n          <div class="result-id">JM${id}</div>\n          <h3 class="result-title" title="${title}">${title}</h3>\n          <div class="result-tags">${tags.map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>\n        </div>\n      </article>`;
  }).join("");
  area.innerHTML = `\n    <div class="section-label">搜索结果 <span class="muted">共 ${formatCount(result.total)} 条</span></div>\n    <div class="result-list">${items}</div>`;
  area.querySelectorAll(".result-item").forEach(el => {
    el.addEventListener("click", () => showAlbum(el.dataset.id));
    const img = el.querySelector(".result-cover img");
    if (img) bindImage(img, state.client.getCoverCandidates(el.dataset.id));
  });
}

async function showAlbum(albumId) {
  $("#detail-panel").hidden = true;
  $("#result-area").innerHTML = '<div class="state-box"><mdui-circular-progress></mdui-circular-progress><p>读取本子信息…</p></div>';
  try {
    const album = await state.client.getAlbum(albumId);
    state.album = album;
    state.selected.clear();
    renderAlbum(album);
    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });
  } catch (err) {
    console.error(err);
    $("#result-area").innerHTML = `<div class="state-box error"><p>读取失败：${escapeHtml(describeError(err))}</p></div>`;
  }
}

function backToResults() {
  $("#detail-panel").hidden = true;
  state.album = null;
  state.selected.clear();
  if (state.lastResult) {
    renderResults(state.lastResult);
  } else {
    $("#result-area").innerHTML = "";
  }
  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

function renderAlbum(album) {
  $("#result-area").innerHTML = "";
  const panel = $("#detail-panel");
  panel.hidden = false;
  const episodes = album.episodes.length ? album.episodes : [ {
    id: album.id,
    name: album.name,
    sort: 1
  } ];
  bindImage($("#detail-cover"), state.client.getCoverCandidates(album.id));
  $("#detail-title").textContent = album.name;
  $("#detail-id").textContent = `JM${album.id}`;
  $("#detail-author").textContent = album.author || "未知作者";
  $("#detail-counts").textContent = `${formatCount(album.views)} 次观看 · ${formatCount(album.likes)} 次点赞 · ${album.totalPhotos} 页`;
  $("#detail-date").textContent = album.pubDate ? `上架于 ${album.pubDate}` : "";
  $("#detail-tags").innerHTML = album.tags.map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("");
  $("#detail-desc").textContent = album.description || "暂无描述";
  const list = episodes.map((ep, idx) => `\n    <label class="episode">\n      <input type="checkbox" value="${ep.id}" data-index="${idx}">\n      <span class="episode-index">${pad(ep.sort || idx + 1)}</span>\n      <span class="episode-name" title="${escapeHtml(ep.name)}">${escapeHtml(ep.name || `第 ${ep.sort || idx + 1} 话`)}</span>\n    </label>`).join("");
  $("#episode-list").innerHTML = list;
  panel.querySelectorAll(".episode input").forEach(cb => {
    cb.addEventListener("change", () => {
      if (cb.checked) state.selected.add(cb.value); else state.selected.delete(cb.value);
      updateSelectionInfo();
    });
  });
  $("#select-all").checked = false;
  updateSelectionInfo();
}

function updateSelectionInfo() {
  const count = state.selected.size;
  $("#selection-info").textContent = count ? `已选择 ${count} 个章节` : "未选择章节";
  $("#download-btn").disabled = count === 0 || state.downloading;
}

async function startDownload() {
  if (state.downloading) return;
  const album = state.album;
  if (!album || !state.selected.size) return;
  const episodes = album.episodes.length ? album.episodes : [ {
    id: album.id,
    name: album.name,
    sort: 1
  } ];
  const targets = episodes.filter(ep => state.selected.has(ep.id));
  if (!targets.length) return;
  state.downloading = true;
  state.cancelRequested = false;
  $("#download-btn").disabled = true;
  $("#cancel-btn").hidden = false;
  $("#progress-wrap").hidden = false;
  $("#progress-bar").value = 0;
  $("#progress-text").textContent = "准备中…";
  const format = $("#format-select").value;
  const decode = $("#decode-switch").checked;
  const outType = format === "png" ? "image/png" : format === "jpg" ? "image/jpeg" : null;
  const zip = new ZipWriter;
  let done = 0;
  let totalImages = 0;
  const totalFiles = [];
  try {
    for (const ep of targets) {
      if (state.cancelRequested) break;
      const chapter = await state.client.getChapter(ep.id);
      const scrambleId = await state.client.getScrambleId(ep.id);
      const images = chapter.images;
      totalImages += images.length;
      updateProgress(done, totalImages, `读取章节「${chapter.name || ep.id}」`);
      for (let i = 0; i < images.length; i++) {
        if (state.cancelRequested) break;
        const fileName = images[i];
        const baseName = fileName.replace(/\.[^.]+$/, "");
        const ext = fileExt(fileName);
        updateProgress(done, totalImages, `下载中：${ep.name || ep.id} · ${fileName}`);
        try {
          const {blob} = await state.client.downloadImage(ep.id, fileName);
          let outBlob = blob;
          if (decode) {
            const num = getScrambleNum(scrambleId, ep.id, baseName);
            const result = await decodeImage(blob, num, outType);
            outBlob = result.blob;
          }
          const outExt = outType === "image/png" ? "png" : outType === "image/jpeg" ? "jpg" : ext;
          const path = `${safeFileName(album.name, 60)}/${pad(ep.sort || 1)}-${pad(i + 1)}-${baseName}.${outExt}`;
          zip.add(path, new Uint8Array(await outBlob.arrayBuffer()));
          totalFiles.push(path);
        } catch (err) {
          console.warn("图片下载失败", fileName, err);
          toast(`图片 ${fileName} 下载失败，已跳过`);
        }
        done++;
        updateProgress(done, totalImages);
      }
    }
    if (state.cancelRequested) {
      toast("已取消下载");
    } else if (totalFiles.length) {
      const blob = zip.generate();
      const filename = `${safeFileName(album.name, 60)}_JM${album.id}.zip`;
      saveBlob(blob, filename);
      toast(`下载完成，共 ${totalFiles.length} 张图片`);
    } else {
      toast("没有成功下载任何图片");
    }
  } catch (err) {
    console.error(err);
    toast(`下载出错：${describeError(err)}`);
  } finally {
    state.downloading = false;
    $("#cancel-btn").hidden = true;
    updateSelectionInfo();
    $("#progress-wrap").hidden = true;
  }
}

function updateProgress(done, total, message) {
  const bar = $("#progress-bar");
  if (total > 0) bar.value = Math.min(1, done / total);
  if (message) {
    $("#progress-text").textContent = `${message}（${done}/${total || "?"}）`;
  } else if (total > 0) {
    $("#progress-text").textContent = `${done}/${total} 张图片`;
  }
}

function bindEvents() {
  $("#search-form").addEventListener("submit", e => {
    e.preventDefault();
    doSearch();
  });
  $("#search-btn").addEventListener("click", e => {
    e.preventDefault();
    doSearch();
  });
  $("#back-to-results").addEventListener("click", backToResults);
  $("#download-btn").addEventListener("click", startDownload);
  $("#cancel-btn").addEventListener("click", () => {
    state.cancelRequested = true;
  });
  $("#select-all").addEventListener("change", e => {
    const boxes = $$('#episode-list input[type="checkbox"]');
    boxes.forEach(cb => {
      cb.checked = e.target.checked;
      if (e.target.checked) state.selected.add(cb.value); else state.selected.delete(cb.value);
    });
    updateSelectionInfo();
  });
  $("#snackbar-action").addEventListener("click", () => {
    $("#snackbar").classList.remove("show");
  });
}

async function main() {
  bindEvents();
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  if (id) {
    $("#search-input").value = id;
    try {
      await state.client.init();
      await showAlbum(id);
    } catch (err) {
      console.error(err);
    }
  }
  document.body.classList.add("ready");
}

main();
