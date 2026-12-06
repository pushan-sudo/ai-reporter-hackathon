// 采访、成稿、原话核查三个核心接口。归属：主力。
// 接口格式见 docs/接口约定.md，改动前先改约定。

import { Router } from "express";
import { config } from "../config.js";
import { chat, chatStream } from "../lib/llm.js";
import { openSse } from "../lib/sse.js";
import { Errors, wrap } from "../lib/errors.js";
import { INTERVIEW_SYSTEM, interviewUser, DRAFT_SYSTEM, draftUser, DRAFT_CARDS_SYSTEM, draftCardsUser, STYLE_RULES, VERIFY_SYSTEM, verifyUser, PARA_REWRITE_SYSTEM, paraRewriteUser, TEMPERATURE, THINKING } from "./prompts.js";
import { CARDS_SYSTEM, cardsUser, checkCards, SLOTS, slotsFrom, aspectsFrom, sourceTurn, usableCards } from "./cards.js";
import { makeOutline, makeProfile, findInterviewSeed } from "./outline.js";
import { interviewStep2 } from "./interview2.js";
import { rawOthers } from "../zhihu/others.js";

const router = Router();
const MAX_TURNS = 8;

function readTurns(body) {
  const question = String(body?.question || "").trim();
  const turns = Array.isArray(body?.turns) ? body.turns : [];
  if (!question) throw Errors.badInput("缺少问题标题");
  // 12/4：原来只收前 20 轮，聊到第 21 轮时最早的几轮会被丢掉 → 放宽到 40 轮
  const clean = turns.slice(-40).map((t) => ({
    q: String(t?.q || "").slice(0, 200),
    a: String(t?.a || "").slice(0, 3000),
    skipped: Boolean(t?.skipped),
    ...(t?.fromOption === true ? { fromOption: true } : {}),
    ...(t?.unclear === true ? { unclear: true } : {}),
    ...(/^p\d$/.test(String(t?.point || "")) ? { point: String(t.point) } : {}),
  }));
  return { question: question.slice(0, 200), turns: clean };
}

// 什么时候提议成稿（导出给 scripts/replay-prompts.mjs 用）
// 12/5 乙的测试：5 轮都停在感受层、只有 1–2 张卡，模型也说「够了」→ 提议成稿，稿子必然很空。
// 模型提议这条路加一个门槛：至少 4 张素材卡（cardCount 不传时不卡，兼容回放脚本）
export function decideSuggest({ turns, aspects = {}, modelSuggest, cardCount = Infinity }) {
  const answered = turns.filter((t) => !t.skipped).length;
  const enough = answered >= 5 && aspects["经过"] && aspects["细节"] && aspects["感受"];
  return Boolean(enough) || (Boolean(modelSuggest) && answered >= 4 && cardCount >= 4) || turns.length >= MAX_TURNS - 1;
}

// 危机识别的关键词兜底：命中后至少按「拿不准」处理，再看模型怎么判断（12/3 起不再一命中就按危机处理，
// 否则「累得想死的心都有」这类口头禅也会被甩到热线）
// 12/3 按主力的意见放宽：口头禅、抱怨、发泄压力都照常采访，不再按关键词拦，也没有「拿不准先关心」那一档；
// 只有模型判断用户明确说出了打算或计划（crisis）才停下来关心
export const CARE_CRISIS = { question: "谢谢你愿意说这些。现在感觉怎么样？如果你正感到很难受，可以先停下来，打心理援助热线 12356，或者联系身边信任的人。", why: "你刚才提到的事情很重要，想先关心一下你" };

function readCardsBody(body) {
  const list = Array.isArray(body?.cards) ? body.cards.slice(0, 80) : [];
  return list
    .filter((c) => c && /^c\d+$/.test(String(c.id)) && String(c.quote || "").trim())
    .map((c) => ({ id: String(c.id), turn: Number(c.turn) || 0, type: String(c.type || ""), slot: Object.hasOwn(SLOTS, c.slot) ? c.slot : null, text: String(c.text || "").slice(0, 40), quote: String(c.quote).slice(0, 500), ...(c.answer === true ? { answer: true } : {}), ...(c.concrete === true ? { concrete: true } : {}) }));
}

// 采访一轮（导出给 scripts/test-interview.mjs 用）：一次调用返回风险、这一轮的素材卡、下一问
// 只能答「是/不是」的问题（12/3 test-interview：25 问里有 2 问是「有没有哪次……」「算个事吗」）。
// 「能简单讲讲吗」这类请他展开说的不算；「这个想写进这篇回答吗？」是提示词第 9 条特意允许的，也不算
export function isYesNo(q) {
  const s = String(q || "").trim();
  if (/讲讲|说说|聊聊|讲一讲|说一说|展开|写进这篇回答/.test(s)) return false;
  return /有没有|是不是|会不会|能不能|要不要|想不想|算不算|对不对|愿不愿|吗[？?]?$/.test(s);
}

// 采访提纲的进度（12/4）：每块问了几次、哪些已经聊完；问够 3 次（先问 1 次 + 追问 2 次）或用户跳过了，这一块就算用完
// 12/4 第二轮模拟：每块 3 次时，用户答得短，记者会在没价值的细节上磨（「坐下之后第一件事是什么」）→ 改成 2 次（问 1 次 + 追问 1 次）；
// 「想对后来人说」这类块，他说了一句就够了，只问 1 次
export const POINT_MAX_ASKS = 2;
export const isAdviceBlock = (name) => /后来人|想对|想说|建议|提醒|跟别人说/.test(String(name || ""));
// 「想对……说什么」这类问题的样子
const ADVICE_Q = /想对.{0,8}说|对.{0,6}(提问的人|题主|后来人|学弟学妹)说|最想(跟|对|提醒).{0,6}(说|什么)|会跟他说/;
const maxAsks = (p) => (isAdviceBlock(p?.name) || p?.stance ? 1 : POINT_MAX_ASKS);
const EVASIVE = /不记得|记不清|忘了|就那样|没什么|说不上|不知道|差不多/;
export function outlineState(outline, turns) {
  if (!outline?.length) return null;
  const asked = {};
  const skipped = new Set();
  // 「想对……说」这类问题，模型有时标在别的块下面问了（12/4 实测：问过一次，程序以为没问，又问了一遍）→ 按问题的意思也算到那一块
  const adviceBlock = outline.find((p) => isAdviceBlock(p.name));
  for (const t of turns) {
    const id = t.point || (adviceBlock && ADVICE_Q.test(String(t.q || "")) ? adviceBlock.id : null);
    if (!id) continue;
    const ids = adviceBlock && id !== adviceBlock.id && ADVICE_Q.test(String(t.q || "")) ? [id, adviceBlock.id] : [id];
    for (const x of ids) asked[x] = (asked[x] || 0) + 1;
    if (t.skipped) skipped.add(id);
  }
  const done = new Set(outline.filter((p) => p.done).map((p) => p.id));
  // 他对这一块说了「记不清了」「就那样吧」：这块就算聊完，下一问必须换块（12/4 实测：答了「记不清了，随便看看，可能他在……」，
  // 记者换个说法又问了一遍同一件事）。要在调模型之前定下来，模型才知道必须换
  const lastTurn = turns.at(-1);
  if (lastTurn?.point && !lastTurn.skipped && EVASIVE.test(String(lastTurn.a || ""))) done.add(lastTurn.point);
  const byId = Object.fromEntries(outline.map((p) => [p.id, p]));
  const used = (id) => done.has(id) || skipped.has(id) || (asked[id] || 0) >= maxAsks(byId[id]);
  const current = turns.at(-1)?.point || null;
  // 下一块：按顺序找没用完的；「想对后来人说」这类放到最后（12/4 第三轮模拟：记者提前跳去问了它）
  const order = [...outline.filter((p) => !isAdviceBlock(p.name)), ...outline.filter((p) => isAdviceBlock(p.name))];
  const next = order.find((p) => p.id !== current && !used(p.id) && !(asked[p.id] > 0)) || order.find((p) => p.id !== current && !used(p.id)) || null;
  // 这块只问了 1 次、他答得笼统又不长（不是答不上来）：下一问必须追问一次具体的某一次
  // （12/4 第五轮模拟：「拉数据，做表，天天这样」之后，记者直接跳去了下一块）
  const lastA = String(turns.at(-1)?.a || "");
  const mustFollow = Boolean(current && !used(current) && asked[current] === 1 && !turns.at(-1)?.skipped && !EVASIVE.test(lastA) && lastA.replace(/\s/g, "").length < 20);
  return { asked, done, used, current, next, max: (id) => maxAsks(byId[id]), mustSwitch: Boolean(current && used(current)), mustFollow };
}

const WRAP_Q = "提纲上的几块都聊到了～还有什么想补充的吗？没有的话点「够了，帮我成稿」，我帮你写。";

// 提纲问完了，但素材还少，先别收尾（12/4 试用：7 轮、5 张卡就提醒成稿，「有点早」）。
// 不按固定轮数，按素材够不够：素材卡到 8 张，或者答满 10 轮，才收尾；不够就挑他说过最具体的一件事追问细节
const ENOUGH_CARDS = 8;
const MAX_ANSWERED = 10;
// 补细节的追问最多 2 轮（不然又变成原地磨）：提纲开始后、不属于任何一块的问题算一轮
const MAX_DEEPEN = 2;
const deepenCount = (turns) => turns.filter((t, i) => i > 0 && !t.point && t.q !== WRAP_Q && turns.slice(0, i).some((x) => x.point)).length;
const enoughMaterial = (cardCount, turns) => cardCount >= ENOUGH_CARDS || turns.filter((t) => !t.skipped).length >= MAX_ANSWERED || deepenCount(turns) >= MAX_DEEPEN;

export async function interviewStep({ question, turns, cards = [], angle = "", homework = "", outline = null, tag }) {
  const last = turns.at(-1);
  // 已经收过尾、用户还想接着说：不再按提纲，跟着他说的问（只收尾一次）
  if (turns.some((t) => t.q === WRAP_Q)) outline = null;
  // 第一块是「你自己的情况」、他刚答完：按他的情况重列后面几块（12/4 实测：不愿意做饭的人被一路问做饭的感受）
  let replan = null;
  if (outline?.[0]?.stance && turns.length === 1 && !last.skipped && String(last.a || "").trim()) {
    try {
      const r = await makeOutline({ question, angle, stanceAnswer: String(last.a), tag: "按他的情况重列提纲" });
      if (r.ok) {
        replan = r.points.filter((p) => !p.stance).slice(0, 4).map((p, i) => ({ ...p, id: `p${i + 2}` }));
        outline = [{ ...outline[0], done: true }, ...replan.map((p) => ({ id: p.id, name: p.name, ask: p.ask, done: false }))];
      }
    } catch (e) {
      console.log(`[提纲] 按他的情况重列失败，用原来的：${e.message}`);
    }
  }
  const st = outlineState(outline, turns);
  // 除了「想对后来人说」，其他块在这一轮之前都用完了、素材还不够：先让模型挑最具体的一件事追问细节，
  // 素材够了再问「想对后来人说」、收尾（不然会先问完「想对后来人说」，又倒回去问细节）
  if (st && outline.filter((p) => !isAdviceBlock(p.name)).every((p) => st.used(p.id)) && !enoughMaterial(cards.length, turns)) st.deepen = true;
  const messages = [
    { role: "system", content: INTERVIEW_SYSTEM },
    { role: "user", content: interviewUser({ question, turns, cards, angle, homework, outline, st }) },
  ];
  const out = await chat({
    json: true,
    tag: tag || `采访（第 ${turns.length + 1} 问）`,
    temperature: TEMPERATURE.interview,
    thinking: THINKING.interview,
    messages,
  });
  if (!out?.question) throw Errors.llmFormat();

  // 问成了只能答「是/不是」的问题：让模型只把问题换掉，重写一次（多花约 1 秒，只在这种时候）。
  // 重写还是是非题、或者出错超时，就用原来的，不挡主线
  if (out.risk !== "crisis" && isYesNo(out.question)) {
    try {
      const fix = await chat({
        json: true,
        tag: `${tag || `采访（第 ${turns.length + 1} 问）`}·重写是非题`,
        temperature: TEMPERATURE.interview,
        thinking: false,
        timeoutMs: 8000,
        messages: [
          ...messages,
          { role: "assistant", content: JSON.stringify(out) },
          { role: "user", content: `你写的问题「${out.question}」只能答「是/不是」，用户答完一个字就没话说了。其他字段都不变，只把 question 换成用「什么」「怎么」「哪」来问的问题（规则照旧：接着用户最后一句、只用用户说过的词、不超过 30 个字），why 跟着改。按同样的 JSON 格式重新输出全部字段。` },
        ],
      });
      if (fix?.question && !isYesNo(fix.question)) {
        out.replaced = out.question;
        out.question = fix.question;
        if (fix.why) out.why = fix.why;
      }
    } catch (e) {
      console.log(`[采访] 重写是非题失败，用原来的问题：${e.message}`);
    }
  }

  const risk = out.risk === "crisis" ? "crisis" : "none";

  // 危机：这一轮的卡片和下一问都不要，停止追问
  if (risk === "crisis") {
    return { risk, lead: "", cards: [], dropped: [], adjusted: [], slots: slotsFrom(cards, null), target: null, ...CARE_CRISIS, options: [], suggestDraft: false, aspects: aspectsFrom(cards), crisis: true };
  }

  // 这一轮的素材卡：只认最后一轮，原话要一字不差（程序检查）
  const n = turns.length;
  // 看不懂（「jj」这种）：由模型结合上下文判断（「hhh」「哈哈」是在笑，不算），程序负责后果：
  // 这一轮不记卡；前端把这一轮标成 unclear，之后抽卡、成稿、核查都当成跳过
  const unclear = Boolean(n && !last.skipped && out.unclear === true);
  const r = n && !last.skipped && !unclear ? checkCards(out, turns, { existing: cards, only: [n] }) : { cards: [], dropped: [], adjusted: [] };
  const all = [...cards, ...r.cards];
  const target = Object.hasOwn(SLOTS, out.target) ? out.target : null;
  const aspects = aspectsFrom(all);
  const options = Array.isArray(out.options)
    ? out.options.map((o) => String(o || "").trim()).filter((o) => o && o.length <= 12).slice(0, 3)
    : [];
  // 做功课那句：只在第一问、给了功课时才要；太长就不要（宁可不说，也不要一大段）
  const leadRaw = String(out.lead || "").trim();
  const lead = !turns.length && homework && leadRaw.length >= 6 && leadRaw.length <= 60 ? leadRaw : "";
  // 记者头像旁的小气泡（12/3 晚）：第一问、跳过、这一轮没出卡（多半是看不懂）时不说；太长就不要
  const reactRaw = String(out.react || "").trim().replace(/^["「]|["」]$/g, "");
  const react = n && !last.skipped && reactRaw.length <= 14 ? reactRaw : "";

  // 采访提纲（12/4）：记下这一轮聊完的要点；所有要点都用完了，就不再往下问，改成收尾的话
  let point = null, outlineDone = [], wrapUp = false;
  let question2 = String(out.question), why2 = String(out.why || ""), options2 = options;
  if (st) {
    const ids = new Set(outline.map((p) => p.id));
    // 模型说「这块聊够了」：只问过 1 次时，要么他明说答不上来，要么回答够具体（20 字以上）才算；
    // 否则再追问一次具体的某一次（12/4 第四轮模拟：「天天加班到十点」这种概括的话也被直接算聊完）
    const lastA = String(last?.a || "");
    const evasive = EVASIVE.test(lastA);
    const covered = (Array.isArray(out.covered) ? out.covered : []).map(String)
      .filter((id) => ids.has(id) && (st.asked[id] || 0) > 0)
      .filter((id) => (st.asked[id] || 0) >= 2 || id !== last?.point || evasive || lastA.replace(/\s/g, "").length >= 20);
    for (const id of covered) st.done.add(id);
    // 问满次数、跳过的块也算聊过了，进度上显示「已聊到」（12/4 试用：收尾了，进度上最后一块还写着「还没聊」）
    outlineDone = outline.filter((p) => st.used(p.id)).map((p) => p.id);
    const left = outline.filter((p) => !st.used(p.id));
    const enough = enoughMaterial(all.length, turns);
    point = ids.has(String(out.point)) && !st.used(String(out.point)) ? String(out.point) : (left[0]?.id || null);
    const adv = outline.find((p) => isAdviceBlock(p.name));
    if (adv && point !== adv.id && ADVICE_Q.test(question2)) point = st.used(adv.id) ? null : adv.id;
    if (st.mustFollow && !st.used(st.current)) point = st.current;
    // 只剩「想对后来人说」（或什么都不剩）、素材还少：这一问是补细节的追问，不属于哪一块
    else if (left.every((p) => isAdviceBlock(p.name)) && !enough) point = null;
    // 轮到「想对后来人说」时直接用提纲里准备好的问题（12/4 第四轮模拟：模型标的是这块，问的却是「上岸后的变化」，结果这句一直没问到）
    const pt = outline.find((p) => p.id === point);
    if (pt && isAdviceBlock(pt.name) && !(st.asked[pt.id] > 0) && pt.ask) {
      question2 = pt.ask;
      why2 = "最后想听听你想对后来人说的话";
      options2 = [];
    }
    if (!left.length && !unclear && enough) {
      wrapUp = true;
      point = null;
      question2 = WRAP_Q;
      why2 = "要点都聊到了，可以成稿了";
      options2 = [];
    }
  }
  return {
    risk,
    ...(replan ? { replan } : {}),
    point,
    outlineDone,
    wrapUp,
    lead,
    react: unclear ? "" : react,
    unclear,
    replaced: out.replaced || "",
    cards: r.cards,
    dropped: r.dropped,
    adjusted: r.adjusted,
    slots: slotsFrom(all, target),
    target,
    question: question2,
    why: why2,
    options: options2,
    suggestDraft: wrapUp || decideSuggest({ turns, aspects, modelSuggest: out.enough, cardCount: all.length }),
    aspects,
    crisis: false,
  };
}

// POST /api/interview/next  → 下一个问题（第二版：同时返回风险、这一轮的素材卡、采访进度）
// 12/5：两个端点都需要客户端显式选择 v2，服务端开关仍能强制回退。
const useInterview2 = (body) => body?.version === 2 && config.interviewVersion === 2;
router.post("/interview/next", wrap(async (req, res) => {
  const { question, turns } = readTurns(req.body);
  const cards = usableCards(readCardsBody(req.body), Array.isArray(req.body?.turns) ? req.body.turns : []);
  const angle = String(req.body?.angle || "").slice(0, 500);
  if (useInterview2(req.body)) {
    const history = Array.isArray(req.body.turns) ? req.body.turns : [];
    const offset = history.length - turns.length;
    const v2Turns = turns.map((turn, i) => ({ ...turn,
      fromOption: history[offset + i]?.fromOption === true, unclear: history[offset + i]?.unclear === true,
    }));
    const seed = findInterviewSeed(question);
    const profile = seed ? { ...req.body.profile, ...seed } : req.body.profile;
    return res.json(await interviewStep2({ question, turns: v2Turns, cards, offset, history,
      answeredCount: history.filter((turn) => !turn?.skipped && typeof turn?.a === "string" && turn.a.trim()).length,
      profile, notes: req.body.notes }));
  }
  const homework = String(req.body?.homework || "").slice(0, 800);
  const outline = readOutline(req.body?.outline);
  const { dropped, adjusted, replaced, ...out } = await interviewStep({ question, turns, cards, angle, homework, outline });
  res.json(out);
}));

function readOutline(list) {
  if (!Array.isArray(list) || !list.length) return null;
  return list.slice(0, 5)
    .filter((p) => /^p\d$/.test(String(p?.id)) && String(p?.name || "").trim())
    .map((p) => ({ id: String(p.id), name: String(p.name).slice(0, 10), ask: String(p.ask || "").slice(0, 60), done: Boolean(p.done), ...(p.stance ? { stance: true } : {}) }));
}

// POST /api/outline  → 采访提纲（12/4 新增）
// 请求 {question, angle, snippets, noOthers}；材料 = 前端传来的题库片段 + 知乎搜索带回的回答摘要（片段不到 3 段时才搜）
// 返回 {ok, lead, points:[{id, name, ask, options, example}], sources}；ok 为 false 时前端退回原来的第一问
const outlineCache = new Map();
router.post("/outline", wrap(async (req, res) => {
  const question = String(req.body?.question || "").trim().slice(0, 200);
  if (!question) throw Errors.badInput("缺少问题标题");
  const angle = String(req.body?.angle || "").slice(0, 500);
  const noOthers = Boolean(req.body?.noOthers);
  // 问题链接：有的话取「这个问题本身」的回答（同学甲 12/4 接好的 question_answers）
  const url = /^https:\/\/www\.zhihu\.com\/question\/\d+/.test(String(req.body?.url || "")) ? String(req.body.url).split("?")[0] : "";
  const v2 = useInterview2(req.body);
  // 12/5：单独缓存画像，切回 v1 时不会收到另一种返回结构。
  const key = v2 ? JSON.stringify([2, question, angle, noOthers, url, req.body?.snippets?.slice?.(0, 5)]) : `${question}|${angle}|${noOthers}`;
  const hit = outlineCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return res.json(hit.data);
  const snippets = (Array.isArray(req.body?.snippets) ? req.body.snippets : []).slice(0, 5)
    .filter((s) => String(s?.text || "").trim() && String(s.text) !== angle)
    .map((s) => ({ text: String(s.text).slice(0, 600), author: String(s.author || "").slice(0, 40), outcome: String(s.outcome || "").slice(0, 20), url: String(s.url || "").slice(0, 300) }));
  let sources = snippets;
  // 有问题链接时总是再取「问题下的回答」（同学甲 12/4 接好，按链接缓存一天）：题库片段只有 2–4 段，材料越多提纲越准
  if (!noOthers && (snippets.length < 3 || url)) {
    try {
      // 只取回答、不等分组那次模型调用（12/4：等分组再列提纲可能超过网关 15 秒）。和 /api/others 共用缓存，问题下的回答只取一次
      const o = { answers: await rawOthers(question, url) };
      const seen = new Set(snippets.map((s) => s.url).filter(Boolean));
      const bare = (t) => String(t || "").replace(/[\s，。！？、；：,.!?;:“”「」…]/g, "");
      const snipTexts = snippets.map((s) => bare(s.text));
      // 链接对不上时也按开头文字去重（题库片段就是从这些回答里摘的）
      const angleBare = bare(angle);
      const more = (o.answers || []).filter((a) => (!angleBare || bare(a.excerpt) !== angleBare)).filter((a) => (!a.url || !seen.has(String(a.url).split("?")[0])) && !snipTexts.some((t) => t.length >= 8 && (t.includes(bare(a.excerpt).slice(0, 16)) || bare(a.excerpt).includes(t.slice(0, 16)))));
      sources = [...snippets, ...more.map((a) => ({ text: String(a.excerpt || ""), author: a.author ? String(a.author) : "", outcome: "", url: String(a.url || "") }))];
    } catch (e) {
      console.log(`[提纲] 取别人的回答失败，只用题库片段：${e.message}`);
    }
  }
  if (noOthers) sources = [];
  if (v2) {
    const profile = await makeProfile({ question, angle, sources, url });
    const data = { ok: true, profile, lead: profile.lead, points: [] };
    outlineCache.set(key, { at: Date.now(), data });
    return res.json(data);
  }
  const r = await makeOutline({ question, angle, sources });
  const data = { ok: r.ok, lead: r.lead, points: r.ok ? r.points : [], sources: r.sources };
  if (r.ok) outlineCache.set(key, { at: Date.now(), data });
  res.json(data);
}));

// POST /api/cards  → 从采访记录抽素材卡
// 不传 only：从整份采访抽（12/4 检查点的退路）；传 only: [轮次]：只抽这几轮（补问的回答、逐轮测试）
// 抽卡函数单独导出，给 scripts/test-cards.mjs 用
export async function extractCards({ question, turns, cards = [], only, tag }) {
  cards = usableCards(cards, turns);
  // 不指定轮次时，每轮各抽一次、同时发出去（12/3 测试：一次抽整份会把几件事并成一张、漏掉不少，
  // 逐轮抽明显更好，每轮不到 1 秒，同时发总共也就一两秒）
  if (!only?.length) {
    const todo = turns.map((t, i) => i + 1).filter((n) => sourceTurn(turns[n - 1]) && turns[n - 1].a.trim() && !cards.some((c) => c.turn === n));
    const raws = await Promise.all(todo.map((n) => callCards({ question, turns: turns.slice(0, n), cards: [], only: [n], tag: `${tag || "抽卡（整份）"}·第${n}轮` })));
    let all = [...cards];
    const out = { cards: [], dropped: [], adjusted: [] };
    raws.forEach((raw, k) => {
      const r = checkCards(raw, turns, { existing: all, only: [todo[k]] });
      all = [...all, ...r.cards];
      out.cards.push(...r.cards); out.dropped.push(...r.dropped); out.adjusted.push(...r.adjusted);
    });
    return out;
  }
  only = only.filter((n) => sourceTurn(turns[n - 1]));
  if (!only.length) return { cards: [], dropped: [], adjusted: [] };
  const out = await callCards({ question, turns, cards, only, tag });
  return checkCards(out, turns, { existing: cards, only });
}

function callCards({ question, turns, cards, only, tag }) {
  return chat({
    json: true,
    thinking: THINKING.cards,
    temperature: TEMPERATURE.cards,
    tag: tag || `抽卡（第 ${only.join("、")} 轮）`,
    messages: [
      { role: "system", content: CARDS_SYSTEM },
      { role: "user", content: cardsUser({ question, turns, cards, only }) },
    ],
  });
}

router.post("/cards", wrap(async (req, res) => {
  const { question, turns } = readTurns(req.body);
  if (!turns.some((t) => sourceTurn(t) && t.a.trim())) return res.json({ cards: [] });
  const cards = Array.isArray(req.body?.cards) ? req.body.cards.slice(0, 60) : [];
  const only = Array.isArray(req.body?.only)
    ? req.body.only.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= turns.length)
    : undefined;
  const r = await extractCards({ question, turns, cards, only });
  res.json({ cards: r.cards });
}));

// 把模型输出的纯文本初稿拆成结构
export function parseDraft(text) {
  let title = "";
  let missing = [];
  const paragraphs = [];
  const blocks = String(text).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  for (const block of blocks) {
    for (const rawLine of block.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#\s+/.test(line) && !title && !paragraphs.length) { title = line.replace(/^#\s+/, ""); continue; }
      const m = line.match(/^(?:还缺什么|补上会更好)[:：]\s*(.*)$/);
      if (m) { missing = m[1].split(/[；;]|(?<=[？?])/).map((s) => s.trim()).filter(Boolean).slice(0, 3); continue; }
      const sources = [];
      const cardIds = [];
      const body = line.replace(/【来自第([^】]*)轮】/g, (_, nums) => {
        for (const n of nums.split(/[、,，\s]+/)) if (/^\d+$/.test(n)) sources.push(Number(n));
        return "";
      }).replace(/【\s*(c\d+(?:\s*[、,，\s]\s*c\d+)*)\s*】/gi, (_, ids) => {
        cardIds.push(...ids.split(/[、,，\s]+/).map((x) => x.toLowerCase()).filter(Boolean));
        return "";
      }).trim();
      if (!body) continue;
      const lastP = paragraphs.at(-1);
      // 同一个空行块里的多行合成一段
      if (lastP && lastP._block === block && !lastP.sources.length && !lastP.cards.length) {
        lastP.text += body; lastP.sources.push(...sources); lastP.cards.push(...cardIds);
      } else {
        paragraphs.push({ text: body, sources: [...new Set(sources)], cards: cardIds, _block: block });
      }
    }
  }
  return {
    title,
    paragraphs: paragraphs.map(({ text, sources, cards }) => ({ text, sources: [...new Set(sources)], ...(cards.length ? { cards: [...new Set(cards)] } : {}) })),
    missing,
  };
}

// 模型漏标出处时的兜底：段落里出现了某一轮回答中连续 4 个字的原文（至少 2 个汉字），就算用到了这一轮
// （「没有」「会的」这种短回答对不上，只能靠模型标）
export function fillSources(paragraphs, turns) {
  const said = turns.map((t) => sourceTurn(t) ? t.a.replace(/\s+/g, "") : "");
  for (const p of paragraphs) {
    if (p.sources.length) continue;
    const text = p.text.replace(/\s+/g, "");
    said.forEach((a, i) => {
      for (let k = 0; k + 4 <= a.length; k++) {
        const chunk = a.slice(k, k + 4);
        // 至少要有 2 个汉字，免得「vibe coding」这种英文词把不相干的轮次也算进来
        if ((chunk.match(/[\u4e00-\u9fff]/g) || []).length >= 2 && text.includes(chunk)) { p.sources.push(i + 1); break; }
      }
    });
  }
  return paragraphs;
}

// 4 个字一段、至少 2 个汉字的原文片段（用来判断稿子里的一句话是不是用了某段原话）
function chunks(text) {
  const a = String(text).replace(/\s+/g, "");
  const out = [];
  for (let k = 0; k + 4 <= a.length; k++) {
    const c = a.slice(k, k + 4);
    if ((c.match(/[\u4e00-\u9fff]/g) || []).length >= 2) out.push(c);
  }
  return out;
}

// 按卡片写稿之后：核对每段标的卡片编号；漏标的按原话补；算出每段的来源轮次和灰色过渡句
// - cards：每段用到的卡片编号（只留真实存在的）
// - sources：这些卡片来自第几轮（turns 里的位置，跳过的也算一轮）
// - transitions：和用户说过的话（卡片原话和每轮回答）都对不上的句子，页面显示成灰色（AI 补的写法）
export function attachCards(paragraphs, cards, turns = []) {
  // 去掉段首、句首单独的「没有，」「对，」这类回答记者的话（12/3 测试：提示词里写了，模型还是会照抄原话开头）
  const replyWords = /(^|[。！？!?]\s*)(?:没有|没|对|是的|是|会的|会|嗯|嗯嗯)[，,]\s*/g;
  for (const p of paragraphs) {
    let t = String(p.text);
    for (let k = 0; k < 3 && replyWords.test(t); k++) { replyWords.lastIndex = 0; t = t.replace(replyWords, "$1"); }
    p.text = t;
  }
  const byId = new Map(cards.map((c) => [c.id, c]));
  const cardChunks = cards.map((c) => [c.id, chunks(c.quote)]);
  for (const p of paragraphs) {
    const text = p.text.replace(/\s+/g, "");
    let ids = (p.cards || []).filter((id) => byId.has(id));
    if (!ids.length) ids = cardChunks.filter(([, cs]) => cs.some((c) => text.includes(c))).map(([id]) => id);
    p.cards = [...new Set(ids)];
    p.sources = [...new Set(p.cards.map((id) => byId.get(id).turn))].sort((a, b) => a - b);
    const all = new Set([...cardChunks.flatMap(([, cs]) => cs), ...turns.filter(sourceTurn).flatMap((t) => chunks(t.a))]);
    // 太短、切不出 4 个字的句子（例如「想试试。」）：整句去掉标点后出现在用户说过的话里，也算用户的话
    const saidAll = [...cards.map((c) => c.quote), ...turns.filter(sourceTurn).map((t) => t.a)].join("").replace(/[\s，。！？、；：,.!?;:]/g, "");
    const isSaid = (x) => { const bare = x.replace(/[\s，。！？、；：,.!?;:…]/g, ""); return bare.length > 0 && saidAll.includes(bare); };
    p.transitions = String(p.text)
      .split(/(?<=[。！？!?；…])/)
      .map((x) => x.trim())
      .filter((x) => x && !isSaid(x) && !chunks(x).some((c) => all.has(c)) && (x.match(/[\u4e00-\u9fff]/g) || []).length >= 2);
  }
  return paragraphs;
}

function readCards(body) {
  const list = Array.isArray(body?.cards) ? body.cards.slice(0, 80) : [];
  return list
    .filter((c) => c && /^c\d+$/.test(String(c.id)) && String(c.quote || "").trim())
    .map((c) => ({ id: String(c.id), turn: Number(c.turn) || 0, type: String(c.type || ""), slot: c.slot || null, text: String(c.text || "").slice(0, 40), quote: String(c.quote).slice(0, 500), ...(c.answer === true ? { answer: true } : {}) }));
}

// POST /api/draft  → SSE 流式成稿
// 带 cards 时按卡片写稿（第二版）；不带时照旧从问答整理（兼容旧页面）
// 想法（短版）先挑卡（12/4）：只写提示词「最多用 3 张卡」，模型还是常把所有卡塞进一段（test-cards：租房 131 字、Vibe Coding 139 字，几乎是回答原样）。
// 改成先让模型挑出「一个场景 + 最多两句相关的细节或感受」，只把这几张卡和它们那几轮的原话交给写稿。挑卡关思考，约 0.5–1 秒；出错就用全部卡
export async function pickIdeaCards({ question, cards, tag = "想法挑卡" }) {
  if (cards.length <= 3) return cards;
  try {
    const out = await chat({
      json: true,
      tag,
      temperature: 0,
      thinking: false,
      timeoutMs: 6000,
      messages: [
        { role: "system", content: `下面是一次采访记下的素材卡。接下来要写一条知乎「想法」，像朋友圈那样的短动态，只写一个最打动人的场景或瞬间。
请挑出写这条想法要用的卡：先挑一张最有画面的「场景」或「经过」（一个具体的时刻），再挑最多两张和这个时刻直接相关的细节或感受（当时的，或者现在回头看的）。一共最多 3 张。和这个时刻无关的经过、建议都不要。
如果知乎问题问的是态度或选择（「你愿意……吗」「值不值得」「后不后悔」），第一张先挑他亮明态度的那张卡（例如「不太愿意花时间做饭」），再挑一个场景，一共还是最多 3 张。
只输出 JSON：{"ids":["c3","c5"]}` },
        { role: "user", content: `知乎问题：${question}\n\n素材卡：\n${cards.map((c) => `${c.id}（${c.type}）：${c.quote}`).join("\n")}` },
      ],
    });
    const ids = new Set((Array.isArray(out?.ids) ? out.ids : []).map(String).slice(0, 3));
    const picked = cards.filter((c) => ids.has(c.id));
    return picked.length ? picked : cards;
  } catch (e) {
    console.log(`[想法] 挑卡失败，用全部卡：${e.message}`);
    return cards;
  }
}

// 12/5：写稿模型即使照抄了点选词，也不能把它作为用户说过的话推到前端。
function protectOptionWords(turns) {
  const clean = (text) => text.replace(/[\s\p{P}]/gu, "").toLowerCase();
  const said = turns.filter(sourceTurn).map((turn) => clean(turn.a));
  const options = turns.filter((turn) => turn.fromOption).map((turn) => clean(turn.a))
    .filter((value) => value.length > 1 && !said.some((answer) => answer.includes(value)));
  return (text) => options.length ? text.split(/(?<=[。！？!?；;])|(?=\n)|(?<=\n)/u).filter((sentence) => {
    const value = clean(sentence.replace(/【[^】]*】/g, ""));
    return !options.some((option) => option.length >= 3 ? value.includes(option) : value === option);
  }).join("") : text;
}

router.post("/draft", wrap(async (req, res) => {
  const { question, turns } = readTurns(req.body);
  const format = ["answer", "article", "idea"].includes(req.body?.format) ? req.body.format : "answer";
  if (!turns.some((t) => sourceTurn(t) && t.a.trim())) throw Errors.badInput("还没有用自己的话回答，没法成稿");
  const cards = usableCards(readCards(req.body), req.body.turns);
  const style = Object.hasOwn(STYLE_RULES, req.body?.style) ? req.body.style : "plain";
  const ctrl = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ctrl.abort(); });
  const sse = openSse(res);
  const answered = turns.filter(sourceTurn).length;
  const protectedDraft = turns.some((turn) => turn.fromOption);
  const filterDraft = protectOptionWords(turns);
  const onDelta = protectedDraft ? undefined : (text) => sse.delta(text);
  const safeText = (text) => {
    const safe = filterDraft(text);
    if (!parseDraft(safe).paragraphs.length) throw Errors.llmFormat();
    if (protectedDraft) sse.delta(safe);
    return safe;
  };
  if (cards.length) {
    // 想法：只用挑出来的几张卡，其他轮的原话也不给（不然模型又会把整段经过写进去）
    const useCards = format === "idea" ? await pickIdeaCards({ question, cards }) : cards;
    const keepTurns = new Set(useCards.map((c) => c.turn));
    const useTurns = useCards === cards ? turns : turns.map((t, i) => (t.fromOption || keepTurns.has(i + 1) ? t : { ...t, skipped: true }));
    const full = await chatStream({
      signal: ctrl.signal,
      tag: `按卡写稿（${style}${format === "idea" ? "·想法" : ""}）`,
      temperature: TEMPERATURE.draft,
      thinking: THINKING.draft,
      messages: [
        { role: "system", content: DRAFT_CARDS_SYSTEM },
        { role: "user", content: draftCardsUser({ question, cards: useCards, turns: useTurns, style, format }) },
      ],
      onDelta,
    });
    const parsed = parseDraft(safeText(full));
    attachCards(parsed.paragraphs, cards, turns);
    const short = cards.length < 5 || !cards.some((card) => card.type === "场景");
    if (short && !/哪(?:一次|一回|天|一幕)|什么(?:事|情形)|当时(?:发生|做)|讲一件/u.test(parsed.missing[0] || "")) {
      parsed.missing = ["哪一次你还记得当时发生了什么？", ...parsed.missing].slice(0, 3);
    }
    return sse.done({ ...parsed, format, style, short });
  }
  const full = await chatStream({
    signal: ctrl.signal,
    tag: "成稿",
    temperature: TEMPERATURE.draft,
    thinking: THINKING.draft,
    messages: [
      { role: "system", content: DRAFT_SYSTEM },
      { role: "user", content: draftUser({ question, turns, format }) },
    ],
    onDelta,
  });
  const parsed = parseDraft(safeText(full));
  fillSources(parsed.paragraphs, turns);
  sse.done({ ...parsed, format, short: answered < 3 });
}));

// 程序检查：成稿里出现、原话里没有的数字和数量说法
// 阿拉伯数字（如「3」「1.5」），以及中文数量（如「几秒」「两个小时」「十几次」）。
// 只查时间和钱，不查「一个」「一次」这种太常见的说法，免得误报。
// 中文数量是 12/2 回放后加的：记者问题里的「涮几秒」两次都混进成稿，模型核查也两次都没拦住。
export function numberIssues(paragraphs, turns) {
  const said = turns.filter(sourceTurn).map((t) => t.a).join("\n");
  const issues = [];
  paragraphs.forEach((p, i) => {
    const text = String(p.text);
    const found = [
      ...(text.match(/\d+(?:\.\d+)?/g) || []),
      ...(text.match(/[几一二两三四五六七八九十百千万半]+(?:秒|分钟|个小时|小时|天|周|个月|年|块钱|块|元)/g) || []),
    ];
    for (const n of new Set(found)) {
      if (!said.includes(n)) {
        const sentence = (String(p.text).split(/(?<=[。！？!?])/).find((s) => s.includes(n)) || p.text).trim();
        issues.push({ p: i, sentence, reason: `原话里没有「${n}」`, rewrite: null, kind: "number", value: n, ask: `稿子里写了「${n}」，你没说过这个数，实际是多少？` });
      }
    }
  });
  return issues;
}

// 把模型核查结果和程序查数字合在一起（导出给回放脚本用，保证回放看到的就是线上的结果）
export function mergeIssues(out, paragraphs, turns) {
  const norm = (x) => String(x).replace(/[\s，。！？、；：,.!?;:]/g, "");
  const modelIssues = (Array.isArray(out?.issues) ? out.issues : [])
    .filter((x) => Number.isInteger(x?.p) && x.p >= 0 && x.p < paragraphs.length && x.sentence)
    // 只是措辞、程度上的小出入（level: minor）：不改回原话、也不显示（12/4 实测：改回原话反而读着更别扭）
    .filter((x) => String(x.level || "major") !== "minor")
    .map((x) => ({ p: x.p, sentence: matchIssueText(paragraphs[x.p].text, String(x.sentence)), reason: String(x.reason || ""),
      rewrite: typeof x.rewrite === "string" ? x.rewrite : null, level: "major", kind: "model", ask: String(x.ask || "").trim().slice(0, 60) }))
    // 下面几种不自动替换，改成标黄让用户自己确认（12/2 回放：「真动手试，没有。」被改成「没有。」，放回稿子读不通）：
    // - 整句删除（rewrite 为空字符串）：不悄悄删掉用户可能说过的话
    // - 改写后剩不到 6 个字，或者删掉了原句一半以上
    .map((x) => {
      if (x.rewrite === null) return x;
      const left = norm(x.rewrite).length;
      if (left === 0 || left < 6 || left < norm(x.sentence).length * 0.5 || norm(x.rewrite) === norm(x.sentence)) return { ...x, rewrite: null };
      return x;
    });
  const extra = [];
  for (const n of numberIssues(paragraphs, turns)) {
    const same = modelIssues.find((m) => m.p === n.p && m.sentence.includes(n.sentence.slice(0, 8)));
    if (!same) { extra.push(n); continue; }
    // 模型也查到了这句：如果它的改写里还留着这个数字，就不自动替换，改成标黄
    if (typeof same.rewrite === "string" && same.rewrite.includes(n.value)) {
      same.rewrite = null;
      same.reason = `${same.reason}；${n.reason}`.slice(0, 40);
    }
  }
  return [...modelIssues, ...extra].map(({ value, ...rest }) => rest);
}

// 12/5：模型改了标点时仍把它指的原句对到当前段落上，供核查页标黄。
function matchIssueText(text, sentence) {
  if (text.includes(sentence)) return sentence;
  const clean = (value) => value.replace(/[\p{P}\s]/gu, "");
  const needle = clean(sentence);
  if (!needle) return sentence;
  const indices = [];
  let value = "";
  for (let i = 0; i < text.length; i++) {
    if (!clean(text[i])) continue;
    indices.push(i);
    value += text[i];
  }
  const start = value.indexOf(needle);
  return start < 0 ? sentence : text.slice(indices[start], indices[start + needle.length - 1] + 1);
}

// POST /api/verify  → 原话核查（模型逐句核对 + 程序查数字）
router.post("/verify", wrap(async (req, res) => {
  const { turns } = readTurns({ question: "核查", turns: req.body?.turns });
  const paragraphs = (Array.isArray(req.body?.paragraphs) ? req.body.paragraphs : [])
    .slice(0, 30).map((p) => ({ text: String(p?.text || "").slice(0, 2000) }));
  if (!paragraphs.length) throw Errors.badInput("没有要核查的段落");
  const messages = [
    { role: "system", content: VERIFY_SYSTEM },
    { role: "user", content: verifyUser({ paragraphs, turns }) },
  ];
  // 线上（AI Works）每个请求总共只有 15–20 秒（12/3 实测，网关限制）。核查开思考有时要 12 秒以上，
  // 所以开思考最多等 12 秒；等不到就关掉思考再核一次（约 1–2 秒），保证整个请求在限制以内
  let out;
  try {
    out = await chat({ json: true, tag: "原话核查", temperature: TEMPERATURE.verify, thinking: THINKING.verify, messages, timeoutMs: THINKING.verify ? 12000 : undefined });
  } catch (e) {
    if (!THINKING.verify || e.code !== "UPSTREAM_TIMEOUT") throw e;
    out = await chat({ json: true, tag: "原话核查（思考超时，改为不思考）", temperature: TEMPERATURE.verify, thinking: false, messages, timeoutMs: 8000 });
  }
  res.json({ issues: mergeIssues(out, paragraphs, turns) });
}));

// 核查补问之后，按用户的回答只重写那一段（导出给 scripts/test-ask.mjs 用）
// 程序兜底：重写前先找出这一段里用户说过的句子（除了有问题的那句），重写后少了哪句就带着提醒再写一次
export async function rewriteParagraph({ question, turns, cards, text, issue, answer, tag }) {
  const norm = (x) => String(x).replace(/[\s，。！？、；：,.!?;:…「」“”]/g, "");
  const probe = { text, cards: [] };
  attachCards([probe], cards, turns.slice(0, -1)); // 不算刚加的这一轮（补问的回答），只看原来这一段里哪些是他说过的
  const keep = String(text)
    .split(/(?<=[。！？!?；…])/)
    .map((x) => x.trim())
    .filter((x) => x && !probe.transitions.includes(x) && !x.includes(issue.sentence) && !issue.sentence.includes(x) && norm(x).length >= 4);
  const base = paraRewriteUser({ question, text, sentence: issue.sentence, reason: issue.reason, rewrite: issue.applied ? issue.rewrite : null, ask: issue.ask, answer, cards, turns, keep });
  const messages = [{ role: "system", content: PARA_REWRITE_SYSTEM }, { role: "user", content: base }];
  let out = null;
  let lost = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    out = await chat({ json: true, tag: `${tag || "补问后重写一段"}${attempt ? "（补回漏掉的句子）" : ""}`, temperature: TEMPERATURE.draft, thinking: false, timeoutMs: 12000, messages });
    const newText = String(out?.text || "").replace(/【[^】]*】/g, "").trim();
    if (!newText) throw Errors.llmFormat();
    lost = keep.filter((k) => !norm(newText).includes(norm(k)));
    if (!lost.length) break;
    messages.push({ role: "assistant", content: JSON.stringify(out) }, { role: "user", content: `你删掉了他说过的话：${lost.map((k) => `「${k}」`).join("")}。这些必须原样留着，只换掉没依据的部分。按同样的 JSON 格式重新输出。` });
  }
  if (lost.length) console.log(`[补问重写] 还是漏了 ${lost.length} 句他说过的话：${lost.join(" / ")}`);
  const paragraph = { text: String(out.text).replace(/【[^】]*】/g, "").trim(), cards: Array.isArray(out.cards) ? out.cards.map((x) => String(x).toLowerCase()) : [] };
  attachCards([paragraph], cards, turns);
  return { paragraph, lost };
}

// POST /api/draft/paragraph  → 核查补问之后，按用户的回答只重写那一段（第二版，12/3）
// 请求 { question, turns, cards, paragraph: { text }, issue: { sentence, reason, rewrite, applied, ask }, answer }
// 前端先把补问和回答当成新的一轮加进 turns、抽好新卡，再调这个接口
router.post("/draft/paragraph", wrap(async (req, res) => {
  const { question, turns } = readTurns(req.body);
  const cards = usableCards(readCards(req.body), req.body.turns || []);
  const text = String(req.body?.paragraph?.text || "").trim().slice(0, 2000);
  const i = req.body?.issue || {};
  const issue = {
    sentence: String(i.sentence || "").slice(0, 500),
    reason: String(i.reason || "").slice(0, 100),
    rewrite: typeof i.rewrite === "string" ? i.rewrite.slice(0, 500) : null,
    applied: Boolean(i.applied),
    ask: String(i.ask || "").slice(0, 200),
  };
  const answer = String(req.body?.answer || "").trim().slice(0, 2000);
  if (!text || !answer) throw Errors.badInput("缺少要改的段落或你的回答");
  const { paragraph } = await rewriteParagraph({ question, turns, cards, text, issue, answer });
  res.json({ paragraph });
}));

export default router;
