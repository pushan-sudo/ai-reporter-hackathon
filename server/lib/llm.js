// 大模型调用（OpenAI 兼容格式，默认 DeepSeek）。归属：主力。
// 换模型只改 .env：LLM_BASE_URL、LLM_API_KEY、LLM_MODEL。

import { appendFile, mkdir } from "node:fs/promises";
import { Errors } from "./errors.js";
import { config } from "../config.js";
import { recordCall } from "./llmlog.js";

// 调试记录：.env 里 DEBUG_LLM=1 时，把每次调用的输入、输出、用时写进 logs/llm-日期.md（只在本地用），
// 同时放进调试页 http://localhost:3000/debug（12/3 加，见 lib/llmlog.js）。
// 文件里有采访内容，不会上传（.gitignore 已排除 logs/）；部署到 AI Works 时保持 DEBUG_LLM=0。
async function debugLog({ tag, messages, output, ms, thinking, error }) {
  if (!config.debugLlm) return;
  recordCall({ tag, messages, output, ms, thinking, error });
  try {
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const time = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(11, 19);
    const dir = new URL("../../logs/", import.meta.url);
    await mkdir(dir, { recursive: true });
    const parts = [`\n## ${time} · ${tag || "未命名任务"} · ${ms} ms · 思考${thinking ? "开" : "关"}${error ? " · 出错：" + error : ""}\n`];
    for (const m of messages) parts.push(`### 输入（${m.role}）\n\n\`\`\`\n${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}\n\`\`\`\n`);
    parts.push(`### 输出\n\n\`\`\`\n${output ?? ""}\n\`\`\`\n`);
    await appendFile(new URL(`llm-${day}.md`, dir), parts.join("\n"));
  } catch { /* 写不了文件（比如在 AI Works 上）就跳过 */ }
}

const cfg = () => ({
  base: config.llmBaseUrl,
  key: config.llmApiKey,
  model: config.llmModel,
  timeout: config.llmTimeoutMs,
});

export const llmReady = () => Boolean(cfg().key);
export const llmModel = () => cfg().model;

// 12/5：采访可以分开选模型，已有调用沿用全局模型。
function body({ messages, json, thinking, temperature, stream, model = config.llmModel }) {
  const b = { model, messages, stream: Boolean(stream) };
  if (json) b.response_format = { type: "json_object" };
  if (temperature !== undefined) b.temperature = temperature;
  // DeepSeek 默认打开思考模式；追问、过滤等要快的任务关掉（实测约 0.8 秒）
  if (/deepseek/i.test(cfg().base)) b.thinking = { type: thinking ? "enabled" : "disabled" };
  return b;
}

async function post(payload, signal, timeoutMs) {
  const { base, key } = cfg();
  const timeout = timeoutMs || cfg().timeout;
  if (!key) throw Errors.noKey("大模型");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  signal?.addEventListener?.("abort", () => ctrl.abort());
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(`[大模型] HTTP ${res.status}：${text.slice(0, 200)}`);
      if (res.status === 402 || res.status === 429) throw Errors.quota("大模型额度或频率受限，请稍后重试");
      throw Errors.upstream("AI 服务暂时不可用，请重试");
    }
    return { res, timer };
  } catch (e) {
    clearTimeout(timer);
    if (e.name === "AbortError") throw Errors.timeout();
    if (e.code && e.status) throw e; // 已经是我们自己的错误（额度、上游出错）
    // 网络连不上大模型服务（fetch failed 等）：按上游出错处理，前端会提示重试
    console.error(`[大模型] 网络错误：${e.message}`);
    throw Errors.upstream("AI 服务暂时连不上，请重试");
  }
}

// 普通调用。json=true 时返回解析好的对象；格式不对自动重试一次
// timeoutMs：这一次调用最多等多久（不传就用 config 里的默认值）
export async function chat({ messages, json = false, thinking = false, temperature, tag, timeoutMs, model, retryJson = true }) {
  // 12/5：采访自己分配剩余时间，避免 JSON 格式错误时再等一次完整超时。
  const attempts = retryJson ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const started = Date.now();
    let text = "";
    try {
      const { res, timer } = await post(body({ messages, json, thinking, temperature, model }), undefined, timeoutMs);
      const data = await res.json().finally(() => clearTimeout(timer));
      text = data?.choices?.[0]?.message?.content ?? "";
    } catch (e) {
      await debugLog({ tag, messages, output: "", ms: Date.now() - started, thinking, error: e.message });
      throw e;
    }
    await debugLog({ tag: attempt ? `${tag}（重试）` : tag, messages, output: text, ms: Date.now() - started, thinking });
    if (!json) return text;
    const parsed = parseJson(text);
    if (parsed) return parsed;
    if (attempt + 1 < attempts) console.error("[大模型] JSON 格式不对，重试一次");
  }
  throw Errors.llmFormat();
}

// 流式调用：每收到一段文字就调用 onDelta(text)，最后返回完整文字
export async function chatStream({ messages, thinking = false, temperature, onDelta, signal, tag, model }) {
  const started = Date.now();
  const { res, timer } = await post(body({ messages, thinking, temperature, stream: true, model }), signal);
  let full = "";
  let buf = "";
  try {
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
          if (delta) { full += delta; onDelta?.(delta); }
        } catch { /* 忽略不完整的行 */ }
      }
    }
  } catch (e) {
    if (e.name === "AbortError") throw Errors.timeout();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  await debugLog({ tag, messages, output: full, ms: Date.now() - started, thinking });
  return full;
}

export function parseJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(cleaned); } catch { return null; }
}
