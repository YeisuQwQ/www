import { handlePixivDownloadRequest } from "./_lib/pixiv-download.js";

export async function onRequest(context) {
  const { request } = context;
  return handlePixivDownloadRequest(request, new URL(request.url));
}
