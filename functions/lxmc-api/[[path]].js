import { handleLxmcRequest } from "../_lib/lxmc-share.js";

export async function onRequest(context) {
  const { request, params, env } = context;
  const url = new URL(request.url);
  const segments = Array.isArray(params.path) ? params.path : params.path ? [ params.path ] : [];
  return handleLxmcRequest(request, url, segments, env);
}
