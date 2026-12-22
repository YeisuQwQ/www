# Pixiv 作品浏览与下载分流

## 流量路径

```
浏览元数据 / 预览图（小图、中图、大图）
  浏览器 → https://bili.yeisu.cn/pxiv/*
    → Cloudflare Tunnel（onecloud）
    → OpenWrt nginx 127.0.0.1:8088
    → https://api.pxve.cc/*

下载原图 / 打包下载
  浏览器 → https://www.yeisu.cn/pixiv-download?url=<Pixiv 原图地址>
    → Cloudflare Worker
    → https://i.pximg.net/*（直连，带 Pixiv Referer）
    → 失败时回退到 https://api.pxve.cc/pid/<pid>_<part>_o
```

下载图片不经过家里的 OpenWrt 路由器，不占家庭宽带上行。

## 下载接口

`GET /pixiv-download?url=<encoded original image URL>`

- 只允许 `https://i.pximg.net` 下的 Pixiv 图片路径，不是开放代理
- 校验图片路径与文件名，只接受原图、`img-master` 等 Pixiv 图片地址
- 支持 `GET`、`HEAD`、`OPTIONS`
- 返回 `Content-Disposition: attachment`，浏览器点击即可下载
- 返回 `Access-Control-Allow-Origin: *`，便于前端 `fetch` 后打包 ZIP
- 响应头 `X-Pixiv-Download-Source` 标明 `pixiv` 直连或 `pxve` 回退

## 页面行为

- 预览画质只提供小图 `s`、中图 `m`、大图 `l`，默认中图，全部走 `bili.yeisu.cn/pxiv`
- 点击图片或“打包下载原图”走 `www.yeisu.cn/pixiv-download`
- 下载使用接口返回的 `meta_pages[].image_urls.original`（单图使用 `meta_single_page.original_image_url`）
- 如果某个作品的接口没有返回原图地址，会退回到该作品的 `large` 地址

## 路由器 nginx

`bili.yeisu.cn` 的隧道入口依赖 OpenWrt 上的 nginx（`127.0.0.1:8088`）。如果页面整体报 `502 Bad Gateway`，先在路由器执行：

```sh
/etc/init.d/nginx status
nginx -t -c /etc/nginx/uci.conf
/etc/init.d/nginx start
```

配置位于 `/etc/nginx/conf.d/bili-proxy.conf`，开机自启链接为 `/etc/rc.d/S80nginx`。

## 测试

```powershell
npm test
```

下载通道测试位于 `tests/pixiv-download.test.mjs`。
