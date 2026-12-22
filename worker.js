import { handleApiRequest, handleStreamRequest, preflight } from "./functions/_lib/bili-proxy.js";
import { handleLxmcRequest } from "./functions/_lib/lxmc-share.js";
import { handlePixivDownloadRequest } from "./functions/_lib/pixiv-download.js";

const API_PREFIX = "/bilibili-api";

const STREAM_PATH = "/bilibili-stream";

const LXMC_API_PREFIX = "/lxmc-api";

const PIXIV_DOWNLOAD_PATH = "/pixiv-download";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const {pathname} = url;
    if (pathname === PIXIV_DOWNLOAD_PATH) {
      return handlePixivDownloadRequest(request, url);
    }
    const isLxmcApi = pathname === LXMC_API_PREFIX || pathname.startsWith(`${LXMC_API_PREFIX}/`);
    if (isLxmcApi) {
      const rest = pathname.slice(LXMC_API_PREFIX.length).replace(/^\/+/, "");
      const segments = rest ? rest.split("/").filter(Boolean) : [];
      return handleLxmcRequest(request, url, segments, env);
    }
    const isApi = pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`);
    const isStream = pathname === STREAM_PATH;
    if (!isApi && !isStream) {
      return env.ASSETS.fetch(request);
    }
    if (request.method === "OPTIONS") {
      return preflight(request, url);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("method not allowed", {
        status: 405
      });
    }
    if (isApi) {
      const rest = pathname.slice(API_PREFIX.length).replace(/^\/+/, "");
      const segments = rest ? rest.split("/").filter(Boolean) : [];
      return handleApiRequest(request, url, segments);
    }
    return handleStreamRequest(request, url);
  }
};
