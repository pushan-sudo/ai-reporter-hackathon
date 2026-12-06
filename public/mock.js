// 模拟数据：格式和真实接口完全一样，只在网址带 ?mock=1 时使用。归属：主力。
// 所有模拟内容都标了「模拟」，避免被误当成真实结果。

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function presets() {
  // 12/5：首页主题和甲的选主题弹窗要用同一份主题列表。弹窗一直读真的 /api/presets（不用密钥），
  // 模拟模式这里原来只给 6 个假主题 → 在弹窗里选了别的主题，首页就对不上、只剩一两个。能读到真的就用真的
  try {
    const r = await fetch("/api/presets");
    if (r.ok) { const d = await r.json(); if (d?.topics?.length) return d; }
  } catch { /* 没有后端时用下面的假主题 */ }
  await wait(200);
  return { fetchedAt: "模拟", topics: ["考研", "找工作", "实习", "转专业", "租房", "兼职"].map((topic) => ({ topic, count: 5 })) };
}

const MOCK_SNIPPETS = [
  { outcome: "（模拟）没转正", text: "（模拟片段）实习三个月，最后一周才知道部门不招人了。那天下午我把工位收拾干净，抱着纸箱在电梯里站了很久，一句话也说不出来。后来秋招面试时，反而是那三个月写的周报帮了我。", key: "抱着纸箱在电梯里站了很久" },
  { outcome: "（模拟）转正了", text: "（模拟片段）我是靠一份没人愿意接的需求转正的。那份需求拖了两个月，我每天晚上多留一小时啃旧代码，答辩那天导师只问了一句：这个是你一个人做的吗？", key: "这个是你一个人做的吗？" },
  { outcome: "", text: "（模拟片段）说实话，实习最大的收获不是技术，是学会了在会上开口。第一次发言我声音都在抖", key: "第一次发言我声音都在抖" },
];

export async function questions(topic) {
  await wait(500);
  const list = Array.from({ length: 8 }, (_, i) => ({
    title: `（模拟问题 ${i + 1}）关于「${topic}」，你有哪些亲身经历？`,
    url: `https://www.zhihu.com/question/${1000 + i}`,
    source: i < 5 ? "preset" : "search",
    // 前几个带片段，后面的不带（模拟自填主题搜不到片段的情况）
    snippets: i < 3 ? MOCK_SNIPPETS.map((x) => ({ ...x, url: `https://www.zhihu.com/question/${1000 + i}/answer/1` })) : i < 5 ? [{ ...MOCK_SNIPPETS[0], url: "https://www.zhihu.com" }] : [],
  }));
  return { questions: list, notice: "当前是模拟数据" };
}

export async function others() {
  await wait(600);
  return {
    summary: "（模拟总结）已有回答大多在讲准备过程和心态变化，很少有人讲具体踩过的坑。",
    answers: [1, 2, 3].map((i) => ({ title: `模拟回答 ${i}`, excerpt: "这是一段模拟的回答摘要，用来调试页面样式。", voteup: 100 * i, author: `模拟答主${i}`, url: "https://www.zhihu.com" })),
  };
}

const Q = [
  ["先简单讲讲这件事的大概吧？", "先听你从头说"],
  ["当时最卡住你的是哪一步？", "你提到过程不太顺"],
  ["那一刻你心里在想什么？", "想知道你当时的感受"],
  ["后来是怎么解决的？", "你说卡住了，想知道转折"],
  ["如果重来一次，你会怎么做？", "想听听你的反思"],
  ["有什么想对后来人说的？", "看读者能学到什么"],
];

const MOCK_SLOTS = ["scene", "turn", "detail", "change", "angle", "advice"];
const MOCK_TYPES = ["场景", "经过", "细节", "感受", "观点"];

export async function next(question, turns, have = [], angle = "", homework = "", outline = null, state = {}) {
  await wait(700);
  if (state.version === 2) return next2(turns, have, state);
  const n = turns.length;
  const [q, why] = Q[n % Q.length];
  // 模拟这一轮的素材卡：取用户最后一句回答的第一句
  const last = turns.at(-1);
  const cards = [];
  if (last && !last.skipped && last.a.trim().length >= 5) {
    const id = have.reduce((m, c) => Math.max(m, Number(String(c.id).slice(1)) || 0), 0) + 1;
    const quote = last.a.split(/(?<=[。！？!?])/)[0].trim();
    cards.push({ id: `c${id}`, turn: n, type: MOCK_TYPES[(n - 1) % 5], slot: MOCK_SLOTS[(n - 1) % 6], text: `（模拟）${quote.slice(0, 10)}`, quote });
  }
  const all = [...have, ...cards];
  const target = MOCK_SLOTS.find((s) => !all.some((c) => c.slot === s)) || null;
  const slots = Object.fromEntries(MOCK_SLOTS.map((s) => [s, all.some((c) => c.slot === s) ? "done" : s === target ? "asking" : "todo"]));
  return {
    risk: "none",
    // 第一问带了功课才有「做过功课」那句
    unclear: Boolean(last && !last.skipped && /^[a-z]{1,3}$/.test(last.a.trim())),
    react: cards.length ? "（模拟）嗯嗯，记下了" : "",
    lead: !n && homework ? "（模拟）这个问题下大多在讲没转正有多难受，你点的这段不太一样，我想多听听" : "",
    cards,
    slots,
    target,
    question: `（模拟）${q}`,
    why: `（模拟）${why}`,
    options: last && last.a.trim().length < 5 ? ["（模拟）朋友劝的", "本来就想写"] : [],
    aspects: { 经过: n >= 1, 细节: n >= 2, 感受: n >= 3, 建议: n >= 5 },
    suggestDraft: n >= 5,
    crisis: false,
    // 提纲（模拟）：每块问 2 次就算聊完，按顺序往下；都聊完就收尾
    ...(outline ? mockOutlineStep(outline, turns) : {}),
  };
}

// 12/5：保留离线预览入口，也能看见 v2 的分气泡、选项和收尾。
function next2(turns, have, state) {
  const keys = ["core", "moment", "thoughts", "after", "answer"];
  const last = turns.at(-1);
  const skipped = last?.skipped;
  const count = turns.filter((turn) => !turn.skipped).length;
  const unclear = Boolean(last && !skipped && /^[a-z]{1,3}$/.test(last.a.trim()));
  const shortStreak = last && (skipped || unclear || last.a.trim().length < 6) ? (state.notes?.shortStreak || 0) + 1 : 0;
  const skeleton = Object.fromEntries(keys.map((key, i) => [key, count > i && !(unclear && count === i + 1)]));
  const target = keys.find((key) => !skeleton[key]) || null;
  const wrapUp = count >= 5 && !state.notes?.lastWrapAt;
  const summarize = count === 3 && !state.notes?.lastSummaryAt;
  const opener = state.profile?.stance || state.profile?.opener;
  const ack = !wrapUp && !summarize && count ? "（模拟）这段我记下了。" : "";
  const ask = wrapUp ? "" : !last && opener ? opener.ask : `（模拟）${Q[turns.length % Q.length][0]}`;
  const options = last && !skipped && shortStreak && !wrapUp && !summarize ? ["记不清了", "当时挺忙"] : [];
  const cards = [];
  if (last && !skipped && !unclear && !last.fromOption && last.a.trim().length >= 5) {
    const id = have.reduce((max, card) => Math.max(max, Number(String(card.id).slice(1)) || 0), 0) + 1;
    const quote = last.a.trim().split(/(?<=[。！？!?])/)[0];
    cards.push({ id: `c${id}`, turn: turns.length, type: "经过", slot: null, text: quote.slice(0, 16), quote });
  }
  const recap = [...have, ...cards].filter((card) => card.turn > turns.length - 4).slice(wrapUp ? -2 : -3).map((card) => card.quote);
  return { version: 2, risk: "none", crisis: false, unclear, ack, ask, question: ack + ask, options, cards, skeleton, target,
    ...(wrapUp || (summarize && recap.length >= 2) ? { recap } : {}),
    notes: { shortStreak, skeleton, lastSummaryAt: summarize ? turns.length : state.notes?.lastSummaryAt,
      lastWrapAt: wrapUp ? turns.length : state.notes?.lastWrapAt }, suggestDraft: count >= 5, wrapUp };
}

function mockOutlineStep(outline, turns) {
  const asked = {};
  for (const t of turns) if (t.point) asked[t.point] = (asked[t.point] || 0) + 1;
  const done = outline.filter((p) => p.done || (asked[p.id] || 0) >= 2).map((p) => p.id);
  const left = outline.filter((p) => !done.includes(p.id));
  if (turns.some((t) => String(t.q).includes("提纲上的几块都聊到了"))) return { point: null, outlineDone: done, wrapUp: false };
  if (!left.length) return { point: null, outlineDone: done, wrapUp: true, suggestDraft: true, question: "（模拟）提纲上的几块都聊到了～还有想补充的吗？", why: "要点都聊到了" };
  return { point: left[0].id, outlineDone: done, wrapUp: false };
}

// 模拟抽素材卡：每轮取回答的第一句当原话
export async function cards(question, turns, have = [], only) {
  await wait(500);
  let n = have.reduce((m, c) => Math.max(m, Number(String(c.id).slice(1)) || 0), 0);
  const out = [];
  turns.forEach((t, i) => {
    if (only && !only.includes(i + 1)) return;
    if (t.skipped || t.fromOption || t.a.trim().length < 5 || have.some((c) => c.turn === i + 1)) return;
    const quote = t.a.split(/(?<=[。！？!?])/)[0].trim();
    out.push({ id: `c${++n}`, turn: i + 1, type: "经过", slot: null, text: `（模拟）${quote.slice(0, 10)}`, quote });
  });
  return { cards: out };
}

export async function draft(question, turns, format, onDelta, extra = {}) {
  if (extra.cards?.length) {
    const paras = extra.cards.map((c) => ({ text: `${c.quote}（模拟过渡）。`, cards: [c.id], sources: [c.turn], transitions: ["（模拟过渡）。"] }));
    const text = `${paras.map((p) => `${p.text}【${p.cards[0]}】`).join("\n\n")}\n\n补上会更好：（模拟）当时是哪一天？；后来怎么样了？`;
    for (let i = 0; i < text.length; i += 6) { onDelta?.(text.slice(i, i + 6)); await wait(30); }
    return { title: "", paragraphs: paras, missing: ["（模拟）当时是哪一天？", "后来怎么样了？"], format, style: "plain", short: extra.cards.length < 4 };
  }
  const answered = turns.filter((t) => !t.skipped);
  const paras = answered.map((t, i) => `${t.a}【来自第${i + 1}轮】`);
  const text = `${paras.join("\n\n")}\n\n还缺什么：当时的具体时间；最后的结果`;
  for (let i = 0; i < text.length; i += 6) { onDelta?.(text.slice(i, i + 6)); await wait(30); }
  return {
    title: format === "article" ? "（模拟标题）" : "",
    paragraphs: answered.map((t, i) => ({ text: t.a, sources: [i + 1] })),
    missing: ["当时的具体时间", "最后的结果"],
    format,
    short: answered.length < 3,
  };
}

export async function verify(paragraphs) {
  await wait(800);
  const first = paragraphs[0]?.text || "";
  const second = paragraphs[1]?.text || "";
  const issues = [];
  if (first) issues.push({ p: 0, sentence: first.split(/(?<=[。！？])/)[0], reason: "（模拟）演示标黄效果", rewrite: null, kind: "model", ask: "（模拟）稿子里写了「这句」，你当时真是这样吗？" });
  // 第二段演示「已经自动改写、再问一句」
  if (second.includes("（模拟过渡）。")) issues.push({ p: 1, sentence: "（模拟过渡）。", reason: "（模拟）演示自动改写", rewrite: "", kind: "model", ask: "（模拟）稿子里写了「过渡」，你说过吗？" });
  return { issues };
}

export async function rewritePara(text, issue, answer) {
  await wait(700);
  const t = String(text).replace(issue.sentence, "") + `（模拟·按你的回答改写）${answer}`;
  return { paragraph: { text: t, cards: [], sources: [], transitions: ["（模拟·按你的回答改写）"] } };
}

// 采访提纲（12/4）：模拟 4 块，前两块带「别人怎么说」
export async function outline(question, angle, snippets = [], version2 = false) {
  await wait(900);
  const sn = snippets.find((x) => x.text !== angle) || snippets[0];
  const ex = sn ? { text: String(sn.text).slice(0, 30), author: sn.author || "知乎用户", outcome: sn.outcome || "", url: sn.url || "" } : null;
  if (version2) {
    const lead = ex ? "（模拟）这题下有人聊到当时的心情。" : "";
    return { ok: true, lead, points: [], profile: { lead, core: question, readerWants: [], stance: null,
      opener: { ask: "（模拟）这件事里，你最想从哪段说起？", options: ["开头", "最记得的那次"] }, examples: ex ? [ex] : [] } };
  }
  return {
    ok: true,
    lead: "（模拟）这个问题下不少人在讲那一刻的心情。",
    points: [
      { id: "p1", name: "（模拟）那一刻", ask: "（模拟）那天你人在哪、在干嘛？", options: ["在家", "在学校", "记不清了"], example: ex },
      { id: "p2", name: "（模拟）之前怎么准备", ask: "（模拟）那之前，一天大概怎么过？", options: ["图书馆", "在家"], example: ex },
      { id: "p3", name: "（模拟）最难的时候", ask: "（模拟）哪段时间最难熬？", options: [], example: null },
      { id: "p4", name: "（模拟）想说的话", ask: "（模拟）想对正在经历的人说什么？", options: [], example: null },
    ],
  };
}
