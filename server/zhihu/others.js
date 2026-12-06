// F4 看看别人答了什么：按问题标题搜索已有回答，并让 AI 总结大家在讲什么。归属：写代码的同学。
// 注意：搜索结果的字段名以实际返回为准（12/2 实测有 Title、Url、ContentText、ContentType 等），
// 赞同数和作者名的字段名还没核对过，下面用了几个候选名，请拿真实返回核对后改准。

import { zhihuGet, cleanTitle, plain, questionUrlOf } from "./client.js";
import { cacheGet, cacheSet, takeQuota } from "./cache.js";
import { chat, llmReady } from "../lib/llm.js";
import { filterQuestions, keywordBlocked } from "./filter.js";
import { config } from "../config.js";

const ANNUAL_LIMIT = config.recommendDailyLimit; // 「问题下的回答」和「问题推荐」共用每天 100 次

const pick = (obj, names) => { for (const n of names) if (obj?.[n] !== undefined && obj[n] !== "") return obj[n]; return null; };

// 只留 https://www.zhihu.com/question/数字，去掉 ? 后面的跟踪参数
function normalizeQuestionUrl(url) {
  const m = String(url || "").match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

function cleanExcerpt(summary) {
  return plain(String(summary || ""))
    .replace(/[.…]+$/, "") // 接口自带的结尾省略号不要
    .replace(/\s+/g, " ")
    .trim();
}

// 摘要里常见的废话/广告：开头是「更新」「编辑于」，或者正文里带知乎圈子、知乎 Live、私信我
const JUNK = /知乎圈子|知乎 ?Live|私信我|加微信|公众号|点击链接/;
function answerBlocked(text) {
  if (keywordBlocked(text)) return true;
  if (/^(更新|编辑于|广告|利益相关|谢邀)/.test(text)) return true;
  if (JUNK.test(text)) return true;
  return false;
}

// 用「问题下的回答」接口取这个问题本身的回答（比按标题搜索准）。
// 走一次接口、不翻页；取不到返回空数组，让调用方退回搜索。
async function answersFromQuestion(questionUrl) {
  const data = await zhihuGet("/api/v1/content/question_answers", { QuestionUrl: questionUrl, Offset: 0, Limit: 20 });
  const items = (data.Items || [])
    .filter((it) => String(it.ContentType || "").toLowerCase() === "answer")
    .map((it) => ({
      title: "", // 这个接口没有标题
      excerpt: cleanExcerpt(it.Summary),
      voteup: null, // 没有赞同数
      author: null, // 没有答主名，页面显示「知乎答主」
      url: String(it.Url || "").split("?")[0],
    }))
    .filter((a) => a.excerpt.length >= 40 && !answerBlocked(a.excerpt))
    .slice(0, 14); // 多取一些，后面按答主身份去掉同一类人太多的（12/4 主力加）
  return items;
}

// 12/4 主力改：顺便给每条回答标一个「类别」，页面上同一类只展示 1 条。
// 第一版按身份分（宝妈、上班族、学生），考研、被骗这类题下大家身份都差不多，分不开 →
// 让模型先看这道题里答主之间最大的不同在哪：身份不同就按身份，身份差不多就按经历分
// 12/4 第二次：只让模型逐条标类别时，它给每条都起了不一样的名字（「带娃学做饭」「双职工宝妈」「有娃学做菜」其实都是宝妈），
// 等于没分 → 改成让它把全部回答分成 3–5 组，一组一个通用的名字
const SUMMARY_SYSTEM = `下面是知乎上某个问题下的几条回答摘要（带编号）。
1. summary：用两三句话概括「已有回答大多在讲什么」，只根据给出的摘要说，不编造。
2. groups：把这些回答分成 3–5 组，让读者每组看一条，就能看到几种不一样的人或经历。
   先想清楚这道题下答主之间最大的不同在哪（写进 dimension）：
   - 身份不一样，就按身份分，组名用通用的叫法，例如「宝妈宝爸」「上班族」「大学生」「长辈」「独居的人」；
   - 身份差不多（比如考研题下都是考研的人、兼职题下都是被骗过的人），就按经历分，例如「在职考研」「一战上岸」「二战或调剂上岸」「没考上」；「大学时被骗」「当妈后被骗」「工作后被骗」。
   - 完全不讲自己经历、只讲道理或科普的回答，单独放一组，叫「讲道理的」。写了自己当时的感受（激动、忐忑、爽、累）也算讲自己的经历，不放进这组。
   组名 2–6 个字，是一类人或一类经历的统称，不要写成某一条回答的概括（不要「节日下厨爱好者」「租客讲述房东」这种只套得住一条的名字）。
   一组通常要有好几条；只有真的和别人都不一样时才单独一组。每条回答只放进一组。
   组名对组里的每一条都要说得通（摘要里写了「以前是为了娃」，就不能放进「独居上班族」）；哪组都套不上的，不放进任何组，不要硬塞。
   每组的 items 按「多典型」排：最能代表这组、一看就知道是这类人或这种经历的放第一个，页面上每组只展示第一个。
只输出 JSON：{"summary":"……","dimension":"按经历分","groups":[{"name":"在职考研","items":[1,4]},{"name":"一战上岸","items":[2,3,5]}]}`;

// 把模型分的组还原成每条回答的类别；没被分到的算「不明」
// rank：这一条在组里排第几（模型按「多典型」排的），页面上每组展示排第一的
function rolesFromGroups(groups, n) {
  const roles = Array(n).fill("不明");
  const ranks = Array(n).fill(99);
  for (const g of Array.isArray(groups) ? groups : []) {
    const name = String(g?.name || "").trim().slice(0, 8);
    if (!name) continue;
    let r = 0;
    for (const k of Array.isArray(g.items) ? g.items : []) {
      const i = Number(k) - 1;
      if (Number.isInteger(i) && i >= 0 && i < n && roles[i] === "不明") { roles[i] = name; ranks[i] = r++; }
    }
  }
  return { roles, ranks };
}

const bare = (t) => String(t || "").replace(/[\s，。！？、；：,.!?;:“”「」…]/g, "");

// 页面上展示用：同一组只留 1 条（「不明」也算一组），最多 8 条；分完不到 2 条时再按顺序补 1 条，免得只剩一条
export function pickOthers(answers, { exclude = "" } = {}) {
  const ex = bare(exclude);
  const list = (answers || []).filter((a) => !ex || bare(a.excerpt) !== ex);
  // 总结失败、一条类别都没有：照旧按顺序给前 8 条
  if (!list.some((a) => a.role)) return list.slice(0, 8);
  // 每组挑模型排在第一的那条（最典型，标签不容易贴错）；只讲道理、科普的那组不主动展示（右边是看别人的经历）
  const best = new Map();
  list.forEach((a, i) => {
    const r = String(a.role || "不明").trim() || "不明";
    if (r === "讲道理的") return;
    const cur = best.get(r);
    if (!cur || (a.rank ?? 99) < (cur.a.rank ?? 99)) best.set(r, { a, i });
  });
  const chosen = new Set([...best.values()].map((x) => x.i));
  // 保持原来的顺序（题库片段在前），没分进任何组的那条放最后
  // 12/5 试用：没分进组的那条没有蓝色标签，夹在一排带标签的卡里显得像漏了 → 已经有 3 组以上时就不放它
  const grouped = list.filter((a, i) => chosen.has(i) && a.role !== "不明");
  const out = grouped.length >= 3 ? grouped : grouped.concat(list.filter((a, i) => chosen.has(i) && a.role === "不明"));
  const rest = list.filter((_, i) => !chosen.has(i));
  while (out.length < 2 && rest.length) out.push(rest.shift());
  // 组名直接当卡片上的小标签（原来题库片段的「上岸」「上岸」「上岸」分不出区别）
  return out.slice(0, 8).map((a) => (a.role && a.role !== "不明" ? { ...a, outcome: a.role } : a));
}

const inflight = new Map(); // 提纲和「别人的回答」几乎同时来要同一个问题：只取一次，省额度

// extra：题库里这道题已有的片段（同学甲摘的），排在最前面，和取到的回答一起分类别。
// 返回全部回答（每条带 role），不在这里删：提纲要材料越多越好，页面展示再用 pickOthers 收紧
export async function othersForQuestion(rawTitle, url = "", extra = []) {
  const title = String(rawTitle || "").trim().slice(0, 200);
  const questionUrl = normalizeQuestionUrl(url);
  const key = questionUrl ? `o:q:${questionUrl}` : `o:${title}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  if (inflight.has(key)) return inflight.get(key);
  const job = fetchOthers(title, questionUrl, key, extra).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

// 只取回答、不调模型分组（快）。提纲用这个：12/4 发现提纲要等「分组 + 总结」那次模型调用，
// 再加上列提纲本身，可能超过网关 15 秒 → 整场采访没有提纲。分组只是页面展示用，提纲不需要等
const rawInflight = new Map();
export async function rawOthers(rawTitle, url = "") {
  const title = String(rawTitle || "").trim().slice(0, 200);
  const questionUrl = normalizeQuestionUrl(url);
  const key = questionUrl ? `r:q:${questionUrl}` : `r:${title}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  if (rawInflight.has(key)) return rawInflight.get(key);
  const job = fetchRaw(title, questionUrl)
    .then((answers) => { cacheSet(key, answers, questionUrl ? 24 * 3600 * 1000 : undefined); return answers; })
    .finally(() => rawInflight.delete(key));
  rawInflight.set(key, job);
  return job;
}

async function fetchOthers(title, questionUrl, key, extra) {
  const raw = await rawOthers(title, questionUrl);
  const filteredOut = Boolean(raw?.filteredOut);
  let answers = [...raw];

  // 题库片段放最前面；取到的回答里和片段是同一段的（链接或开头文字对得上）去掉
  answers = mergeSnippets(answers, extra);
  return summarize(title, questionUrl, key, answers, filteredOut);
}

async function fetchRaw(title, questionUrl) {
  let answers = [];
  // 有知乎问题链接时，先用新接口拿「这个问题本身」的回答；额度用完或出错就退回搜索
  if (questionUrl && takeQuota("recommend", ANNUAL_LIMIT)) {
    try {
      answers = await answersFromQuestion(questionUrl);
      console.log(`[看看别人] 问题下的回答 ${answers.length} 条：${questionUrl}`);
    } catch (e) {
      console.error("[看看别人] 问题下的回答失败，退回搜索：", e.message);
    }
  }

  if (answers.length < 3) {
    const data = await zhihuGet("/api/v1/content/zhihu_search", { Query: title, Count: 10 });
    const candidates = (data.Items || []).filter((it) => questionUrlOf(it.Url)).slice(0, 8);
    // 用户主动输入/点进的题目，只过底线关键词黑名单（涉黄/自伤/暴力/违法等），不再用大模型误拦争议或理论类知乎公开回答
    const safe = candidates.filter((it) => !keywordBlocked(cleanTitle(it.Title)) && !answerBlocked(plain(it.ContentText || "")));
    answers = safe
      .slice(0, 5)
      .map((it) => ({
        title: cleanTitle(it.Title),
        excerpt: plain(it.ContentText).slice(0, 140),
        voteup: pick(it, ["VoteUpCount", "VoteupCount", "VoteCount", "LikeCount"]),
        author: pick(it, ["AuthorName", "Author", "AuthorNickname"]),
        // 去掉知乎带回来的 utm 跟踪参数，链接更干净、也短一点
        url: String(it.Url || "").split("?")[0],
      }));
    if (candidates.length > 0 && !answers.length) answers.filteredOut = true;
  }

  return answers;
}

function mergeSnippets(answers, extra) {
  const snips = (Array.isArray(extra) ? extra : []).slice(0, 6)
    .filter((x) => String(x?.text || "").trim())
    .map((x) => ({ title: "", excerpt: String(x.text).slice(0, 600), voteup: null, author: x.author || null, url: String(x.url || "").split("?")[0], key: x.key || "", snippet: true, outcome: x.outcome || "" }));
  if (snips.length) {
    const urls = new Set(snips.map((x) => x.url).filter(Boolean));
    const texts = snips.map((x) => bare(x.excerpt));
    answers = answers.filter((a) => {
      const u = String(a.url || "").split("?")[0];
      if (u && urls.has(u)) return false;
      const b = bare(a.excerpt);
      return !texts.some((t) => t.length >= 8 && b.length >= 8 && (t.includes(b.slice(0, 16)) || b.includes(t.slice(0, 16))));
    });
    answers = [...snips, ...answers];
  }
  return answers;
}

async function summarize(title, questionUrl, key, answers, filteredOut = false) {
  let summary = !answers.length && filteredOut
    ? "这类偏理论或争议话题暂不展示已有回答，你仍可以直接聊自己的亲身经历。"
    : "";
  if (answers.length && llmReady()) {
    try {
      const out = await chat({
        json: true,
        tag: "已有回答总结",
        // 网关单次请求 15 秒：前面取回答约 1–3 秒，这里最多等 10 秒，超时就不分组、照旧给前 8 条
        timeoutMs: 10000,
        messages: [
          { role: "system", content: SUMMARY_SYSTEM },
          { role: "user", content: `问题：${title}\n\n${answers.map((a, i) => `${i + 1}. ${String(a.excerpt).slice(0, 200)}`).join("\n")}` },
        ],
      });
      summary = String(out?.summary || "");
      if (Array.isArray(out?.groups) && out.groups.length) {
        const { roles, ranks } = rolesFromGroups(out.groups, answers.length);
        answers = answers.map((a, i) => ({ ...a, role: roles[i], rank: ranks[i] }));
        console.log(`[看看别人] ${out.dimension || "分组"}：${answers.map((a) => a.role).join("、")}`);
      }
    } catch (e) {
      console.error("[看看别人] 总结失败：", e.message);
    }
  }
  const result = { answers, summary };
  // 有链接时按链接缓存一天，避免同一个标题拿到搜索的旧缓存；分组失败的只缓存 10 分钟，过一会儿再试
  const grouped = answers.some((a) => a.role);
  cacheSet(key, result, !grouped ? 10 * 60 * 1000 : questionUrl ? 24 * 3600 * 1000 : undefined);
  return result;
}
