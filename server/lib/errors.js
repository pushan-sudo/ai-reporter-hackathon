// 统一的错误格式。所有接口出错时都返回：
//   HTTP 状态码 + { "error": { "code": "错误码", "message": "给用户看的中文提示" } }
// 错误码列表见 docs/接口约定.md。归属：主力。

export class AppError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const Errors = {
  badInput: (msg = "请求内容不完整") => new AppError("BAD_INPUT", msg, 400),
  noKey: (which) => new AppError("NO_KEY", `服务器还没有配置${which}密钥`, 503),
  quota: (msg = "今天的额度用完了，可以改为粘贴问题") => new AppError("QUOTA_EXCEEDED", msg, 429),
  upstream: (msg = "外部服务暂时不可用，请稍后重试") => new AppError("UPSTREAM_ERROR", msg, 502),
  timeout: (msg = "响应超时，请重试") => new AppError("UPSTREAM_TIMEOUT", msg, 504),
  llmFormat: () => new AppError("LLM_FORMAT", "AI 返回的内容格式不对，请重试", 502),
  notImplemented: (what) => new AppError("NOT_IMPLEMENTED", `「${what}」还在开发中`, 501),
};

// Express 路由包装：async 函数里 throw 的错误统一交给 sendError
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function sendError(res, err) {
  const known = err instanceof AppError;
  if (!known) console.error("[未预期的错误]", err?.message || err); // 只打印消息，不打印请求内容和密钥
  const status = known ? err.status : 500;
  const body = { error: { code: known ? err.code : "INTERNAL", message: known ? err.message : "服务器出错了，请重试" } };
  if (res.headersSent) {
    // 流式输出途中出错：用 SSE 事件告诉前端
    try { res.write(`event: error\ndata: ${JSON.stringify(body.error)}\n\n`); res.end(); } catch {}
    return;
  }
  res.status(status).json(body);
}
