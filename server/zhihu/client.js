// 知乎开放平台接口的统一调用。归属：写代码的同学。
// 文档：https://developer.zhihu.com ；所有访客共用这一个 Access Secret（官方已确认）。

import { Errors, AppError } from "../lib/errors.js";
import { config } from "../config.js"; // 12/3 主力改：配置集中到 server/config.js（AI Works 不支持环境变量）

const BASE = () => config.zhihuBaseUrl;
export const zhihuReady = () => Boolean(config.zhihuAccessSecret);

// 知乎接口有频率和并发限制（超限返回 Code 30001）。所以全站的知乎请求排队一个一个发，
// 两次之间至少间隔 MIN_GAP 毫秒；遇到 30001 只等一下再试一次，不反复重试（官方建议）。
const MIN_GAP = config.zhihuMinIntervalMs;
let queue = Promise.resolve();
let lastAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function enqueue(task) {
  const run = queue.then(async () => {
    const wait = lastAt + MIN_GAP - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await task(); } finally { lastAt = Date.now(); }
  });
  queue = run.catch(() => {}); // 一个请求失败不影响后面排队的
  return run;
}

export async function zhihuGet(path, params = {}) {
  try {
    return await enqueue(() => zhihuGetOnce(path, params));
  } catch (e) {
    if (e.zhihuCode !== 30001) throw e;
    await sleep(1500);
    return enqueue(() => zhihuGetOnce(path, params)); // 只重试一次
  }
}

async function zhihuGetOnce(path, params) {
  const secret = config.zhihuAccessSecret;
  if (!secret) throw Errors.noKey("知乎");
  const url = new URL(path, BASE());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${secret}`,
        "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
        "Content-Type": "application/json",
      },
      signal: ctrl.signal,
    });
    let body;
    try { body = await res.json(); } catch { throw Errors.upstream("知乎接口返回异常"); }
    if (body.Code !== 0) {
      console.error(`[知乎] ${path} Code ${body.Code}：${String(body.Message).slice(0, 100)}`);
      const err = body.Code === 30001
        ? Errors.quota("知乎接口请求太频繁或今天的额度用完了，请稍后再试，或者直接粘贴问题")
        : Errors.upstream("知乎接口暂时不可用");
      err.zhihuCode = body.Code;
      throw err;
    }
    return body.Data || {};
  } catch (e) {
    if (e.name === "AbortError") throw Errors.timeout("知乎接口超时");
    if (e instanceof AppError) throw e;
    // 网络层错误（连不上、DNS 失败等）：包成统一的上游错误，别让前端收到裸的 500
    console.error(`[知乎] ${path} 请求失败：${e.message}`);
    throw Errors.upstream("知乎接口暂时不可用");
  } finally {
    clearTimeout(timer);
  }
}

// 去掉搜索结果里的高亮标签、「 - 知乎」后缀，以及列表编号（「1. 」「2、」）
export const cleanTitle = (s = "") => String(s)
  .replace(/<[^>]+>/g, "")
  .replace(/^\s*\d{1,2}\s*[.、)）]\s*/, "")
  .replace(/\s*-\s*知乎\s*$/, "")
  .trim();

// 还原搜索结果里常见的 HTML 实体（&nbsp; &amp; &#39; 等）
const NAMED = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ldquo: "“", rdquo: "”", hellip: "…", mdash: "—", middot: "·" };
const decodeEntities = (s) => String(s).replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, (all, ent) => {
  if (ent[0] === "#") {
    const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  }
  const key = ent.toLowerCase();
  return Object.prototype.hasOwnProperty.call(NAMED, key) ? NAMED[key] : all;
});

export const plain = (s = "") => decodeEntities(String(s).replace(/<[^>]+>/g, ""))
  .replace(/\[图片\]/g, " ")
  .replace(/\s+/g, " ")
  .trim();
export const questionUrlOf = (u = "") => {
  const m = String(u).match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : null;
};
