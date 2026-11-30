# B站视频下载 · 接口代理部署说明

## 当前线上架构

```
浏览器 (www.yeisu.cn)
   │
   ├─ 接口 https://bili.yeisu.cn/bilibili-api/*
   │     └─ Cloudflare DNS/隧道 → cloudflared（OpenWrt 路由器）
   │           └─ nginx 127.0.0.1:8088 → api.bilibili.com（出口＝家庭宽带 IP）
   │
   └─ 视频流 /bilibili-stream（Cloudflare Worker 直接转发 B站 CDN）
```

- **接口代理**跑在 `192.168.1.254`（OpenWrt 25.12.5 / armv7l）的 nginx 上
  - 配置文件：`/etc/nginx/conf.d/bili-proxy.conf`
  - 监听：`127.0.0.1:8088`（只对本机与隧道开放，不对外暴露端口）
- 通过已有的 Cloudflare Tunnel（`onecloud`）暴露为 `bili.yeisu.cn`
  - 不需要在路由器上做端口映射
  - 出口是家庭宽带 IP，**不受 B站 对 Cloudflare 网段的封禁影响**
- **视频流**仍由 Cloudflare Worker 的同源 `/bilibili-stream` 转发
  - 速度快，且不占用家庭宽带的上传带宽

### 开机自启

| 服务 | 自启方式 | 状态 |
| --- | --- | --- |
| nginx | `/etc/rc.d/S80nginx`（procd） | 已启用 |
| cloudflared | `/etc/rc.d/S99cloudflared`（procd） | 已启用 |

配置放在 `/etc/nginx/conf.d/`（持久化分区），重启后自动加载。

> `/etc/nginx/uci.conf` 每次启动会被重新生成，**不要**把规则写进去，
> 一律放 `conf.d/` 下的独立文件。

### 安全限制

- 接口只放行 `/bilibili-api/x/` 命名空间，其余返回 403
- 流代理只放行 `https` + B站 CDN 白名单
  （`*.bilivideo.com` / `*.bilivideo.cn` / `*.hdslb.com` / `*.bilibili.com`）
- 并发限制：接口每 IP 20 个连接，视频流每 IP 4 个连接
- 不携带、不存储任何账号 Cookie

---

## 为什么接口不能放在 Cloudflare

实测（2026-11，从 Cloudflare Worker 发起）：

| 目标 | 结果 |
| --- | --- |
| `api.bilibili.com/x/web-interface/view` | `412` · `{"code":-412,"message":"request was banned"}` |
| `api.bilibili.com/x/frontend/finger/spi` | 同上 412 |
| `www.bilibili.com/`（连 HTML 都拦） | 同上 412 |
| `app.bilibili.com` / `api.biliapi.net` / `api.vc.bilibili.com` | 全部 412 |
| **视频流 CDN**（bilivideo.com） | 可达，代理转发正常 |

同一个请求在本机用相同 UA 是 `code:0`，所以是**按网段封禁**，
不是 UA / Cookie / 签名问题，加 `buvid3` 也没用。

视频流那边另有一个坑：B站 CDN 分两类节点。

| 节点 | `Access-Control-Allow-Origin` | 浏览器能否直连 |
| --- | --- | --- |
| `cn-*` / `cdn-*` | `*` | 可以 |
| `upos-*` | 无 | 不行 |

同一视频多次取流会在两类节点间轮换，所以前端做了三层处理：
**重试挑友好节点 → 备用地址 → 流代理兜底**。

---

## 路由器上的 nginx 配置

完整文件见 `/etc/nginx/conf.d/bili-proxy.conf`，核心内容：

```nginx
server {
    listen 127.0.0.1:8088;

    location /bilibili-api/ {
        if ($uri !~ "^/bilibili-api/x/") { return 403; }

        # 关键：不透传浏览器请求头（见下节说明）
        proxy_pass_request_headers off;

        proxy_pass https://api.bilibili.com/;
        proxy_ssl_server_name on;
        proxy_set_header Host            api.bilibili.com;
        proxy_set_header Referer         "https://www.bilibili.com/";
        proxy_set_header User-Agent      $http_user_agent;
        proxy_set_header Accept          "application/json, text/plain, */*";
        proxy_set_header Accept-Encoding "";
        proxy_hide_header Access-Control-Allow-Origin;
        add_header Access-Control-Allow-Origin "*" always;
    }

    location = /bilibili-stream {
        if ($arg_url !~ "^https://[A-Za-z0-9.-]+\.(bilivideo\.com|bilivideo\.cn|bilibili\.com|hdslb\.com)/") {
            return 403;
        }
        resolver 127.0.0.1 valid=60s;
        set $target $arg_url;
        proxy_pass $target;
        proxy_ssl_server_name on;
        proxy_buffering off;
    }
}
```

### 必须丢弃浏览器的请求头（重要）

浏览器发跨域请求时会自动带上 `Origin: https://www.yeisu.cn`，
如果原样转发给 B站，会被直接判定为盗链/风控：

| 请求 | 结果 |
| --- | --- |
| `curl`（无 Origin） | `200` · `code:0` |
| 带 `Origin: https://www.yeisu.cn` | **`403` / `412`**，返回 HTML 拦截页 |
| 带 Origin + `Sec-Fetch-*` 全套 | 同上 |

这就是「`curl` 测试正常、浏览器打开却报 412」的原因。

解决办法是 `proxy_pass_request_headers off;` —— 完全丢弃客户端请求头，
再用 `proxy_set_header` 只发白名单里的那几个（`Host` / `Referer` / `User-Agent` / `Accept`）。

同一原则也适用于 Node 版代理：`tools/bili-api-proxy.mjs` 本来就是显式传头，天然没这个问题。

修改后执行：

```sh
nginx -t -c /etc/nginx/uci.conf && nginx -s reload -c /etc/nginx/uci.conf
```

---

## 换一台机器部署（备用方案）

如果路由器挂了，`tools/bili-api-proxy.mjs` 可以在任意能访问 B站 的机器上跑：

```bash
node tools/bili-api-proxy.mjs          # 默认 8788
PORT=9000 node tools/bili-api-proxy.mjs
```

然后在页面右上角「接口设置」里把「接口代理」改成那台机器的地址即可，
页面本身就支持自定义，无需改代码。

---

## 验证是否生效

```sh
curl -s "https://bili.yeisu.cn/bilibili-api/x/web-interface/view?bvid=BV1GJ411x7h7"
```

- 返回 `{"code":0,...}` → 正常
- 返回 `-412` → 出口 IP 被判定为数据中心
- 返回 403 → 路径不在 `x/` 下，或 Referer 没设
- 返回 502/504 → 路由器 nginx 或隧道不通

页面里也有「接口设置 → 测试连通」按钮。

---

## 常见问题

**Q：能下载 1080P 吗？**
A：匿名最高 720P（`platform=html5` 的 MP4）。1080P 以上需要登录 Cookie，
不建议把账号 Cookie 放到前端或代理里。

**Q：为什么优先 MP4 而不是 DASH？**
A：DASH 音视频分离，浏览器无法合并。遇到只有 DASH 的视频，
工具会分别下载视频轨与音频轨并提示：

```bash
ffmpeg -i video.mp4 -i audio.m4a -c copy output.mp4
```

**Q：下载地址有效期？**
A：B站取流地址约 120 分钟过期，重新点「获取清晰度」即可。

**Q：家里宽带会被刷满吗？**
A：只有接口请求走家庭宽带（体积很小）；视频流走 Cloudflare，
不占家庭上传带宽。流代理另有每 IP 4 并发限制。
