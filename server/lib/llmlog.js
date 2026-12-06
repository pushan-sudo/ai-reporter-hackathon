// 本地调试页：浏览器打开 http://localhost:3000/debug，实时看每次发给大模型的内容和它的回答。归属：主力。
// 只有 .env 里 DEBUG_LLM=1 时才挂上（server/index.js 里判断）；部署到 AI Works 时 DEBUG_LLM=0，线上没有这个页面。
// 记录只放在内存里（最近 200 次），重启服务就清空；同时照旧写进 logs/llm-日期.md。

import { Router } from "express";

const MAX = 200;
const calls = [];
let seq = 0;

// llm.js 每次调用完都会调这个（只在 DEBUG_LLM=1 时）
export function recordCall({ tag, messages, output, ms, thinking, error }) {
  calls.push({
    id: ++seq,
    at: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(11, 19),
    tag: tag || "未命名任务",
    ms,
    thinking: Boolean(thinking),
    error: error || "",
    messages: messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : JSON.stringify(m.content) })),
    output: output ?? "",
  });
  if (calls.length > MAX) calls.splice(0, calls.length - MAX);
}

const router = Router();

// GET /api/debug/llm?after=编号 → 这个编号之后的新记录
router.get("/api/debug/llm", (req, res) => {
  const after = Number(req.query.after) || 0;
  res.json({ calls: calls.filter((c) => c.id > after) });
});
router.post("/api/debug/llm/clear", (req, res) => { calls.length = 0; res.json({ ok: true }); });

router.get("/debug", (req, res) => res.type("html").send(PAGE));

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>调试：大模型调用记录</title>
<style>
body{margin:0;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#f5f2ed;color:#222d40}
header{position:sticky;top:0;z-index:2;background:#233957;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header h1{font-size:16px;margin:0;flex:1}
header button,header label{font:inherit;font-size:13px;background:#fff2;color:#fff;border:1px solid #fff5;border-radius:8px;padding:4px 10px;cursor:pointer}
header input{vertical-align:middle}
main{max-width:1100px;margin:0 auto;padding:12px 16px 40px}
.tip{color:#626b79;font-size:13px;margin:4px 0 12px}
.call{background:#fff;border:1px solid #dedbd5;border-radius:12px;margin:10px 0;overflow:hidden}
.call.err{border-color:#d9a09a}
.head{display:flex;gap:10px;align-items:baseline;padding:10px 14px;cursor:pointer;flex-wrap:wrap}
.head b{font-size:15px}
.meta{color:#626b79;font-size:12px}
.slow{color:#9c5044;font-weight:700}
.body{display:none;border-top:1px solid #eee;padding:8px 14px 14px}
.call.open .body{display:block}
h3{font-size:13px;margin:12px 0 4px;color:#4c5a6d}
pre{margin:0;white-space:pre-wrap;word-break:break-word;background:#f6f7f9;border-radius:8px;padding:10px 12px;font:12.5px/1.65 ui-monospace,Menlo,Consolas,monospace;max-height:520px;overflow:auto}
details summary{cursor:pointer;color:#234d82;font-size:13px;margin:10px 0 4px}
.out{background:#eef6ef}
.errbox{background:#fbeceb;color:#783e3a}
.summary{color:#3d4a5c;font-size:13px;padding:0 14px 10px;cursor:pointer}
</style></head><body>
<header><h1>大模型调用记录（最新的在最上面）</h1>
<label><input type="checkbox" id="pause"> 暂停刷新</label>
<label><input type="checkbox" id="sys"> 默认展开系统提示词</label>
<button id="clear">清空</button></header>
<main>
<p class="tip">只在本地、.env 里 DEBUG_LLM=1 时有这个页面。另开一个标签页正常用网站，这里每 2 秒自动刷新。点一条看完整的输入和输出；系统提示词（规则）很长，默认折叠。重启服务后记录清空（logs 文件夹里还有）。</p>
<div id="list"></div>
</main>
<script>
const list = document.getElementById("list");
let last = 0;
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function pretty(text) {
  const t = String(text || "").replace(/^\\\`\\\`\\\`(?:json)?\\s*/i, "").replace(/\\s*\\\`\\\`\\\`\\s*$/, "").trim();
  try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return text; }
}
// 一句话摘要：JSON 输出里的 question / 卡片数 / 问题数，看列表就知道大概
function brief(c) {
  try {
    const o = JSON.parse(String(c.output).replace(/^\\\`\\\`\\\`(?:json)?\\s*/i, "").replace(/\\s*\\\`\\\`\\\`\\s*$/, ""));
    const parts = [];
    if (o.question) parts.push("问：" + o.question);
    if (Array.isArray(o.cards)) parts.push("卡片 " + o.cards.length + " 张");
    if (Array.isArray(o.issues)) parts.push("查出 " + o.issues.length + " 处");
    if (o.text) parts.push(String(o.text).slice(0, 60));
    if (o.summary) parts.push(String(o.summary).slice(0, 60));
    return parts.join(" · ");
  } catch { return String(c.output || "").replace(/\\s+/g, " ").slice(0, 80); }
}
function render(c) {
  const div = document.createElement("div");
  div.className = "call" + (c.error ? " err" : "");
  const sys = c.messages.filter((m) => m.role === "system");
  const rest = c.messages.filter((m) => m.role !== "system");
  const openSys = document.getElementById("sys").checked ? " open" : "";
  div.innerHTML =
    '<div class="head"><b>' + esc(c.tag) + '</b><span class="meta">' + c.at + " · <span class='" + (c.ms > 8000 ? "slow" : "") + "'>" + (c.ms / 1000).toFixed(1) + " 秒</span> · 思考" + (c.thinking ? "开" : "关") + " · #" + c.id + "</span>" + (c.error ? '<span class="slow">出错：' + esc(c.error) + "</span>" : "") + "</div>" +
    '<div class="summary">' + esc(brief(c)) + "</div>" +
    '<div class="body">' +
    sys.map((m) => "<details" + openSys + "><summary>系统提示词（规则，" + m.content.length + " 字）</summary><pre>" + esc(m.content) + "</pre></details>").join("") +
    rest.map((m) => "<h3>发给模型的（" + (m.role === "user" ? "用户消息" : m.role === "assistant" ? "模型上一次的回答" : m.role) + "）</h3><pre>" + esc(m.content) + "</pre>").join("") +
    "<h3>模型的回答</h3><pre class='" + (c.error ? "errbox" : "out") + "'>" + esc(c.error ? c.error : pretty(c.output)) + "</pre></div>";
  div.querySelector(".head").onclick = div.querySelector(".summary").onclick = () => div.classList.toggle("open");
  return div;
}
async function poll() {
  if (!document.getElementById("pause").checked) {
    try {
      const r = await fetch("/api/debug/llm?after=" + last).then((x) => x.json());
      for (const c of r.calls) { list.prepend(render(c)); last = Math.max(last, c.id); }
    } catch {}
  }
  setTimeout(poll, 2000);
}
document.getElementById("clear").onclick = async () => { await fetch("/api/debug/llm/clear", { method: "POST" }); list.textContent = ""; };
poll();
</script></body></html>`;

export default router;
