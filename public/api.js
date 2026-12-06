// 前端调用后端接口的唯一入口。归属：主力。
// 模拟数据开关：网址后面加 ?mock=1（例如 http://localhost:3000/?mock=1），不连后端也能走完整个流程。
// 模拟数据只用于开发调试，正式上线不会打开。

import * as mock from "./mock.js";

export const MOCK = new URLSearchParams(location.search).has("mock");
// 12/5：网址标了 v=1 时省略 version，让服务器按旧协议回答。
export const REQUEST_INTERVIEW2 = new URLSearchParams(location.search).get("v") !== "1";

export class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// 请求超过 5 秒还没回来就发一个 air:slow 事件（页面提示「服务器刚醒」；线上服务休眠后第一次请求会慢）
function slowTimer() { return setTimeout(() => document.dispatchEvent(new Event("air:slow")), 5000); }

export async function request(path, body) {
  let res;
  const slow = slowTimer();
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("NETWORK", "网络连接失败，请检查网络后重试");
  } finally {
    clearTimeout(slow);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.code || "HTTP_" + res.status, data?.error?.message || "服务器出错了，请重试");
  return data;
}

// 读取 SSE 流：onDelta(text) 收到一段文字；结束时返回 done 事件的数据
async function stream(path, body, onDelta) {
  let res;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError("NETWORK", "网络连接失败，请检查网络后重试");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error?.code || "HTTP_" + res.status, data?.error?.message || "服务器出错了，请重试");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let result = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const event = (raw.match(/^event: (.*)$/m) || [])[1];
      const dataLine = (raw.match(/^data: (.*)$/m) || [])[1];
      if (!event || !dataLine) continue;
      const data = JSON.parse(dataLine);
      if (event === "delta") onDelta?.(data.text);
      else if (event === "done") result = data;
      else if (event === "error") throw new ApiError(data.code || "STREAM", data.message || "生成中断了，请重试");
    }
  }
  if (!result) throw new ApiError("STREAM", "生成中断了，请重试");
  return result;
}

export const api = {
  presets: () => (MOCK ? mock.presets() : request("/api/presets")),
  questions: (topic) => (MOCK ? mock.questions(topic) : request("/api/questions", { topic })),
  // 12/4：顺带传问题链接（同学甲接「问题下的回答」接口时用；她的 /api/others 现在只读 title，多传不影响）
  // 12/4：题库片段和用户点的那段一起传，后端和问题下的回答一起分类别、同一类只给 1 条
  others: (title, url, snippets = [], angle = "") => (MOCK ? mock.others(title) : request("/api/others", { title, ...(url ? { url } : {}), snippets, angle })),
  // 第二版：带上已有的素材卡（cards）和用户点「我也是」的那段（angle），返回里多了这一轮的卡片和采访进度
  // homework：第一问才传，这个问题下已有回答的样子（记者「做过功课」那句只能根据它说），返回里的 lead 就是那句
  next: (question, turns, cards = [], angle = "", homework = "", outline = null, state = {}) => {
    const v2 = REQUEST_INTERVIEW2 ? { version: 2, notes: state.notes, profile: state.profile } : {};
    return MOCK ? mock.next(question, turns, cards, angle, homework, outline, v2) : request("/api/interview/next", { question, turns, cards, angle, homework, ...(outline ? { outline } : {}), ...v2 });
  },
  // 采访提纲（12/4）：{ok, lead, points:[{id, name, ask, options, example}]}
  outline: (question, angle, snippets, noOthers, url) => (MOCK ? mock.outline(question, angle, snippets, noOthers, REQUEST_INTERVIEW2) : request("/api/outline", { question, angle, snippets, noOthers, ...(url ? { url } : {}), ...(REQUEST_INTERVIEW2 ? { version: 2 } : {}) })),
  // extra：{ cards, style }。带素材卡时按卡片写稿（第二版）
  draft: (question, turns, format, onDelta, extra = {}) => (MOCK ? mock.draft(question, turns, format, onDelta, extra) : stream("/api/draft", { question, turns, format, ...extra }, onDelta)),
  // only：只抽这几轮（核查补问的回答）；不传就抽还没有卡的所有轮次
  cards: (question, turns, cards, only) => (MOCK ? mock.cards(question, turns, cards, only) : request("/api/cards", { question, turns, cards, ...(only ? { only } : {}) })),
  // 核查补问之后，按用户的回答只重写那一段（第二版）
  rewritePara: (question, turns, cards, text, issue, answer) => (MOCK ? mock.rewritePara(text, issue, answer) : request("/api/draft/paragraph", { question, turns, cards, paragraph: { text }, issue, answer })),
  verify: (paragraphs, turns) => (MOCK ? mock.verify(paragraphs, turns) : request("/api/verify", { paragraphs, turns })),
};
