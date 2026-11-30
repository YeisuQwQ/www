import { handleApiRequest, handleStreamRequest, preflight } from "./functions/_lib/bili-proxy.js";

const API_PREFIX = "/bilibili-api";

const STREAM_PATH = "/bilibili-stream";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const {pathname} = url;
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
