import { handleStreamRequest } from "./_lib/bili-proxy.js";

export async function onRequest(context) {
  const {request} = context;
  return handleStreamRequest(request, new URL(request.url));
}
