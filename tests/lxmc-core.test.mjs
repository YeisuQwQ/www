import test from "node:test";
import assert from "node:assert/strict";
import {
  compactLxJson,
  inspectLxPayload,
  lxDisplayName,
  lxJsonFileName,
  lxSourceName,
  parseLxText,
  serializeLxJson,
  utf8ByteLength
} from "../js/lxmc-core.js";

function sampleRoot() {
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
          id: "tx_2",
          name: "A & B <MOD>",
          singer: "Cochren & Co.",
          source: "tx",
          interval: "03:12",
          meta: { songId: "2", albumName: "Running Home" }
        },
        {
          id: "kw_3",
          name: "No Cover",
          singer: "Artist",
          source: "kw",
          interval: "04:00",
          meta: {}
        },
        {
          name: "Fallback Source",
          singer: "Someone",
          meta: { songId: "9", albumName: "Legacy" }
        }
      ]
    }
  };
}

test("解析 playListPart_v2 并生成摘要与预览", () => {
  const root = sampleRoot();
  const summary = inspectLxPayload(root, { previewLimit: 10 });
  assert.equal(summary.format, "playListPart_v2");
  assert.equal(summary.trackCount, 4);
  assert.equal(summary.playlists.length, 1);
  assert.equal(summary.playlists[0].name, "o");
  assert.equal(summary.playlists[0].trackCount, 4);
  assert.deepEqual(summary.sources, [
    { source: "kw", count: 2 },
    { source: "tx", count: 1 },
    { source: "wy", count: 1 }
  ]);
  assert.equal(summary.preview.length, 4);
  assert.equal(summary.preview[0].name, "Oasis");
  assert.equal(summary.preview[0].songmid, "2721082429");
  assert.equal(summary.preview[0].album, "are you tired?");
  assert.equal(summary.preview[0].cover, "https://example.com/a.jpg");
  assert.equal(summary.preview[1].name, "A & B <MOD>");
  assert.equal(summary.preview[3].source, "kw");
  assert.equal(summary.preview[3].songmid, "9");
  assert.equal(summary.skippedTracks, 0);
});

test("兼容 playList 与 playList_v2 的多个歌单", () => {
  const root = {
    type: "playList_v2",
    data: [
      { id: "one", name: "第一张", list: [{ name: "A", source: "wy", meta: { songId: "1" } }] },
      { id: "two", name: "第二张", list: [{ name: "B", source: "tx", meta: { songId: "2" } }, { name: "C", source: "tx", meta: { songId: "3" } }] }
    ]
  };
  const summary = inspectLxPayload(root);
  assert.equal(summary.playlists.length, 2);
  assert.equal(summary.playlists[0].name, "第一张");
  assert.equal(summary.playlists[1].trackCount, 2);
  assert.equal(summary.trackCount, 3);
  assert.equal(summary.format, "playList_v2");
  assert.equal(summary.preview.length, 0);
  const old = inspectLxPayload({ type: "playList", data: root.data });
  assert.equal(old.format, "playList");
  assert.equal(old.trackCount, 3);
});

test("兼容纯曲目数组与歌单对象数组", () => {
  const tracks = [
    { name: "Track A", singer: "Singer", source: "kw", meta: { songId: "7" } },
    { name: "Track B", singer: "Singer", source: "wy", meta: { songId: "8" } }
  ];
  const raw = inspectLxPayload(tracks, { fallbackName: "我的导入" });
  assert.equal(raw.trackCount, 2);
  assert.equal(raw.playlists[0].name, "我的导入");
  assert.equal(raw.format, "曲目数组");
  const listArray = inspectLxPayload([{ name: "数组歌单", list: tracks }]);
  assert.equal(listArray.trackCount, 2);
  assert.equal(listArray.playlists[0].name, "数组歌单");
  const single = inspectLxPayload({ name: "单歌单", songs: tracks });
  assert.equal(single.trackCount, 2);
  const tracksField = inspectLxPayload({ name: "tracks 字段", tracks });
  assert.equal(tracksField.trackCount, 2);
});

test("支持 BOM 与旧版双重序列化", () => {
  const root = sampleRoot();
  const twice = "\uFEFF" + JSON.stringify(JSON.stringify(root));
  assert.deepEqual(parseLxText(twice), root);
  const parsed = parseLxText("\uFEFF" + JSON.stringify(root));
  assert.equal(parsed.data.name, "o");
});

test("拒绝空内容、无效 JSON 与非歌单结构", () => {
  assert.throws(() => parseLxText(""), /文件内容为空/);
  assert.throws(() => parseLxText("   \n"), /文件内容为空/);
  assert.throws(() => parseLxText("{broken"), /不是有效的 JSON/);
  assert.throws(() => parseLxText("123"), /没有歌单数据/);
  assert.throws(() => inspectLxPayload({ type: "playListPart_v2", data: { name: "空", list: [] } }), /没有找到可导入的曲目/);
  assert.throws(() => inspectLxPayload({ data: "bad" }), /没有找到可导入的曲目/);
});

test("跳过非对象曲目与空歌单并给出计数", () => {
  const root = {
    type: "playListPart_v2",
    data: {
      name: "混合",
      list: [null, "bad", { name: "Keep", source: "wy", meta: { songId: "1" } }, 12]
    }
  };
  const summary = inspectLxPayload(root);
  assert.equal(summary.trackCount, 1);
  assert.equal(summary.skippedTracks, 3);
  const multi = inspectLxPayload({
    type: "playList_v2",
    data: [
      { name: "空歌单", list: [] },
      { name: "有效", list: [{ name: "Keep", source: "wy", meta: { songId: "1" } }] }
    ]
  });
  assert.equal(multi.playlists.length, 1);
  assert.equal(multi.skippedPlaylists, 1);
});

test("曲目上限会拦截过大的分享数据", () => {
  const list = Array.from({ length: 4 }, (_, index) => ({ name: `T${index}`, source: "wy", meta: { songId: String(index + 1) } }));
  assert.throws(() => inspectLxPayload({ name: "x", list }, { maxTracks: 3 }), /超过 3 首上限/);
  assert.equal(inspectLxPayload({ name: "x", list }, { maxTracks: 4 }).trackCount, 4);
});

test("语言键名称、来源名称与文件名", () => {
  assert.equal(lxDisplayName("list__name_default"), "试听列表");
  assert.equal(lxDisplayName("list__name_love"), "我的收藏");
  assert.equal(lxDisplayName("自定义"), "自定义");
  const summary = inspectLxPayload({ name: "list__name_love", list: [{ name: "A", source: "wy", meta: { songId: "1" } }] });
  assert.equal(summary.playlists[0].name, "我的收藏");
  assert.equal(summary.playlists[0].rawName, "list__name_love");
  assert.equal(lxSourceName("wy"), "网易云音乐");
  assert.equal(lxSourceName("custom"), "custom");
  assert.equal(lxSourceName(""), "未知来源");
  assert.equal(lxJsonFileName('a/b:c*?"<>|'), "lx_list_a_b_c______.json");
  assert.equal(lxJsonFileName(""), "lx_list_playlist.json");
});

test("JSON 序列化可往返且大小计算正确", () => {
  const root = sampleRoot();
  const pretty = serializeLxJson(root);
  assert.ok(pretty.includes("\n  "));
  assert.deepEqual(JSON.parse(pretty), root);
  const compact = compactLxJson(root);
  assert.ok(!compact.includes("\n"));
  assert.deepEqual(JSON.parse(compact), root);
  assert.equal(utf8ByteLength("你好"), 6);
  assert.equal(utf8ByteLength("abc"), 3);
});
