import { handleApiRequest } from "../_lib/bili-proxy.js";

export async function onRequest(context) {
  const {request, params} = context;
  const url = new URL(request.url);
  const segments = Array.isArray(params.path) ? params.path : params.path ? [ params.path ] : [];
  return handleApiRequest(request, url, segments);
}
