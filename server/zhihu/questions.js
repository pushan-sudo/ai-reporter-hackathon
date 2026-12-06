// 选题：预设主题读打包好的 JSON；自填主题用知乎搜索找问题，不够再用问题推荐补充。归属：写代码的同学。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { zhihuGet, cleanTitle, questionUrlOf, plain } from "./client.js";
import { cacheGet, cacheSet, takeQuota, countToday } from "./cache.js";
import { filterQuestions, keywordBlocked, filterDegraded } from "./filter.js";
import { chat, llmReady } from "../lib/llm.js";
import { config } from "../config.js";

const RECOMMEND_DAILY_LIMIT = config.recommendDailyLimit; // 12/3 主力改：配置集中到 server/config.js
const PRESETS_PATH = fileURLToPath(new URL("../../data/presets.json", import.meta.url));

let presets = { fetchedAt: null, topics: [] };
try { presets = JSON.parse(readFileSync(PRESETS_PATH, "utf8")); }
catch { console.warn("[选题] 没有读到 data/presets.json，预设主题将没有问题"); }

export function presetSummary() {
  return {
    fetchedAt: presets.fetchedAt,
    // 没选主题时首页默认展示这几个（挑轻松、好聊的）；界面/主力直接用这个字段
    defaultTopics: Array.isArray(presets.defaultTopics) ? presets.defaultTopics : [],
    topics: presets.topics.map((t) => ({
      topic: t.topic,
      count: (t.questions || []).length,
      desc: t.desc || "",
      heat: Number(t.heat) || 0, // 热度：该主题前 10 条回答的点赞数之和（12/3 取）
    })),
  };
}

// 知乎搜索是全文检索，返回的多半是文章；带「是什么体验」「值得吗」这类问句后缀去搜，
// 命中「问题下的回答」的比例明显更高（12/2 实测：「黑客松」1 条，「黑客松 是什么体验」2 条，
// 「黑客松 经历」0 条）。三条查询共用一个 5000 次/天的额度，够用。
const QUERY_SUFFIXES = ["", " 是什么体验", " 值得吗"];

// 自填主题没有预先准备好的片段，用知乎搜索结果自带的正文（约 200 字）。
// 关键：按整句拼、丢掉结尾半句；key 只从完整句子里挑，避免出现「…只会一种能」这种断句。
function buildSnippetText(raw) {
  const parts = String(raw).split(/(?<=[。！？!?；;])/).map((s) => s.trim()).filter(Boolean);
  let out = "";
  for (const s of parts) {
    if (out.length + s.length > 200 && out) break;
    out += s;
  }
  if (!out) out = String(raw).slice(0, 120);
  // 结尾不是句号/问号/感叹号，说明原文被截断，退回到最后一个标点，避免「…到底」这种断尾
  if (!/[。！？!?]$/.test(out)) {
    const last = Math.max(out.lastIndexOf("。"), out.lastIndexOf("！"), out.lastIndexOf("？"), out.lastIndexOf("!"));
    if (last >= 0) out = out.slice(0, last + 1);
  }
  return out.trim();
}

function pickSnippetKey(text) {
  const cands = String(text)
    .split(/(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => /[。！？!?]$/.test(s)) // 必须是完整句子
    .filter((s) => s.length >= 10 && s.length <= 40)
    .filter((s) => !/^\d+\s*[.、)）]/.test(s)) // 跳过「1. 」「2、」这种列表编号
    .filter((s) => !/^(感谢|谢邀|利益相关|泻药)/.test(s))
    .map((s) => {
      let score = 0;
      if (/我/.test(s)) score += 3;
      if (/当时|后来|结果|最后|第一次|终于|那天/.test(s)) score += 2;
      if (/\d/.test(s)) score += 1;
      if (s.length >= 12 && s.length <= 30) score += 2;
      if (/^(首先|作为|我建议|给你推荐|声明|虽然|很多|一般|其实|如果)/.test(s)) score -= 4; // 开场套话不戳人
      return { s, score };
    })
    .sort((a, b) => b.score - a.score);
  // 只接受「有具体信息」的句子（我 / 时间 / 数字 / 结果），否则宁可不展示片段
  const best = cands[0];
  return best && best.score >= 2 ? best.s : "";
}

// 自填主题的片段是实时从搜索结果正文里拿的，规则挑句常常挑到「给你推荐…」「很多城市…」这类话。
// 这里再花一次模型调用，把每段最戳人的一句挑出来；失败就保留规则结果。
async function polishSnippetKeys(questions) {
  if (!llmReady()) return;
  const items = [];
  questions.forEach((q, qi) => (q.snippets || []).forEach((s, si) => items.push({ qi, si, s })));
  if (!items.length) return;
  try {
    const out = await chat({
      json: true,
      tag: "自填片段挑句",
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: `下面是一个问题下几段回答的摘要。请给每段挑一句「最戳人的话」：\n1. 必须从该段【原样摘抄】，一字不差；\n2. 8–30 个字，只摘一句，不要跨句拼接；\n3. 优先具体经历：场景、动作、数字、转折或结果；\n4. 不要寒暄，不要「首先 / 作为 / 我建议 / 给你推荐 / 声明」这类开场句；\n5. 挑不出来就填空字符串。\n只输出 JSON：{"items":[{"i":序号,"key":"原样摘抄的那一句"}]}`,
        },
        { role: "user", content: items.map((x, i) => `${i + 1}. ${x.s.text}`).join("\n\n") },
      ],
    });
    let changed = 0;
    for (const it of Array.isArray(out?.items) ? out.items : []) {
      const x = items[Number(it?.i) - 1];
      if (!x) continue;
      const k = String(it?.key || "").trim();
      if (!k || k.length < 6 || k.length > 30) continue;
      if (!x.s.text.includes(k)) continue;
      // 结尾可以是标点，也可以是原文里紧跟着标点的完整分句；不能停在半句中间
      const at = x.s.text.indexOf(k);
      const after = x.s.text.slice(at + k.length, at + k.length + 1);
      if (!/[。！？!?；;]$/.test(k) && !/[。！？!?；;]/.test(after)) continue;
      if (/^(首先|作为|我建议|给你推荐|声明)/.test(k)) continue;
      if (k !== x.s.key) { x.s.key = k; changed++; }
    }
    if (changed) console.log(`[选题] 片段挑句：改了 ${changed} 处`);
  } catch (e) {
    console.error("[选题] 片段挑句失败，保留规则结果：", e.message);
  }
}

function searchSnippet(it) {
  const raw = plain(it.ContentText || "");
  if (raw.length < 40) return null;
  if (keywordBlocked(raw)) return null;
  const body = buildSnippetText(raw);
  const key = pickSnippetKey(body);
  if (!key) return null; // 挑不出完整句子就先不展示片段，免得断句难看
  return {
    text: body,
    key,
    outcome: "",
    author: it.AuthorName || null,
    url: it.Url,
  };
}

async function searchQuestions(topic) {
  const queries = QUERY_SUFFIXES.map((s) => `${topic}${s}`.trim());
  // 三次搜索会在 client.js 里自动排队，不会同时发出
  const results = await Promise.allSettled(queries.map((q) => zhihuGet("/api/v1/content/zhihu_search", { Query: q, Count: 10 })));
  results.forEach((r, i) => { if (r.status === "rejected") console.log(`[选题] 搜索「${queries[i]}」失败：${r.reason?.message}`); });
  const seen = new Map();
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const it of r.value.Items || []) {
      const url = questionUrlOf(it.Url);
      if (url && !seen.has(url)) {
        const snippet = searchSnippet(it);
        seen.set(url, { title: cleanTitle(it.Title), url, source: "search", snippets: snippet ? [snippet] : [] });
      }
    }
  }
  return [...seen.values()];
}

// 同一个话题在知乎上常有好几个近似问法（「大学生去兼职丢人吗」「大学生在学校里面兼职赚钱丢人吗」
// 「大学生干兼职会很丢人吗」其实是同一件事，只是不同年份的人重复提问）。只按 URL 去重挡不住这种，
// 所以再做一次字符重合度去重：短标题里 75% 以上的字都出现在长标题里，就当成同一个问题。
const normTitle = (s) => String(s).normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();

function overlapRatio(a, b) {
  const short = a.length <= b.length ? a : b;
  const long = short === a ? b : a;
  const pool = new Map();
  for (const ch of long) pool.set(ch, (pool.get(ch) || 0) + 1);
  let hit = 0;
  for (const ch of short) {
    const n = pool.get(ch) || 0;
    if (n > 0) { hit++; pool.set(ch, n - 1); }
  }
  return short.length ? hit / short.length : 0;
}

export function dedupeSimilar(list, threshold = 0.72) {
  const kept = [];
  for (const q of list) {
    const t = normTitle(q.title);
    const dup = kept.some((k) => {
      const u = normTitle(k.title);
      if (Math.min(t.length, u.length) < 6) return t === u;
      return overlapRatio(t, u) >= threshold;
    });
    if (!dup) kept.push(q);
  }
  return kept;
}

// 「问题推荐」是按关键词匹配的，实测搜「黑客松」会返回「大家有没有无心插柳的经历」这类泛问题，
// 直接用会把整个列表带偏。所以补进来的推荐必须自己再筛一次相关性：标题里要有主题词。
// 12/5：多词关键词常常一条都不包含，不能因此把推荐全丢掉——字面匹配为空时保留原名，交给后面的
// filterQuestions 做语义相关性判断。
function relatedToTopic(title, topic) {
  const t = String(title || "");
  if (!t) return false;
  if (t.includes(topic)) return true;
  return topic.split(/[\s,，、。的]+/).filter((s) => s.length >= 2).some((p) => t.includes(p));
}

async function recommendQuestions(topic) {
  if (!takeQuota("recommend", RECOMMEND_DAILY_LIMIT)) return { list: [], limited: true };
  const data = await zhihuGet("/api/v1/user/question_recommendations", { Query: topic, Count: 10 });
  const all = (data.Items || [])
    .map((it) => ({ title: cleanTitle(it.Title), url: questionUrlOf(it.Url) || it.Url, source: "recommend" }))
    .filter((q) => q.title);
  const literal = all.filter((q) => relatedToTopic(q.title, topic));
  const list = literal.length ? literal : all; // 字面一条都不中时，别把推荐整批丢掉
  return { list, limited: false };
}

// 主题归一：故事本入口传过来的是关键词串（「实习三个月 会议室 转正」），
// 只要任一段命中/包含预设主题名，或命中同义词，就直接用预设题库，不烧知乎额度。
const SYNONYMS = {
  实习: ["实习", "实习生", "试用期", "转正", "暑期实习", "日常实习"],
  找工作: ["找工作", "求职", "秋招", "春招", "校招", "面试", "简历", "offer", "招聘"],
  考研: ["考研", "初试", "复试", "二战", "备考"],
  保研: ["保研", "推免", "夏令营", "优营"],
  转专业: ["转专业", "跨专业", "转系"],
  留学: ["留学", "出国", "申请季", "offer季"],
  公考: ["公考", "国考", "省考", "考公", "公务员"],
  科研: ["科研", "论文", "实验室", "导师", "组会"],
  读书: ["读书", "看书", "阅读", "书单"],
  兼职: ["兼职", "打工", "日结", "刷单"],
  职场: ["职场", "同事", "领导", "加班", "离职", "跳槽", "转正答辩"],
  租房: ["租房", "合租", "房东", "搬家", "押金"],
  恋爱: ["恋爱", "分手", "异地恋", "暗恋", "初恋", "相亲"],
  宠物: ["宠物", "养猫", "养狗", "猫", "狗", "铲屎"],
  美食: ["美食", "做饭", "下厨", "一人食", "外卖"],
  健身: ["健身", "减脂", "增肌", "锻炼", "跑步", "撸铁"],
  旅行: ["旅行", "旅游", "出行", "自驾", "徒步"],
  穿搭: ["穿搭", "搭配", "衣服", "衣品"],
  露营: ["露营", "帐篷", "户外"],
  理财: ["理财", "基金", "存钱", "攒钱", "投资", "亏钱"],
  心理: ["心理", "情绪", "焦虑", "内耗", "咨询"],
  游戏: ["游戏", "开黑", "上分", "主机", "steam"],
  二次元: ["二次元", "漫展", "追番", "手办", "cos"],
  摄影: ["摄影", "拍照", "相机", "扫街"],
};

function matchPresetTopic(parts) {
  const names = presets.topics.map((t) => t.topic);
  // 1. 精确等于主题名
  for (const p of parts) if (names.includes(p)) return p;
  // 2. 关键词包含主题名（取最长的主题名，避免「职场」压过「找工作」之类）
  let best = "";
  for (const p of parts) {
    for (const name of names) {
      if (p.includes(name) && name.length > best.length) best = name;
    }
  }
  if (best) return best;
  // 3. 同义词（先看「关键词包含同义词」，再取最长的同义词）
  let bestSyn = "";
  for (const p of parts) {
    for (const [topic, words] of Object.entries(SYNONYMS)) {
      for (const w of words) {
        if (w.length >= 2 && p.includes(w) && w.length > bestSyn.length) { bestSyn = w; best = topic; }
      }
    }
  }
  return bestSyn ? best : "";
}

const quotaInfo = () => ({ recommendLeft: Math.max(0, RECOMMEND_DAILY_LIMIT - countToday("recommend")) });

// 返回 { questions: [{title, url, source}], notice, matchedTopic, source, quota }
// 最多 10 个（前端每次显示 5 个，「换一批」显示后 5 个）
export async function questionsForTopic(rawTopic, rawKeywords) {
  const raw = String(rawTopic || "").trim().slice(0, 120);
  const keywords = Array.isArray(rawKeywords) ? rawKeywords.map((x) => String(x || "").trim()).filter(Boolean) : [];
  // 兼容两种调用：{ topic:"实习" } 或 { topic:"实习三个月 转正 名额" } 或 { keywords:[...] }
  const parts = keywords.length ? keywords : raw.split(/\s+/).filter(Boolean);
  const matched = matchPresetTopic(parts);
  if (matched) {
    const preset = presets.topics.find((t) => t.topic === matched);
    const presetQuestions = (preset?.questions || []).map((q) => ({ ...q, source: "preset" }));
    if (presetQuestions.length) {
      console.log(`[选题] 关键词命中预设主题「${matched}」：${parts.join(" / ")}`);
      return { questions: presetQuestions, notice: null, matchedTopic: matched, source: "preset", quota: quotaInfo() };
    }
  }

  const topic = (keywords.length ? keywords.join(" ") : raw).slice(0, 60);
  const key = `q:${topic}`;
  const cached = cacheGet(key);
  if (cached) return { ...cached, quota: quotaInfo() };

  let list = await searchQuestions(topic);
  console.log(`[选题] 「${topic}」知乎搜索找到 ${list.length} 个问题`);
  let notice = null;
  let usedRecommend = false;
  if (list.length < 3) {
    try {
      const rec = await recommendQuestions(topic);
      usedRecommend = true;
      if (rec.limited) notice = "今天的推荐次数用完了，下面只有搜索结果；也可以直接粘贴问题";
      console.log(`[选题] 「${topic}」问题推荐补充 ${rec.list.length} 个${rec.limited ? "（今日额度已用完）" : ""}`);
      const have = new Set(list.map((q) => q.url));
      list = list.concat(rec.list.filter((q) => !have.has(q.url)));
    } catch (e) {
      console.error("[选题] 问题推荐失败：", e.message);
    }
  }
  // 近似问法只留一个，避免一屏全是「XX 丢人吗」
  const before = list.length;
  list = dedupeSimilar(list);
  if (list.length < before) console.log(`[选题] 「${topic}」去掉 ${before - list.length} 个近似重复的问题`);
  // 过滤和「挑戳人的那一句」同时跑，省一个来回（前端每次只展示前 5 个，所以挑句只处理前 10 个）
  const [filtered] = await Promise.all([filterQuestions(list, topic), polishSnippetKeys(list.slice(0, 10))]);
  const questions = filtered.slice(0, 10);
  if (filterDegraded()) notice = [notice, "本次未能做安全复核，只做了关键词过滤"].filter(Boolean).join("；");
  if (!questions.length) notice = notice || "没有找到合适的问题，换个说法试试，或者直接粘贴问题链接";
  const result = { questions, notice, matchedTopic: null, source: usedRecommend ? "recommend" : "search" };
  // 空结果不缓存：一次接口失败或额度用完不能把用户锁 12 小时
  if (questions.length) cacheSet(key, result);
  return { ...result, quota: quotaInfo() };
}
