export const LXMC_SHARE_TTL_SECONDS = 3600;
export const LXMC_MAX_INPUT_BYTES = 16 * 1024 * 1024;
export const LXMC_MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
export const LXMC_MAX_SHARE_BYTES = 8 * 1024 * 1024;
export const LXMC_MAX_SHARE_TRACKS = 20000;

const LIST_KEYS = ["list", "songs", "tracks"];
const DISPLAY_NAMES = {
  list__name_default: "试听列表",
  list__name_love: "我的收藏"
};
const SOURCE_NAMES = {
  wy: "网易云音乐",
  kw: "酷我音乐",
  tx: "QQ 音乐",
  kg: "酷狗音乐",
  mg: "咪咕音乐",
  local: "本地文件"
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textValue(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstText(target, keys) {
  if (!isObject(target)) return "";
  for (const key of keys) {
    const value = textValue(target[key]);
    if (value.trim()) return value;
  }
  return "";
}

function hasTrackArray(target) {
  return isObject(target) && LIST_KEYS.some(key => Array.isArray(target[key]));
}

function trackArray(target) {
  for (const key of LIST_KEYS) {
    if (Array.isArray(target[key])) return target[key];
  }
  return null;
}

export function lxDisplayName(raw) {
  return DISPLAY_NAMES[raw] || raw;
}

export function lxSourceName(source) {
  return SOURCE_NAMES[source] || source || "未知来源";
}

export function parseLxText(input) {
  let text = String(input ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error("文件内容为空");
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("文件内容不是有效的 JSON");
  }
  let depth = 0;
  while (typeof value === "string" && depth < 5) {
    text = value.replace(/^\uFEFF/, "").trim();
    if (!text) throw new Error("文件内容为空");
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("文件内容不是有效的 JSON");
    }
    depth++;
  }
  if (!isObject(value) && !Array.isArray(value)) {
    throw new Error("JSON 里没有歌单数据");
  }
  return value;
}

function extractLists(root) {
  if (Array.isArray(root)) {
    const first = root.find(isObject);
    if (first && hasTrackArray(first)) {
      return {
        format: "曲目数组",
        lists: root.filter(isObject)
      };
    }
    return {
      format: "曲目数组",
      lists: [{ name: "", list: root }]
    };
  }
  if (!isObject(root)) throw new Error("JSON 里没有歌单数据");
  const format = firstText(root, ["type"]) || "未标记格式";
  const lists = [];
  if (Array.isArray(root.data)) {
    for (const item of root.data) {
      if (isObject(item)) lists.push(item);
    }
  } else if (isObject(root.data)) {
    lists.push(root.data);
  }
  if (lists.length === 0 && hasTrackArray(root)) lists.push(root);
  return { format, lists };
}

function readEntry(row) {
  const meta = isObject(row.meta) ? row.meta : null;
  const source = firstText(row, ["source"]) || firstText(meta, ["source"]) || "kw";
  const rawId = firstText(row, ["id"]);
  const prefix = `${source}_`;
  const songmid = firstText(row, ["songmid"]) || firstText(row, ["songId"]) ||
    firstText(meta, ["songId"]) || (rawId.startsWith(prefix) ? rawId.slice(prefix.length) : rawId) || rawId;
  const name = firstText(row, ["name", "title", "songname"]);
  const singer = firstText(row, ["singer", "artist", "artists"]) || firstText(meta, ["artist"]);
  const album = firstText(row, ["albumName", "album", "albumname"]) || firstText(meta, ["albumName"]);
  const interval = firstText(row, ["interval", "duration"]);
  const rawCover = firstText(row, ["img", "pic", "cover"]) || firstText(meta, ["picUrl"]);
  const cover = /^https?:\/\//i.test(rawCover) ? rawCover : "";
  const albumId = firstText(meta, ["albumId"]);
  return {
    source,
    songmid,
    name,
    singer,
    album,
    interval,
    cover,
    albumId
  };
}

export function inspectLxPayload(root, options = {}) {
  const fallbackName = textValue(options.fallbackName).trim() || "导入的歌单";
  const maxTracks = Number.isFinite(options.maxTracks) && options.maxTracks > 0
    ? Math.floor(options.maxTracks)
    : Number.POSITIVE_INFINITY;
  const previewLimit = Number.isFinite(options.previewLimit) && options.previewLimit > 0
    ? Math.floor(options.previewLimit)
    : 0;
  const { format, lists } = extractLists(root);
  const playlists = [];
  const preview = [];
  const sourceCounts = new Map();
  let trackCount = 0;
  let skippedPlaylists = 0;
  let skippedTracks = 0;
  for (const list of lists) {
    const rawName = firstText(list, ["name", "title"]);
    const name = lxDisplayName(rawName).trim() || fallbackName;
    const tracks = trackArray(list);
    if (!tracks) {
      skippedPlaylists++;
      continue;
    }
    let count = 0;
    for (const row of tracks) {
      if (!isObject(row)) {
        skippedTracks++;
        continue;
      }
      const entry = readEntry(row);
      count++;
      trackCount++;
      if (trackCount > maxTracks) {
        throw new Error(`歌单曲目超过 ${maxTracks} 首上限`);
      }
      sourceCounts.set(entry.source, (sourceCounts.get(entry.source) || 0) + 1);
      if (preview.length < previewLimit) {
        preview.push({ ...entry, playlist: name });
      }
    }
    if (count === 0) {
      skippedPlaylists++;
      continue;
    }
    playlists.push({
      id: firstText(list, ["id"]),
      name,
      rawName,
      trackCount: count
    });
  }
  if (trackCount === 0) throw new Error("没有找到可导入的曲目");
  const sources = [...sourceCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([source, count]) => ({ source, count }));
  return {
    format,
    playlists,
    trackCount,
    sources,
    skippedPlaylists,
    skippedTracks,
    preview
  };
}

export function serializeLxJson(root) {
  return JSON.stringify(root, null, 2);
}

export function compactLxJson(root) {
  return JSON.stringify(root);
}

export function utf8ByteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

export function lxJsonFileName(name) {
  const base = String(name || "playlist")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60) || "playlist";
  return `lx_list_${base}.json`;
}
