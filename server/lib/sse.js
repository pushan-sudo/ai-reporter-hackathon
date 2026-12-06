// SSE（服务器推送）小工具：用于成稿等需要边生成边显示的接口。归属：主力。
// 前端收到的事件：delta（一段新文字）、done（最终结果）、error（出错）。

export function openSse(res) {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // 防止代理缓存整段输出
  res.flushHeaders?.();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000); // 防止长时间无数据被断开
  res.on("close", () => clearInterval(ping));
  return {
    delta: (text) => send("delta", { text }),
    done: (result) => { send("done", result); clearInterval(ping); res.end(); },
  };
}
