# LXMC 转 JSON 与 1 小时临时链接

这是 `www` 站点里的洛雪音乐歌单工具，页面地址是 `/lxmc.html`。它把 `.lxmc` 转成明文 JSON，供 Olbyine 音乐导入；也可以把解析后的 JSON 保存到 Cloudflare KV，生成一条 1 小时后自动失效的链接。

## 功能

- 浏览器本地解压 `.lxmc`（gzip 压缩的 UTF-8 JSON），并格式化为可读 JSON。
- 直接读取明文 `.json`，自动处理 UTF-8 BOM 和旧版双重序列化。
- 支持 `playListPart_v2`、`playList_v2`、`playList`、歌单数组、纯曲目数组等常见结构。
- 展示歌单名称、曲目数量、音源分布和前 100 首曲目预览。
- 一键下载完整 JSON、复制完整 JSON。
- 一键生成 1 小时临时链接；有效期内可以重复导入，到期自动失效。
- 不修改原始曲目字段，网易云（`wy`）与酷我（`kw`）的原始 ID 会保留给 Olbyine 使用。

## 使用流程

1. 打开 `https://www.yeisu.cn/lxmc.html`。
2. 选择或拖入 `.lxmc` / `.json` 歌单文件。
3. 在“转换结果”中下载 JSON，或点击“生成 1 小时临时链接”。
4. 打开 Olbyine，进入“洛雪音乐” → “我的歌单”。
5. 点右上角的“导入 .lxmc”图标，在导入框中粘贴临时链接，点击“导入”。

Olbyine 本身也支持直接导入 `.lxmc`。这个工具主要用于得到明文 JSON，或者把歌单变成一条可以直接粘贴的临时链接。

## 启用临时链接

本地转换不需要任何服务端配置。只有“生成 1 小时临时链接”依赖 Cloudflare KV 绑定 `LXMC_SHARES`。未绑定时页面仍可正常转换和下载，点击生成链接会提示“临时链接服务尚未启用”。

### 使用 Wrangler 部署 Worker

仓库已有 `worker.js` 与 `wrangler.toml`。先创建 KV 命名空间：

```powershell
npx wrangler kv namespace create LXMC_SHARES
```

把命令输出里的 `id` 填到 `wrangler.toml`：

```toml
[[kv_namespaces]]
binding = "LXMC_SHARES"
id = "这里填刚创建的 KV 命名空间 id"
```

然后部署：

```powershell
npx wrangler deploy
```

Wrangler 4 也可以使用 `--update-config` 自动把绑定写进配置：

```powershell
npx wrangler kv namespace create LXMC_SHARES --binding LXMC_SHARES --update-config
```

### 使用 Cloudflare Pages 或 Dashboard 部署

仓库同时包含 Pages Function 包装器 `functions/lxmc-api/[[path]].js`，`_routes.json` 也已经包含 `/lxmc-api/*`。

如果通过 Cloudflare 控制台或 Git 集成部署，请在项目的 Settings → Bindings 中添加 KV namespace 绑定：

- Variable name：`LXMC_SHARES`
- KV namespace：选择刚创建的命名空间（例如 `LXMC_SHARES`）

保存后重新部署即可。Workers 项目则在 Settings → Bindings 中绑定同名变量，或使用上面的 `wrangler.toml` 方式。

## 临时链接接口

### `POST /lxmc-api/shares`

请求体是歌单 JSON，`Content-Type: application/json`。只接受同源页面发起的浏览器请求。成功返回 `201`：

```json
{
  "code": 0,
  "id": "随机链接 ID",
  "url": "https://www.yeisu.cn/lxmc-api/shares/随机链接 ID",
  "expiresAt": "2026-12-20T07:00:00.000Z",
  "expiresAtMs": 1797750000000,
  "ttl": 3600,
  "summary": {
    "format": "playListPart_v2",
    "playlists": [],
    "trackCount": 1668,
    "sources": []
  }
}
```

### `GET /lxmc-api/shares/:id`

返回 `application/json; charset=utf-8` 的歌单 JSON。链接不存在、已过期或 ID 非法时返回 `404`。响应使用 `Cache-Control: no-store`，避免过期后仍被缓存读取。`HEAD` 也可用，只返回响应头。

## 限制

| 项目 | 限制 |
| --- | --- |
| 浏览器读取的输入文件 | 16 MB |
| 本地解压 / 本地 JSON | 32 MB |
| 临时链接 JSON | 8 MB（Olbyine 的远程拉取上限是 9 MB） |
| 临时链接曲目数 | 20,000 首 |
| 临时链接有效期 | 3600 秒（1 小时） |
| 存储位置 | Cloudflare KV，绑定名 `LXMC_SHARES` |

只有点击“生成临时链接”时，歌单 JSON 才会离开浏览器并写入 KV。临时链接使用 144 位随机 ID，不能枚举；但有效期内任何拿到链接的人都可以读取，请只分享不敏感的歌单。

## 本地测试

需要 Node.js 20 或更新版本：

```powershell
npm test
```

等价命令：

```powershell
node --test tests/lxmc-core.test.mjs tests/lxmc-share.test.mjs
```

测试覆盖格式解析、摘要统计、输入校验、KV 读写、TTL、过期处理、CORS、Worker 路由和 Pages Function 包装器。
