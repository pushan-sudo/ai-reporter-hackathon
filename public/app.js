// 页面逻辑：首页选题 → 采访 → 成稿 → 原话核查 → 复制跳转。归属：主力。
// 只通过 id 找元素（id 列表见 docs/接口约定.md「页面约定」），样式由 style.css 决定。

import { api, MOCK, request, REQUEST_INTERVIEW2 } from "./api.js";
import { experienceText, materialStatus } from "./interview-material.js";

const $ = (id) => document.getElementById(id);
const avatar = window.avatar || { setState() {}, intro() {} };
const STORE = "air.session";
const FALLBACK_TOPICS = ["考研", "找工作", "实习", "转专业", "租房", "兼职"];
const ASPECTS = ["经过", "细节", "感受", "建议"];
// 采访进度（素材槽）和素材卡类型，和 server/ai/cards.js 一致
const SLOT_NAMES = { scene: "开场场景", turn: "转折", detail: "具体细节", change: "当时 vs 现在", angle: "独特角度", advice: "给提问者的话", own: "你自己提的话题" };
const SLOT_STATE = { done: "已聊到", asking: "正在问", todo: "还没聊" };
// 12/5：v2 的五格由采访笔记推进，按 4 种题型动态显示贴题的进度名称。
const STANCE_Q_RE = /愿不愿意|愿意.*吗|会自己.*吗|值不值|要不要|该不该|后不后悔|喜不喜欢|还是.*呢|更多是.*还是|还应该坚持.*吗|自己.*还是.*|能让你快乐吗/u;
const GUIDE_Q_RE = /注意什么|避坑|前期准备|如何(?:选|找|判断|提高|调整)|哪些.*(?:准备|细节|费用|建议|坑|物品|小调整)|怎么(?:找|选|避|调整)|陷阱|骗局|经验可以分享|敲开.*的门|遇到「坑」怎么办/u;
const HABIT_Q_RE = /熬夜|习惯|每天|坚持|总是|经常搬家|体制内上班/u;

function interviewStepMeta() {
  const title = session?.question?.title || "";
  const profile = session?.profile || {};
  const text = `${title} ${profile.core || ""}`;
  const isBefore = profile.arcDirection === "before";
  if (profile.stance || STANCE_Q_RE.test(title)) {
    return {
      labels: { core: "你的选择", moment: "具体一次", thoughts: "心里怎么看", after: "权衡与看法", answer: "你的答案" },
      hints: {
        core: "想补充「你的选择」？说说你更倾向哪边，以及最主要的原因…",
        moment: "想补充「具体一次」？讲讲让你更坚定这个选择的一次经历…",
        thoughts: "想补充「心里怎么看」？说说你当时心里的真实想法…",
        after: "想补充「权衡与看法」？说说什么情况下会改变想法，或怎么看另一边的人…",
        answer: "想补充「你的答案」？用一两句话直接回答这道知乎问题…",
      },
    };
  }
  if (GUIDE_Q_RE.test(text)) {
    return {
      labels: { core: "你的情况", moment: "关键一次", thoughts: "当时怎么想", after: "踩坑与经验", answer: "你的建议" },
      hints: {
        core: "想补充「你的情况」？说说你当时的背景和最在意什么…",
        moment: "想补充「关键一次」？讲讲最让你长记性的一次具体经历…",
        thoughts: "想补充「当时怎么想」？说说那一刻你心里的真实念头…",
        after: "想补充「踩坑与经验」？说说踩过的弯路或后来调整的做法…",
        answer: "想补充「你的建议」？用一两句话总结最想提醒后来人的话…",
      },
    };
  }
  if (profile.habit || HABIT_Q_RE.test(title)) {
    return {
      labels: { core: "平时状态", moment: "典型一次", thoughts: "当时的念头", after: isBefore ? "怎么开始的" : "一路的变化", answer: "你的答案" },
      hints: {
        core: "想补充「平时状态」？说说你平时大概是什么情况…",
        moment: "想补充「典型一次」？讲讲最近或印象最深的一次具体经过…",
        thoughts: "想补充「当时的念头」？说说那一刻你心里在想什么…",
        after: isBefore ? "想补充「怎么开始的」？说说这种状态最早是怎么形成的…" : "想补充「一路的变化」？说说保持前后生活或心态上的变化…",
        answer: "想补充「你的答案」？用一两句话直接回答这道知乎问题…",
      },
    };
  }
  return {
    labels: { core: "这件事", moment: "关键一刻", thoughts: "当时怎么想", after: isBefore ? "怎么开始的" : "后来和现在", answer: "你的答案" },
    hints: {
      core: "想补充「这件事」？说说它的背景或你为什么在乎…",
      moment: "想补充「关键一刻」？讲讲印象最深的那一次具体发生了什么…",
      thoughts: "想补充「当时怎么想」？说说那一刻你心里的真实念头…",
      after: isBefore ? "想补充「怎么开始的」？说说这件事之前是怎么一步步开始的…" : "想补充「后来和现在」？说说这件事后来的变化，或你现在的看法…",
      answer: "想补充「你的答案」？用一两句话直接回答这道知乎问题…",
    },
  };
}
const CARD_CLASS = { 场景: "card-scene", 经过: "card-event", 细节: "card-detail", 感受: "card-feeling", 观点: "card-view" };

// ---------- 状态与本地存储 ----------
let session = load();
const showInterview2 = () => REQUEST_INTERVIEW2 && session?.interviewVersion !== 1;
function load() { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; } }
// 记者邀请阶段还没开聊，不保存：点「再看看」回首页，什么都不留下，上一次的采访也还在
function save() {
  if (session?.stage === "invite") return;
  if (session) session.updatedAt = Date.now();
  try { localStorage.setItem(STORE, JSON.stringify(session)); } catch { /* 存储不可用时忽略 */ }
}

// 「我的采访」（第二版）：开始新采访时，上一次聊过的采访不再被覆盖，挪进 air.interviews，首页可以接着聊。
// air.session 仍然是当前这一次（刷新恢复、其他同学的功能都照旧读它）
const ARCHIVE = "air.interviews";
const ARCHIVE_MAX = 8;
function loadArchive() { try { const a = JSON.parse(localStorage.getItem(ARCHIVE)); return Array.isArray(a) ? a : []; } catch { return []; } }
function saveArchive(list) { try { localStorage.setItem(ARCHIVE, JSON.stringify(list.slice(0, ARCHIVE_MAX))); } catch { /* 存满了就不存旧的 */ } }
const answeredCount = (x) => (x?.turns || []).filter((t) => !t.skipped && !t.fromCheck).length;
const worthKeeping = (x) => x?.question && x.stage !== "invite" && answeredCount(x) > 0;
// 把一次采访挪进「我的采访」（已经在里面的就更新）
function archive(x) {
  if (!worthKeeping(x)) return;
  x.id = x.id || `s${x.updatedAt || Date.now()}`;
  saveArchive([x, ...loadArchive().filter((y) => y.id !== x.id)]);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function toast(msg, ms = 2600) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function notice(id, msg) { const n = $(id); n.textContent = msg || ""; n.hidden = !msg; }

function show(screen) {
  for (const s of ["screen-home", "screen-interview", "screen-draft"]) $(s).hidden = s !== screen;
  // 12/5：采访页记者一直在屏幕上，其他页面闲置后可以躲到旁边（记者文件没加载时 avatar 是空壳，没有 stay）
  avatar.stay?.(screen === "screen-interview");
  if (session) { session.screen = screen; save(); }
  if (screen === "screen-home") renderMyInterviews();
  // 一屏布局：内容在各自的滚动区里。切页时滚回顶部；对话页滚到最新一条
  for (const x of document.querySelectorAll(`#${screen} .scroll, #${screen} .chat-scroll, #${screen} .draft-layout`)) x.scrollTop = screen === "screen-interview" ? x.scrollHeight : 0;
  window.scrollTo(0, 0);
}

// retry：给一个「重试」按钮（接在提示后面），点了重新做刚才那一步
function fail(err, where, retry) {
  avatar.setState("error");
  const msg = err?.message || "出错了，请重试";
  if (!where) return toast(msg);
  notice(where, msg);
  if (retry) {
    const b = el("button", "link retry", "重试");
    b.type = "button";
    b.addEventListener("click", () => { notice(where, ""); retry(); });
    $(where).append(" ", b);
  }
}

// 心理援助热线（12/3 查证：12356 是国家卫健委设置的全国统一心理援助热线，2025 年 5 月 1 日起全国 31 个省份都已开通）
const HOTLINE = "如果你正感到很难受，可以拨打全国心理援助热线 12356，或者联系身边信任的人；如果有紧急危险，请拨打 110 或 120。";
function hotlineEl() { return el("div", "msg hotline", HOTLINE); }

// 线上服务一段时间没人用会休眠，第一次请求要多等几秒：超过 5 秒还没回来就提示一次
document.addEventListener("air:slow", () => {
  if (fail.slowShown) return;
  fail.slowShown = true;
  toast("服务器刚醒，第一次会慢几秒，请稍等…", 4000);
});

// ---------- 首页 ----------
async function initHome() {
  // 12/5 去掉了故事本：清掉以前留在浏览器里的数据
  try { localStorage.removeItem("air.storybook"); } catch { /* 忽略 */ }
  if (MOCK) toast("当前是模拟数据模式（网址带 ?mock=1）");
  renderMyInterviews();
  // 主题标签：按 presets.json 里的顺序全部画出来。
  // 首页只显示哪几个由甲的 features/topics.js 决定（开场选的领域；跳过就用 defaultTopics），它会把其余的藏起来，
  // 并在下面加「想换几个主题？」。所以这里不再自己做「更多主题」（12/3 晚两边撞了，按甲的来）
  let topics = FALLBACK_TOPICS.map((topic) => ({ topic }));
  try { const p = await api.presets(); if (p?.topics?.length) topics = p.topics; } catch { /* 用默认主题 */ }
  const box = $("topic-cards");
  box.textContent = "";
  for (const t of topics) {
    const b = el("button", "topic-card", t.topic);
    b.type = "button";
    b.dataset.topic = t.topic;
    if (t.desc) b.title = t.desc;
    b.addEventListener("click", () => openQuestions(t.topic));
    box.appendChild(b);
  }
}

// ---------- 首页：我的采访（第二版） ----------
// 页面里还没有 my-interviews（界面同学还没加）时，临时生成一个，放在开场白下面
function myBox() {
  let box = $("my-interviews");
  if (box) return box;
  box = el("div");
  box.id = "my-interviews";
  box.hidden = true;
  document.querySelector("#screen-home .home-card")?.before(box);
  return box;
}

// 12/5 首页改版：完整列表默认收起，点右上角「我的采访（N）」展开；最上面只放一条「继续上次的采访」
let myOpen = false;
let shownDraftId = null;
const draftIdentity = (x) => x.id || `${x.updatedAt || 0}:${x.question.title}`;
const draftMeta = (x) => `聊了 ${answeredCount(x)} 轮 · ${x.draft ? "已成稿" : "采访中"}`;
function renderMyInterviews() {
  const box = myBox();
  box.textContent = "";
  const cur = worthKeeping(session) ? [session] : [];
  const list = [...cur, ...loadArchive().filter((x) => !cur.some((c) => c.id && c.id === x.id))]
    .filter(worthKeeping)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!list.length) myOpen = false;
  box.hidden = !list.length || !myOpen;
  const entry = $("my-entry");
  if (entry) {
    entry.hidden = !list.length;
    entry.textContent = myOpen ? "收起我的采访" : `我的采访（${list.length}）`;
    entry.setAttribute("aria-expanded", String(myOpen));
  }
  renderResume(list);
  if (!list.length) return;
  box.appendChild(el("h2", "section-title", "我的采访"));
  for (const x of list) {
    const item = el("div", "my-interview");
    item.appendChild(el("p", "mi-title", x.question.title));
    const d = x.updatedAt ? new Date(x.updatedAt) : null;
    const meta = [`聊了 ${answeredCount(x)} 轮`, d ? `${d.getMonth() + 1}/${d.getDate()}` : "", x.draft ? "有稿子" : ""].filter(Boolean).join(" · ");
    item.appendChild(el("p", "mi-meta", meta));
    const row = el("div", "row");
    const go = el("button", "mi-continue", x.draft ? "看稿子" : "接着聊");
    const del = el("button", "mi-delete link", "删掉");
    go.type = "button"; del.type = "button";
    go.addEventListener("click", () => continueInterview(x));
    del.addEventListener("click", () => deleteInterview(x));
    row.append(go, del);
    item.appendChild(row);
    box.appendChild(item);
  }
}

// 首页最上面的一条：继续上次的采访（展开完整列表时就不重复显示）
function renderResume(list) {
  const box = $("home-resume");
  if (!box) return;
  const x = list.find((entry) => draftIdentity(entry) === shownDraftId) || list[0];
  box.textContent = "";
  box.hidden = !x || myOpen;
  if (!x) return;
  const text = el("p", "hr-text");
  text.append(el("span", "hr-label", "我的采访"), el("span", "hr-title", x.question.title), el("span", "hr-meta", draftMeta(x)));
  const actions = el("div", "hr-actions");
  const go = el("button", "hr-go", x.draft ? "看稿子" : "继续聊");
  go.type = "button";
  go.addEventListener("click", () => continueInterview(x, Boolean(x.draft)));
  actions.append(go);
  if (list.length > 1) {
    const toggle = el("button", "hr-switch secondary", "换一篇 ▾");
    toggle.type = "button"; toggle.id = "my-drafts-toggle";
    toggle.setAttribute("aria-controls", "my-drafts-options"); toggle.setAttribute("aria-expanded", "false");
    const menu = el("div", "hr-options"); menu.id = "my-drafts-options"; menu.hidden = true;
    toggle.addEventListener("click", () => {
      menu.hidden = !menu.hidden;
      toggle.setAttribute("aria-expanded", String(!menu.hidden));
    });
    for (const entry of list) {
      const current = entry === x;
      const item = el("button", "hr-option"); item.type = "button";
      item.setAttribute("aria-pressed", String(current));
      item.append(el("span", "hr-check", current ? "✓" : ""), el("span", "hr-option-title", entry.question.title), el("span", "hr-option-meta", draftMeta(entry)));
      item.addEventListener("click", () => {
        shownDraftId = draftIdentity(entry);
        renderResume(list);
        $("my-drafts-toggle")?.focus({ preventScroll: true });
      });
      menu.append(item);
    }
    actions.append(toggle, menu);
  }
  const del = el("button", "mi-delete link", "删掉");
  del.type = "button";
  del.addEventListener("click", () => deleteInterview(x));
  actions.append(del);
  box.append(text, actions);
}

function continueInterview(x, openDraft = false) {
  if (session !== x) {
    // 当前这一次先挪进「我的采访」，再把要接着聊的那一次拿出来当当前采访
    archive(session);
    saveArchive(loadArchive().filter((y) => y.id !== x.id));
    session = x;
    pickedOption = null;
    $("answer-input").value = "";
    save();
  }
  if (openDraft && session.draft) session.screen = "screen-draft";
  resume(true);
}

function closeDraftPicker() {
  const options = $("my-drafts-options");
  if (options && !options.hidden) {
    options.hidden = true;
    $("my-drafts-toggle")?.setAttribute("aria-expanded", "false");
    return true;
  }
  return false;
}

function deleteInterview(x) {
  if (!confirm(`删掉「${x.question.title}」这次采访吗？删掉后找不回来。`)) return;
  saveArchive(loadArchive().filter((y) => y.id !== x.id));
  if (session === x || (session?.id && session.id === x.id)) {
    session = null;
    try { localStorage.removeItem(STORE); } catch { /* 忽略 */ }
  }
  renderMyInterviews();
  toast("已删掉");
}

// 回到一次采访上次所在的页面（刷新恢复、「我的采访」接着聊都用它）
function resume(fromList = false) {
  if (!session?.question) return;
  if (session.draft && (session.screen === "screen-draft" || (fromList && session.screen !== "screen-interview"))) {
    show("screen-draft"); $("draft-title").textContent = session.question.title; renderDraftOptions();
    renderDraft(); renderMissing(); renderOthers(session.others, ensureSideList(), ensureSideSummary());
    if (showInterview2()) draftNotice();
    $("draft-status").textContent = "这是上次的稿子";
    if (session.draft.verified || session.draft.issues?.length) updateVerifyStatus();
  } else if (session.screen === "screen-interview" || fromList) {
    if (showInterview2() && !session.profile) prepareOutline();
    renderInterview(); show("screen-interview");
    if (!session.pending) askNext(); else avatar.setState("asking");
  }
}

// ---------- 首页：问题卡片（第二版） ----------
// 点主题标签或搜自填主题后，问题以卡片显示在首页：折叠时一句别人的经历（12/5 试用：两句太长），展开后 2–3 段原文摘要，
// 每段有「去知乎看全文」和「我也是」；没有合适的片段就点「我也说说」。
// 页面里还没有 question-cards-area（界面同学还没加）时，按 id 清单的结构样板临时生成一份，放在自填主题下面。
const PAGE = 3; // 12/5 试用：一次 5 张往下翻太长 → 3 张，「换一批」看后面的
function cardsArea() {
  let area = $("question-cards-area");
  if (area) return area;
  area = el("div");
  area.id = "question-cards-area";
  area.hidden = true;
  const title = el("h2", "section-title"); title.id = "question-cards-title";
  const tip = el("p", "notice"); tip.id = "question-cards-notice"; tip.hidden = true;
  const box = el("div"); box.id = "question-cards";
  const more = el("button", "secondary", "换一批"); more.id = "question-cards-more"; more.type = "button";
  area.append(title, tip, box, more);
  ($("topic-input").closest(".row") || $("topic-cards")).after(area);
  return area;
}

let cardState = { list: [], page: 0 };
let cardTicket = 0;
async function openQuestions(topic) {
  document.querySelectorAll("#topic-cards .topic-card").forEach((b) => b.classList.toggle("on", b.dataset.topic === topic));
  cardsArea().hidden = false;
  $("question-cards-title").textContent = `「${topic}」相关的问题`;
  const box = $("question-cards");
  box.textContent = "";
  box.appendChild(el("p", "note", "正在找问题…"));
  $("question-cards-more").hidden = true;
  notice("question-cards-notice", "");
  avatar.setState("thinking");
  // 连点两个主题时，只认最后一次的结果
  const ticket = ++cardTicket;
  try {
    const r = await api.questions(topic);
    if (ticket !== cardTicket) return;
    cardState = { list: r.questions || [], page: 0 };
    notice("question-cards-notice", r.notice);
    renderQuestionCards();
    avatar.setState("idle");
  } catch (e) {
    if (ticket !== cardTicket) return;
    box.textContent = "";
    fail(e, "question-cards-notice", () => openQuestions(topic));
  }
}

function renderQuestionCards() {
  const box = $("question-cards");
  box.textContent = "";
  const start = cardState.page * PAGE;
  for (const q of cardState.list.slice(start, start + PAGE)) box.appendChild(questionCard(q));
  if (!cardState.list.length && $("question-cards-notice").hidden) box.appendChild(el("p", "note", "没有找到合适的问题，换个主题试试，或者直接粘贴问题。"));
  $("question-cards-more").hidden = cardState.list.length <= PAGE;
}

const usableSnippets = (q) => (q.snippets || []).filter((x) => x && String(x.text || "").trim()).slice(0, 3);

// 折叠时只显示一句：优先用记者挑出的那句（key），没有就用第一段的开头
function previewPicks(snippets) {
  return [snippets.find((x) => x.key) || snippets[0]].filter(Boolean);
}

function questionCard(q) {
  const snippets = usableSnippets(q);
  const card = el("div", "question-card");
  // 卡片头：问题标题 +（展开时显示）「3 种经历 · 原文摘要 · 蓝底是记者挑出的那句」
  const head = el("div", "qc-head");
  head.appendChild(el("h3", "qc-title", q.title));
  if (snippets.length) head.appendChild(el("span", "qc-meta", `${snippets.length} 种经历 · 原文摘要 · 蓝底是记者挑出的那句，一字不改来自原文`));
  card.appendChild(head);
  if (snippets.length) {
    const preview = el("div", "qc-preview");
    for (const x of previewPicks(snippets)) preview.appendChild(el("p", "qc-preview-line", x.key || x.text.slice(0, 40)));
    card.appendChild(preview);

    const wrap = el("div", "qc-snippets");
    wrap.hidden = true;
    if (snippets.length > 1) {
      // 手机上用标签切换几段摘要；电脑上 3 段并排，标签由样式藏起来
      const tabs = el("div", "qc-tabs");
      tabs.setAttribute("role", "tablist");
      snippets.forEach((x, i) => {
        const t = el("button", "qc-tab" + (i ? "" : " on"), x.outcome || `第 ${i + 1} 段`);
        t.type = "button";
        t.setAttribute("role", "tab");
        t.addEventListener("click", () => {
          tabs.querySelectorAll(".qc-tab").forEach((b, j) => b.classList.toggle("on", j === i));
          wrap.querySelectorAll(".snippet").forEach((b, j) => b.classList.toggle("on", j === i));
        });
        tabs.appendChild(t);
      });
      wrap.appendChild(tabs);
    }
    snippets.forEach((x, i) => wrap.appendChild(snippetEl(q, x, i)));
    card.appendChild(wrap);
  }
  const actions = el("div", "qc-actions");
  if (snippets.length) {
    const toggle = el("button", "qc-toggle secondary", "展开看看");
    toggle.type = "button";
    toggle.addEventListener("click", () => {
      const open = !card.classList.contains("open");
      // 一次只展开一张，免得一屏全是字
      if (open) document.querySelectorAll("#question-cards .question-card.open").forEach((c) => { if (c !== card) setCardOpen(c, false); });
      setCardOpen(card, open);
      if (open) card.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    actions.appendChild(toggle);
  }
  // 展开时这里显示「没有你的？我也说说」，折叠时是「都不像我，我也说说」
  if (snippets.length) actions.appendChild(el("span", "note qc-none", "没有你的？"));
  const tell = el("button", "btn-tell" + (snippets.length ? " link" : ""), snippets.length ? "都不像我，我也说说" : "我也说说");
  tell.type = "button";
  tell.addEventListener("click", () => startInterview(q));
  actions.appendChild(tell);
  card.appendChild(actions);
  return card;
}

function setCardOpen(card, open) {
  card.classList.toggle("open", open);
  const wrap = card.querySelector(".qc-snippets");
  if (wrap) wrap.hidden = !open;
  const t = card.querySelector(".qc-toggle");
  if (t) t.textContent = open ? "收起" : "展开看看";
  const tell = card.querySelector(".btn-tell");
  if (tell && wrap) tell.textContent = open ? "我也说说" : "都不像我，我也说说";
}

// 一段原文摘要：「结局 · 答主」+ 约 200 字摘要（「戳人的那一句」用 <mark> 标出，一字不改来自原文）+ 去知乎看全文 + 我也是
function snippetEl(q, x, i) {
  const box = el("div", "snippet" + (i ? "" : " on"));
  const head = el("p", "snippet-head");
  if (x.outcome) head.appendChild(el("span", "snippet-outcome", x.outcome));
  head.appendChild(el("span", "snippet-author", x.author ? `${x.author} 的回答` : "知乎答主的回答"));
  box.appendChild(head);
  const p = el("p", "snippet-text");
  const text = String(x.text).trim();
  const k = x.key ? text.indexOf(x.key) : -1;
  if (k >= 0) p.append(text.slice(0, k), el("mark", "snippet-key", x.key), text.slice(k + x.key.length));
  else p.textContent = text;
  // 摘要是从原文截出来的，没在句末结束就补个省略号，提示后面还有
  if (!/[。！？!?…」”）)]$/.test(text)) p.append("…");
  box.appendChild(p);
  const row = el("div", "row snippet-actions");
  if (x.url) {
    const a = el("a", "snippet-link zh-go", "去知乎看全文 ↗");
    a.href = x.url; a.target = "_blank"; a.rel = "noopener";
    row.appendChild(a);
  }
  const me = el("button", "btn-metoo", "我也是");
  me.type = "button";
  me.addEventListener("click", () => startInterview(q, { snippet: x }));
  row.appendChild(me);
  box.appendChild(row);
  return box;
}

// 旧的问题列表弹层：「没有具体问题？」找到经历后选相关问题时在用（window.app.showQuestions）
let qState = { list: [], page: 0 };
function renderQuestions() {
  const ul = $("question-list");
  ul.textContent = "";
  const start = qState.page * 5;
  const items = qState.list.slice(start, start + 5);
  for (const q of items) {
    const li = el("li", "question-item", q.title);
    // 12/5：标一下问题从哪来（甲的 /api/questions 和「没有具体问题？」的 AI 生成都带 source），AI 生成的知乎上还没有
    const from = { preset: "精选题库", search: "知乎搜索", recommend: "知乎推荐", ai: "AI 生成·知乎上还没有这个问题" }[q.source];
    if (from) li.appendChild(el("span", "q-source", from));
    li.tabIndex = 0;
    li.addEventListener("click", () => startInterview(q));
    li.addEventListener("keydown", (e) => { if (e.key === "Enter") startInterview(q); });
    ul.appendChild(li);
  }
  $("question-more").hidden = qState.list.length <= 5;
}

const isZhihuLink = (s) => /(?:zhihu\.com\/(?:question|answer)\/\d+|zhuanlan\.zhihu\.com\/p\/\d+)/i.test(s);
const isAnyUrl = (s) => /^https?:\/\//i.test(String(s || "").trim());

// 第 1 层：如果用户直接粘贴了知乎 App/网页的分享文案（带标题 + 链接），0 秒拆出标题
function extractShareTitle(raw) {
  const cleaned = String(raw || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/分享自知乎.*$/u, "")
    .replace(/\s*[-–—|]\s*[^-–—|]{1,20}的(?:回答|文章)\s*[-–—|]\s*知乎\s*$/u, "")
    .replace(/\s*[-–—|]\s*知乎(?:专栏)?\s*$/u, "")
    .replace(/^[【「“"'《]+|[】」”"'》]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 4 ? cleaned : "";
}

function submitPaste() {
  const input = $("paste-input").value.trim();
  if (!input) return toast("先输入或粘贴一个知乎问题标题");
  const manualTitle = $("paste-title-input").value.trim();
  if (isZhihuLink(input)) {
    const qm = input.match(/zhihu\.com\/question\/(\d+)/i);
    const isArticle = /zhuanlan\.zhihu\.com\/p\/\d+/i.test(input);
    const questionUrl = qm ? `https://www.zhihu.com/question/${qm[1]}` : null;
    const inlineTitle = manualTitle || extractShareTitle(input);
    if (inlineTitle) {
      return startInterview({ title: inlineTitle.slice(0, 200), url: questionUrl }, { format: isArticle ? "article" : "answer" });
    }
    $("paste-title-row").hidden = false;
    $("paste-title-input").focus();
    return toast("知乎不支持仅凭链接读取标题，请顺手粘贴一下问题标题");
  }
  if (isAnyUrl(input)) {
    if (!manualTitle) {
      $("paste-title-row").hidden = false;
      $("paste-title-input").focus();
      return toast("请再输入一下这个问题的标题");
    }
    return startInterview({ title: manualTitle.slice(0, 200), url: null });
  }
  startInterview({ title: input.slice(0, 200), url: null });
}

// ---------- 采访 ----------
// 所有入口（「我也是」「我也说说」、粘贴问题、「没有具体问题？」）都先到记者邀请：「想聊聊吗？」，点「我们聊聊」才开始问。
// opts.snippet：用户点「我也是」的那段别人的经历（记者从这段问起）；opts.noOthers：讲自己的经历，不看别人的回答
let homeScrollTop = 0;
function startInterview(q, opts = {}) {
  $("question-panel").hidden = true;
  // 记住首页滚到哪了：点「再看看」回来时停在刚才那张卡片
  homeScrollTop = document.querySelector("#screen-home .scroll")?.scrollTop || 0;
  const format = ["answer", "article", "idea"].includes(opts.format) ? opts.format : "answer";
  const snippet = opts.snippet || null;
  pickedOption = null;
  $("answer-input").value = "";
  session = {
    question: { title: q.title, url: q.url || null, ...(q.source === "ai" ? { ai: true } : {}) },
    format,
    stage: "invite",
    angle: snippet ? String(snippet.text) : "",
    angleSnippet: snippet,
    snippets: usableSnippets(q),
    noOthers: Boolean(opts.noOthers),
    turns: [], pending: null, aspects: {}, draft: null, others: null, cards: [], outline: null,
  };
  selectSide("side-tab-cards");
  setSideOpen(false);
  renderInterview();
  show("screen-interview");
  avatar.setState("asking");
  prepareOthers();
  prepareOutline();
}

// ---------- 采访提纲（12/4） ----------
// 用户还在看记者邀请时，后台根据别人的回答列提纲（约 3–8 秒）；点「我们聊聊」时还没好就最多再等 8 秒，等不到就用原来的第一问
let outlineReady = Promise.resolve();
function prepareOutline() {
  const mine = session;
  const snippets = (mine.snippets || []).map(({ text, author, outcome, url }) => ({ text, author, outcome, url }));
  outlineReady = api.outline(mine.question.title, mine.angle || "", snippets, mine.noOthers, mine.question.url)
    .then((r) => {
      if (r?.ok && r.profile) {
        mine.profile = r.profile;
        mine.interviewVersion = 2;
      } else {
        if (Array.isArray(r?.points)) mine.interviewVersion = 1;
        if (r?.ok && r.points?.length) mine.outline = { lead: r.lead || "", points: r.points.map((p) => ({ ...p, done: false })) };
      }
      if (session !== mine) return;
      if (mine.stage !== "invite") save();
      renderBoard();
      renderPeers();
      renderAspects();
    })
    .catch((e) => console.warn("[提纲] 没列出来，用原来的问法：", e.message));
}
const outlinePoint = (id) => session?.outline?.points?.find((p) => p.id === id) || null;
// 送给后端的提纲进度：每块的名字、第一问、是否聊完
const outlineStatus = () => session?.outline?.points?.map(({ id, name, ask, done, stance }) => ({ id, name, ask, done, ...(stance ? { stance } : {}) })) || null;

const FORMAT_NAME = { answer: "回答", article: "文章", idea: "想法" };
// 完整版用哪种格式：有知乎问题就是回答；从「没有具体问题？」进来（讲自己的经历）就是文章
const fullFormat = () => (session?.noOthers ? "article" : "answer");
function inviteText() {
  const tail = `想聊聊吗？大概 5 分钟，聊完我帮你整理成一篇${FORMAT_NAME[session.format] || "回答"}。`;
  const key = String(session.angleSnippet?.key || "").trim().replace(/[。！？!?，,；;：:\s]+$/, "");
  if (key) return `你停在了这一句：「${key}」。你也有过类似的经历？${tail}`;
  if (session.noOthers) return tail;
  return `这个问题，你也有自己的经历？${tail}`;
}

// 页面里还没有 invite（界面同学还没加）时，按 id 清单的结构样板临时生成一份，放在对话区前面
function inviteBox() {
  let box = $("invite");
  if (box) return box;
  box = el("div");
  box.id = "invite";
  box.hidden = true;
  const p = el("p"); p.id = "invite-text";
  const row = el("div", "row");
  const yes = el("button", "", "我们聊聊"); yes.id = "btn-chat-start"; yes.type = "button";
  const later = el("button", "secondary", "再看看"); later.id = "btn-chat-later"; later.type = "button";
  row.append(yes, later);
  const n = el("p", "note", "大概 5 分钟，随时可以说「差不多了」；点「再看看」回到首页，什么都不会保存。"); n.id = "invite-note";
  box.append(p, row, n);
  $("chat").before(box);
  return box;
}
const composer = () => $("composer") || document.querySelector("#screen-interview .composer");

function startChat() {
  if (!session || session.stage !== "invite") return;
  // 上一次的采访挪进「我的采访」，这一次成为当前采访
  archive(load());
  session.id = `s${Date.now()}`;
  session.stage = "chat";
  save();
  renderInterview();
  emit("air:interview-start");
  askNext();
}

function chatLater() {
  // 什么都不保存：回到首页，上一次的采访（如果有）原样留着
  session = load();
  show("screen-home");
  const home = document.querySelector("#screen-home .scroll");
  if (home) home.scrollTop = homeScrollTop;
  avatar.setState("idle");
}

function emit(name) { document.dispatchEvent(new CustomEvent(name, { detail: session ? JSON.parse(JSON.stringify(session)) : null })); }

function renderInterview() {
  session.cards = ownInterviewCards();
  $("interview-title").textContent = session.question.title;
  const inviting = session.stage === "invite";
  const box = inviteBox();
  box.hidden = !inviting;
  if (inviting) $("invite-text").textContent = inviteText();
  const c = composer();
  if (c) c.hidden = inviting;
  $("btn-draft").hidden = inviting;
  renderSub();
  const chat = $("chat");
  chat.textContent = "";
  const v2 = showInterview2();
  $("answer-input").placeholder = v2 ? "说说你的经历…（Enter 发送，Shift + Enter 换行）" : "说说你的经历…（Ctrl + Enter 发送）";
  const seen = new Set();
  for (const [i, t] of session.turns.entries()) {
    if (v2) chat.append(reporterGroup(t, false));
    else chat.appendChild(reporterMsg(t.q, v2 ? "" : t.why, { care: t.care, lead: t.lead, point: v2 ? null : t.point, firstOfPoint: !seen.has(t.point) }));
    if (t.point) seen.add(t.point);
    chat.appendChild(answerMessage(t, i + 1));
    if (!v2 && t.newCards?.length) chat.appendChild(cardsPill(t.newCards));
  }
  if (session.pending) {
    if (v2) chat.append(reporterGroup(session.pending, true));
    else chat.appendChild(reporterMsg(session.pending.q, v2 ? "" : session.pending.why, { ...session.pending, point: v2 ? null : session.pending.point, firstOfPoint: !seen.has(session.pending.point) }));
  }
  if (session.crisis) chat.appendChild(hotlineEl());
  if (v2) renderInterview2Notice();
  renderAspects();
  renderBoard();
  renderAngle();
  renderOthers(session.others, $("others-list"), $("others-summary"));
  renderPeers();
  setBusy(busy);
}

function cardsPill(types) {
  return el("div", "msg-cards-new", `新记下 ${types.length} 张：${[...new Set(types)].join(" · ")}（${window.matchMedia("(max-width: 899px)").matches ? "上面" : "右侧"}素材板）`);
}

function answerMessage(turn, n) {
  const bubble = turn.skipped ? el("div", "msg msg-user msg-skipped", "（跳过了）") : el("div", "msg msg-user", turn.a);
  if (!showInterview2()) return bubble;
  const row = el("div", "interview-answer");
  row.dataset.answerTurn = String(n);
  row.append(bubble);
  addCardMarker(row, n);
  return row;
}

function addCardMarker(row, n) {
  const cards = (session.cards || []).filter((card) => card.turn === n);
  row.querySelector(".card-marker")?.remove();
  if (!cards.length) return;
  const marker = el("button", "card-marker", `📒+${cards.length}`);
  marker.type = "button";
  marker.setAttribute("aria-label", `查看第 ${n} 轮记下的 ${cards.length} 张卡片`);
  marker.addEventListener("click", () => {
    selectSide("side-tab-cards"); setSideOpen(true);
    const list = cards.map((card) => $("cards-board").querySelector(`[data-id="${card.id}"]`)).filter(Boolean);
    list[0]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    for (const item of list) item.classList.add("card-highlight");
    setTimeout(() => list.forEach((item) => item.classList.remove("card-highlight")), 2200);
  });
  row.append(marker);
}

function ownInterviewCards() {
  return (session.cards || []).filter((card) => {
    const turn = session.turns[card.turn - 1];
    return turn && !turn.fromOption && !turn.skipped && !turn.unclear &&
      (!showInterview2() || experienceText(turn.a, session.notes?.metaByTurn?.[card.turn]).includes(card.quote));
  });
}

// 顶栏标题下面那行：记者在听 · 第几问
function renderSub() {
  const sub = $("interview-sub");
  if (!sub || !session) return;
  const n = session.turns.filter((t) => !t.fromCheck).length;
  if (showInterview2()) {
    sub.textContent = session.stage === "invite" ? "记者 · 想听听你的版本" : session.wrapped ? "记者 · 可以成稿" : `记者在听 · 第 ${n + 1} 轮`;
    return;
  }
  const pts = session.outline?.points || [];
  const left = pts.filter((p) => !p.done).length;
  const tail = pts.length ? (left ? `提纲还有 ${left} 块没聊` : session.wrapped ? "提纲都聊到了，可以成稿" : "再补一两句细节就差不多了") : "一般聊 5 轮左右就够了";
  sub.textContent = session.stage === "invite" ? "记者 · 想听听你的版本" : `记者在听 · 第 ${n + 1} 问 · ${tail}`;
}

// 侧栏两个标签：素材板 / 别人的回答；手机上侧栏默认收起
function selectSide(which) {
  for (const [tab, pane] of [["side-tab-cards", "side-pane-cards"], ["side-tab-answer", "side-pane-answer"]]) {
    const on = tab === which;
    $(tab)?.classList.toggle("on", on);
    $(tab)?.setAttribute("aria-selected", String(on));
    if ($(pane)) $(pane).hidden = !on;
  }
}
function setSideOpen(open) {
  const panel = $("side-panel");
  if (!panel) return;
  panel.classList.toggle("open", open);
  const b = $("side-collapse");
  if (b) { b.textContent = open ? "收起" : "展开"; b.setAttribute("aria-expanded", String(open)); }
}

// 侧栏「别人的回答」最上面：用户点「我也是」的那段原文
function renderAngle() {
  const q = $("angle-quote");
  if (!q) return;
  q.textContent = "";
  q.hidden = !session.angle;
  if (!session.angle) return;
  // 12/4 试用：只有一段截断的文字，看不出是什么、也点不开 → 加一行说明和原文链接
  q.appendChild(el("span", "angle-label", "你点了「我也是」的这段"));
  q.appendChild(el("span", "angle-text", session.angle));
  const url = session.angleSnippet?.url;
  if (url) {
    const a = el("a", "zh-go angle-link", "去知乎看全文 ↗");
    a.href = url; a.target = "_blank"; a.rel = "noopener";
    q.appendChild(a);
  }
}

// opts.care：危机时的关心话（加 msg-care）；opts.options：用户答得太短时给的几个选项
// opts.lead：第一个问题前面那句「做过功课」的话
function reporterMsg(q, why, opts = {}) {
  const lead = opts.lead ? (/[。！？!?]$/.test(opts.lead) ? opts.lead : opts.lead + "。") : "";
  const m = el("div", "msg msg-reporter" + (opts.care ? " msg-care" : ""), lead + q);
  if (why) m.appendChild(el("span", "msg-why", "为什么问这个：" + why));
  if (opts.options?.length) {
    const box = el("div", "quick-replies");
    for (const o of opts.options) {
      const b = el("button", "quick-reply", o);
      b.type = "button";
      // 点选项只是帮用户开个头：填进输入框，用户可以接着改，再自己点发送
      b.addEventListener("click", () => {
        const input = $("answer-input");
        if (opts.v2 && (input.value === "" || input.value === pickedOption)) {
          input.value = o;
          pickedOption = o;
        } else {
          input.value = input.value ? `${input.value}${o}` : o;
          pickedOption = null;
        }
        input.focus();
      });
      box.appendChild(b);
    }
    m.appendChild(box);
  }
  // 提纲里这一块有「别人怎么说」的例句：默认收起，用户想看再点开（12/4）
  // 只在这一块的第一问显示；同一块的追问不再重复同一句（12/4 试用：第一问和第二问是同一段）
  const ex = opts.v2 ? opts.example : opts.point && !opts.care && opts.firstOfPoint !== false ? outlinePoint(opts.point)?.example : null;
  if (ex) m.appendChild(peerHint(ex));
  return m;
}

function recapCard(turn) {
  const card = el("section", "recap-card");
  const mine = session;
  card.append(el("h3", "recap-title", "📒 我记下的"));
  if (turn.recap.length) {
    const quotes = el("ul", "recap-quotes");
    for (const quote of turn.recap) quotes.append(el("li", "", quote));
    card.append(quotes);
  }
  const actions = el("div", "recap-actions");
  const primary = el("button", "", turn.wrapUp ? "够了，帮我成稿" : turn.recapConfirmed ? "✓ 已确认" : "对，就这些");
  primary.type = "button";
  primary.disabled = Boolean(turn.recapConfirmed && !turn.wrapUp);
  primary.addEventListener("click", () => {
    if (session !== mine || busy) return;
    if (turn.wrapUp) return makeDraft();
    turn.recapConfirmed = true;
    save();
    primary.disabled = true;
    primary.textContent = "✓ 已确认";
  });
  const edit = el("button", "secondary", turn.wrapUp ? "我再补充一点" : "我改一下");
  edit.type = "button";
  edit.addEventListener("click", () => {
    if (session !== mine || busy || session.crisis) return;
    const input = $("answer-input");
    if (!turn.wrapUp) {
      pickedOption = null;
      input.value = turn.recap.join("\n");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.focus();
  });
  actions.append(primary, edit);
  card.append(actions);
  const elements = [card];
  if (turn.wrapUp) elements.push(el("p", "recap-thanks", "谢谢你。"));
  return elements;
}

function interviewBubbles(turn, active) {
  const bubbles = [];
  if (turn.ack) {
    const ack = el("p", "reporter-ack");
    const mic = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    mic.setAttribute("viewBox", "0 0 24 24");
    mic.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(mic.namespaceURI, "path");
    path.setAttribute("d", "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V22h2v-3.07A7 7 0 0 0 19 12Z");
    mic.append(path);
    ack.append(mic, document.createTextNode(turn.ack));
    bubbles.push(ack);
  }
  if (Array.isArray(turn.recap)) bubbles.push(...recapCard(turn));
  if (turn.ask) bubbles.push(reporterMsg(turn.ask, "", {
    v2: true, options: active ? turn.options : [], example: active ? turn.example : null,
  }));
  return bubbles;
}

function reporterGroup(turn, active) {
  const group = el("div", "reporter-turn reporter-bubbles");
  group.append(...interviewBubbles(turn.v2 ? turn : { ...turn, ask: turn.q }, active));
  return group;
}

function chatScrollContainer() {
  return $("chat")?.closest(".chat-scroll, .scroll") || null;
}

function reviewingInterview() {
  if (!showInterview2()) return false;
  const scroll = chatScrollContainer();
  if (!scroll) return false;
  return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 120;
}

async function showInterviewTurn(turn, mine, { fromHistory } = {}) {
  const chat = $("chat");
  const bubbles = interviewBubbles(turn, true);
  if (!bubbles.length) return;
  const area = el("div", "reporter-turn reporter-bubbles");
  chat.append(area);
  if (!turn.ask || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    area.append(...bubbles);
    if (!fromHistory) scrollChat(true);
    return;
  }
  // 12/5：这轮没有接话也先显示正在输入，让首问和直接追问有相同的节奏。
  area.append(...bubbles.slice(0, -1));
  const typing = el("div", "msg msg-reporter msg-typing", "正在输入…");
  typing.setAttribute("role", "status");
  area.appendChild(typing);
  if (!fromHistory) scrollChat(true);
  await new Promise((resolve) => setTimeout(resolve, 600 + Math.floor(Math.random() * 301)));
  if (session === mine && typing.isConnected) {
    typing.replaceWith(bubbles.at(-1));
    if (!fromHistory) scrollChat(true);
  }
}

function peerHint(ex) {
  const d = el("details", "peer-hint");
  d.appendChild(el("summary", "", "看看别人怎么说"));
  appendPeerQuote(d, ex);
  d.appendChild(el("p", "peer-note", "这是别人的经历，只作参考，说你自己的就好。"));
  return d;
}

function appendPeerQuote(container, ex) {
  container.appendChild(el("p", "peer-quote", `「${ex.text || ex.quote}」`));
  const meta = el("p", "peer-meta");
  meta.append([ex.outcome, ex.author].filter(Boolean).join(" · ") || "知乎答主");
  if (ex.url) {
    const a = el("a", "", "看原文 ↗");
    a.href = ex.url; a.target = "_blank"; a.rel = "noopener";
    meta.append(" · ", a);
  }
  container.appendChild(meta);
}

// 侧栏「别人的回答」最上面：按提纲归类的「别人一般会讲这几块」（12/4：原来只是贴几篇帖子）
function renderPeers() {
  const panel = $("others-panel");
  if (!panel || !session) return;
  let box = $("outline-peers");
  if (!box) {
    box = el("div", "outline-peers");
    box.id = "outline-peers";
    panel.prepend(box);
  }
  box.textContent = "";
  if (showInterview2()) {
    const examples = session.profile?.examples || [];
    box.hidden = !examples.length;
    if (!examples.length) return;
    box.appendChild(el("h3", "section-title", "看看别人怎么说"));
    const list = el("ul", "peers-list");
    for (const example of examples) {
      const item = el("li", "peers-item");
      appendPeerQuote(item, example);
      list.appendChild(item);
    }
    box.appendChild(list);
    return;
  }
  // 只列有例句的块（12/4 试用：有的有原文、有的没有，看着像没做完）
  const pts = (session.outline?.points || []).filter((p) => p.example);
  box.hidden = !pts.length;
  if (!pts.length) return;
  box.appendChild(el("h3", "section-title", "别人一般会讲这几块"));
  const ul = el("ul", "peers-list");
  for (const p of pts) {
    const li = el("li", "peers-item");
    li.appendChild(el("p", "peers-name", p.name));
    if (p.example) {
      li.appendChild(el("p", "peer-quote", `「${p.example.text}」`));
      const meta = el("p", "peer-meta", [p.example.outcome, p.example.author].filter(Boolean).join(" · ") || "知乎答主");
      if (p.example.url) {
        const a = el("a", "", "看原文 ↗");
        a.href = p.example.url; a.target = "_blank"; a.rel = "noopener";
        meta.append(" · ", a);
      }
      li.appendChild(meta);
    }
    ul.appendChild(li);
  }
  box.appendChild(ul);
  box.appendChild(el("h3", "section-title peers-more", "相关的回答"));
}

// 素材板：采访进度 + 已记下的素材卡（第二版）。页面里还没有这些元素时（界面同学还没加）就跳过
function renderBoard(newIds = []) {
  const v2 = showInterview2();
  const cards = session.cards || [];
  const tab = $("side-tab-cards");
  if (tab) tab.textContent = cards.length ? `素材板 · ${cards.length} 张` : "素材板";
  $("cards-title").textContent = v2 && cards.length ? `已记下的素材 · ${cards.length} 张` : "已记下的素材";
  const slotsBox = $("slots");
  if (slotsBox) {
    slotsBox.textContent = "";
    slotsBox.classList.toggle("interview-steps", v2);
    const hasScene = v2 && cards.some((card) => card.type === "场景");
    const { labels: stepLabels, hints: stepHints } = v2 ? interviewStepMeta() : { labels: {}, hints: {} };
    if (v2) for (const [key, name] of Object.entries(stepLabels)) {
      const done = session.skeleton?.[key] || (key === "moment" && hasScene);
      const state = done ? "done" : session.target === key ? "asking" : "todo";
      const label = state === "todo" && (session.wrapped || session.suggestDraft) ? "可补充" : SLOT_STATE[state];
      const li = el("li", `slot ${state}`);
      li.append(el("span", "slot-name", name), el("span", "slot-state", label));
      if (state === "todo") {
        li.style.cursor = "pointer";
        li.title = `点一下直接补充「${name}」`;
        li.addEventListener("click", () => {
          const input = $("answer-input");
          if (!input || session?.crisis) return;
          input.placeholder = stepHints[key] || input.placeholder;
          input.focus();
          toast(`可以直接说说「${name}」这部分`);
        });
      }
      slotsBox.appendChild(li);
    }
    // 还没聊的时候也把 6 项列出来（都是「还没聊」），让用户知道大概会聊哪些
    const pts = v2 ? null : session.outline?.points;
    if (pts?.length) {
      // 有采访提纲（12/4）：进度显示提纲的几块——已聊到 / 正在聊 / 还没聊
      for (const p of pts) {
        const state = p.done ? "done" : session.pending?.point === p.id ? "asking" : "todo";
        const li = el("li", `slot ${state}`);
        li.appendChild(el("span", "slot-name", p.name));
        li.appendChild(el("span", "slot-state", state === "asking" ? "正在聊" : SLOT_STATE[state]));
        slotsBox.appendChild(li);
      }
    }
    const slots = v2 || pts?.length ? {} : session.slots || Object.fromEntries(["scene", "turn", "detail", "change", "angle", "advice"].map((k) => [k, "todo"]));
    for (const [k, state] of Object.entries(slots)) {
      const li = el("li", `slot ${state}`);
      li.appendChild(el("span", "slot-name", SLOT_NAMES[k] || k));
      li.appendChild(el("span", "slot-state", SLOT_STATE[state] || ""));
      slotsBox.appendChild(li);
    }
  }
  const board = $("cards-board");
  if (board) {
    board.textContent = "";
    for (const c of cards) {
      const card = el("div", `card ${CARD_CLASS[c.type] || ""}${newIds.includes(c.id) ? " new" : ""}`);
      card.dataset.id = c.id;
      card.appendChild(el("span", "card-type", c.type));
      card.appendChild(el("p", "card-text", c.text));
      card.appendChild(el("p", "card-quote", `「${c.quote}」`));
      card.appendChild(el("span", "card-turn", `第 ${c.turn} 轮`));
      board.appendChild(card);
    }
    if (newIds.length) setTimeout(() => board.querySelectorAll(".card.new").forEach((x) => x.classList.remove("new")), 4000);
  }
  const tip = $("cards-new");
  if (v2) tip.hidden = true;
  else if (newIds.length) {
    tip.textContent = `新记下 ${newIds.length} 张`;
    tip.hidden = false;
    clearTimeout(renderBoard.timer);
    renderBoard.timer = setTimeout(() => { tip.hidden = true; }, 3000);
  }
}

function renderAspects() {
  const box = $("aspects");
  box.hidden = showInterview2();
  box.textContent = "";
  for (const a of ASPECTS) box.appendChild(el("span", "aspect" + (session.aspects?.[a] ? " done" : ""), a));
}

let busy = false;
let pickedOption = null;
let interviewRequest = 0;
function setBusy(b) {
  busy = b;
  for (const id of ["answer-send", "btn-skip", "btn-draft"]) $(id).disabled = b;
  if (showInterview2() && session?.pending?.v2 && !session.pending.ask) $("btn-skip").disabled = true;
  if (showInterview2() && session?.crisis) $("answer-send").disabled = true;
}

// 12/5：成稿提示和聊天一起恢复，刷新或继续旧采访时读取当前会话的状态。
function renderInterview2Notice() {
  let message = "";
  if (!session.crisis) {
    if (session.wrapped) {
      if (!session.pending?.wrapUp) message = "可以点「够了，帮我成稿」；想补充也可以继续回答。";
    }
    else if (session.suggestDraft) message = "聊得已经挺丰富了，随时可以点「够了，帮我成稿」，也可以继续把问题聊完。";
  }
  notice("interview-notice", message);
}

async function acceptInterview2(r, mine) {
  const wasV2 = showInterview2();
  const fromHistory = reviewingInterview();
  mine.interviewVersion = 2;
  mine.notes = r.notes;
  if (r.material) mine.material = r.material;
  mine.skeleton = r.skeleton || {};
  mine.target = r.target;
  const fresh = (r.cards || []).filter((card) => !mine.cards.some((existing) => existing.id === card.id));
  mine.cards.push(...fresh);
  const lastTurn = mine.turns.at(-1);
  if (r.unclear && lastTurn && !lastTurn.skipped) lastTurn.unclear = true;
  for (const card of fresh) {
    const turn = mine.turns[card.turn - 1];
    if (turn) (turn.newCards ||= []).push(card.type);
  }

  const example = r.ask && !r.wrapUp && r.notes?.shortStreak >= 2 && Number.isInteger(r.reference) ? mine.profile?.examples?.[r.reference - 1] : null;
  const pending = { q: r.question, ack: r.ack, ask: r.ask, why: r.why, options: r.options || [], example, care: r.crisis, v2: true,
    ...(Array.isArray(r.recap) ? { recap: r.recap, wrapUp: r.wrapUp } : {}),
  };
  // 漏记补录可能把卡补到前一轮，重画历史以保持卡和原来的回答对得上。
  if (!wasV2) renderInterview();
  for (const n of new Set(fresh.map((card) => card.turn))) {
    const row = $("chat").querySelector(`[data-answer-turn="${n}"]`);
    if (row) addCardMarker(row, n);
  }
  mine.pending = pending;
  mine.crisis = Boolean(r.crisis);
  mine.wrapped = Boolean(r.wrapUp);
  mine.suggestDraft = Boolean(r.suggestDraft);
  save();
  await showInterviewTurn(pending, mine, { fromHistory });
  if (session !== mine) return;
  if (r.crisis) $("chat").appendChild(hotlineEl());
  renderInterview2Notice();
  renderSub();
  renderBoard(fresh.map((card) => card.id));
  if (!fromHistory) scrollChat(true);
  avatar.setState("asking");
  if (!r.crisis && !fromHistory) $("answer-input").focus({ preventScroll: true });
}

async function askNext() {
  const mine = session;
  const ticket = ++interviewRequest;
  setBusy(true);
  avatar.setState("thinking");
  notice("interview-notice", "");
  try {
    session.cards = ownInterviewCards();
    // 第一问：有采访提纲就直接问提纲第一块（具体好答的时刻），不用再调一次模型；提纲还没好最多等 8 秒
    let hw = "";
    if ((!session.turns.length && !session.outline) || (showInterview2() && !session.profile)) {
      await Promise.race([outlineReady, new Promise((ok) => setTimeout(ok, 8000))]);
      if (session !== mine || ticket !== interviewRequest) return;
    }
    if (!session.turns.length) {
      const p1 = session.outline?.points?.[0];
      if (!showInterview2() && p1) {
        session.pending = { q: p1.ask, why: `先从「${p1.name}」聊起，这个最好回忆。`, care: false, options: p1.options || [], lead: session.outline.lead || "", point: p1.id };
        save();
        $("chat").appendChild(reporterMsg(session.pending.q, session.pending.why, session.pending));
        renderSub();
        renderBoard();
        avatar.setState("asking");
        $("answer-input").focus();
        return;
      }
      // 没有提纲：照旧带上「做的功课」，别人的回答还在加载的话最多等 5 秒
      if (!showInterview2()) {
        await Promise.race([othersReady, new Promise((ok) => setTimeout(ok, 5000))]);
        if (session !== mine || ticket !== interviewRequest) return;
        hw = homework();
      }
    }
    const turns = session.turns.map(({ q, a, skipped, point, fromOption, unclear }) => ({ q, a, skipped,
      ...(point ? { point } : {}), ...(REQUEST_INTERVIEW2 && fromOption ? { fromOption } : {}), ...(REQUEST_INTERVIEW2 && unclear ? { unclear } : {}),
    }));
    const r = await api.next(session.question.title, turns, session.cards, session.angle || "", hw, outlineStatus(), { notes: session.notes, profile: session.profile });
    if (session !== mine || ticket !== interviewRequest) return;
    if (r.version === 2) {
      await acceptInterview2(r, mine);
      return;
    }
    if (showInterview2()) {
      session.interviewVersion = 1;
      renderInterview();
    }
    // 第二版：这一轮新记下的素材卡（原话已由后端检查过）、采访进度
    const fresh = (r.cards || []).filter((c) => !session.cards.some((x) => x.id === c.id));
    session.cards = [...session.cards, ...fresh];
    // 聊天里提示「新记下 2 张：场景 · 细节」（记在这一轮上，刷新后也还在）
    const lastTurn = session.turns.at(-1);
    // 模型说这一轮看不懂（「jj」这种）：标上，之后抽卡、成稿、核查都当成跳过
    if (r.unclear && lastTurn && !lastTurn.skipped) lastTurn.unclear = true;
    if (fresh.length && lastTurn) {
      lastTurn.newCards = fresh.map((c) => c.type);
      $("chat").appendChild(cardsPill(lastTurn.newCards));
    }
    if (r.slots) session.slots = r.slots;
    // 他说了自己的情况后，后端按他的情况重列了后面几块（12/4）
    if (session.outline && Array.isArray(r.replan) && r.replan.length) {
      session.outline.points = [{ ...session.outline.points[0], done: true }, ...r.replan.map((p) => ({ ...p, done: false }))];
      renderPeers();
    }
    // 提纲：记下哪些块聊完了（只增不减）
    if (session.outline && Array.isArray(r.outlineDone)) for (const p of session.outline.points) if (r.outlineDone.includes(p.id)) p.done = true;
    const care = r.risk === "crisis";
    session.pending = { q: r.question, why: r.why, care, options: r.options || [], lead: r.lead || "", ...(r.point ? { point: r.point } : {}) };
    // 已聊到的方面只增不减（模型偶尔会把前面聊过的又判成没聊到）
    session.aspects = { ...(session.aspects || {}) };
    for (const [k, v] of Object.entries(r.aspects || {})) if (v === true) session.aspects[k] = true;
    save();
    $("chat").appendChild(reporterMsg(r.question, r.why, { ...session.pending, firstOfPoint: !session.turns.some((t) => t.point && t.point === r.point) }));
    renderAspects();
    renderSub();
    renderBoard(fresh.map((c) => c.id));
    flyCards(fresh);
    if (r.crisis) { session.crisis = true; save(); $("chat").appendChild(hotlineEl()); }
    else if (r.wrapUp) { session.wrapped = true; save(); renderSub(); notice("interview-notice", "提纲上的几块都聊到了，可以点「够了，帮我成稿」；想补充也可以继续回答。"); }
    else if (r.suggestDraft) notice("interview-notice", "内容差不多够了，可以点「够了，帮我成稿」；想多聊也可以继续回答。");
    avatar.setState("asking");
    // 记者头像旁的小气泡：听完这一轮的一句短反应（问题本身照旧出现在聊天里）
    if (r.react && !r.crisis) avatar.say?.(r.react);
    $("answer-input").focus();
  } catch (e) {
    if (session === mine && ticket === interviewRequest) fail(e, "interview-notice", askNext);
  } finally {
    if (ticket === interviewRequest) {
      setBusy(false);
      if (session === mine) scrollChat();
    }
  }
}

// 新记下的素材卡从聊天里「飞」到右边的素材板（素材板没显示时，比如手机上收起了，就不飞）
function flyCards(fresh) {
  if (!fresh?.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const pill = [...document.querySelectorAll("#chat .msg-cards-new")].at(-1);
  const board = $("cards-board");
  if (!pill || !board || !board.getClientRects().length) return;
  const from = pill.getBoundingClientRect();
  // 新卡在素材板最下面：滚到底，显示最新的几张（采访进度固定在上面，不会被盖住）
  const sc = board.closest(".scroll");
  if (sc) sc.scrollTop = sc.scrollHeight;
  fresh.slice(0, 3).forEach((c, i) => {
    const target = board.querySelector(`[data-id="${c.id}"]`) || board;
    const to = target.getBoundingClientRect();
    if (!to.width) return;
    const ghost = el("div", "card-ghost", `${c.type} · ${c.text}`);
    ghost.style.left = `${from.left}px`;
    ghost.style.top = `${from.top}px`;
    document.body.appendChild(ghost);
    const dx = to.left + 8 - from.left, dy = to.top + 8 - from.top;
    const anim = ghost.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 0.95 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(1.04)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(.7)`, opacity: 0 },
      ],
      { duration: 750, delay: i * 140, easing: "cubic-bezier(.3,.7,.3,1)", fill: "both" },
    );
    anim.onfinish = () => ghost.remove();
  });
}

function scrollChat(force = false) {
  if (!force && reviewingInterview()) return;
  const scroll = chatScrollContainer();
  requestAnimationFrame(() => {
    if (scroll) scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
    else $("chat")?.lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" });
  });
}

function sendAnswer() {
  if (busy || (showInterview2() && session?.crisis)) return;
  const input = $("answer-input");
  const a = input.value.trim();
  if (!a) return toast("先写点什么，或者点「跳过」");
  if (!session.pending) return askNext();
  const fromOption = showInterview2() && session.pending.v2 && pickedOption === input.value;
  if (session.pending.v2) clearV2Options();
  session.turns.push({ ...session.pending, a, skipped: false, ...(fromOption ? { fromOption: true } : {}) });
  session.pending = null;
  save();
  $("chat").appendChild(answerMessage(session.turns.at(-1), session.turns.length));
  scrollChat(true);
  input.value = "";
  askNext();
}

function skip() {
  if (busy || !session.pending) return;
  if (showInterview2() && session.pending.v2 && !session.pending.ask) return;
  if (session.pending.v2) clearV2Options();
  session.turns.push({ ...session.pending, a: "", skipped: true });
  session.pending = null;
  save();
  $("chat").appendChild(answerMessage(session.turns.at(-1), session.turns.length));
  scrollChat(true);
  askNext();
}

function clearV2Options() {
  pickedOption = null;
  $("chat").lastElementChild?.querySelectorAll(".quick-replies, .peer-hint").forEach((element) => element.remove());
}

// ---------- 看看别人答了什么 / 做功课 ----------
// 有准备好的片段（预设问题、搜索带回的片段够两段）就直接用片段，不再搜；否则走 /api/others（搜索 + 总结）
let othersReady = Promise.resolve();
function prepareOthers() {
  // AI 生成的问题知乎上不存在，按标题搜到的多半不相关，不查（12/5 乙的建议）
  if (session.question.ai && !(session.snippets || []).length) {
    session.others = { answers: [], summary: "这个问题是 AI 帮你想的，知乎上还没有别人的回答。" };
    othersReady = Promise.resolve();
  } else if (session.noOthers) {
    session.others = { answers: [], summary: "这次是讲自己的经历，不看别人的回答。" };
    othersReady = Promise.resolve();
  } else if ((session.snippets || []).length >= 2) {
    session.others = othersFromSnippets();
    othersReady = Promise.resolve();
    // 有问题链接：再取这个问题下的其他回答，接在片段后面（12/4 试用：「相关的回答」只有那两三段，翻来覆去）
    if (session.question.url) othersReady = loadOthers(true);
  } else {
    othersReady = loadOthers();
    return;
  }
  renderOthers(session.others, $("others-list"), $("others-summary"));
}

function othersFromSnippets() {
  // 先按片段自带的结局粗分一下，同一结局只留 1 条（后端分好类别后会整表换掉）
  const seen = {};
  const answers = session.snippets
    .filter((x) => x.text !== session.angle)
    .filter((x) => { const k = x.outcome || "不明"; seen[k] = (seen[k] || 0) + 1; return seen[k] <= (k === "不明" ? 2 : 1); })
    .map((x) => ({ title: x.outcome ? `结局：${x.outcome}` : "另一段经历", outcome: x.outcome || "", author: x.author || "", key: x.key || "", excerpt: x.text, url: x.url || "" }));
  return { answers, summary: answers.length ? "" : "这个问题下暂时只有你点的这一段。" };
}

// 给第一个问题用的功课：这个问题下已有回答的样子。只用拿到手的材料，拿不到就是空字符串（记者就不说那句）
function homework() {
  const lines = [];
  const sn = session.snippets || [];
  if (sn.length) {
    lines.push("这个问题下几段回答的摘要：");
    sn.forEach((x, i) => lines.push(`${i + 1}. ${x.outcome ? `（结局：${x.outcome}）` : ""}${String(x.text).slice(0, 150)}`));
  }
  const o = session.others;
  if (o && !o.failed && o.summary && !session.noOthers) lines.push(`已有回答的总结：${o.summary}`);
  else if (!sn.length && o?.answers?.length) {
    lines.push("这个问题下几条回答的开头：");
    o.answers.slice(0, 4).forEach((a, i) => lines.push(`${i + 1}. ${String(a.excerpt || "").slice(0, 120)}`));
  }
  return lines.join("\n");
}

// append：已经有题库片段时，把取到的回答接在片段后面（同一条回答不重复）；取不到就只留片段
async function loadOthers(append = false) {
  const mine = session;
  if (!append) {
    $("others-summary").textContent = "正在看看别人怎么答…";
    $("others-list").textContent = "";
  }
  // 12/4 主力改：题库片段和问题下的回答由后端一起分类别，同一类人/同一种经历只给 1 条，这里直接整表替换
  const snippets = (mine.snippets || []).map(({ text, author, outcome, url, key }) => ({ text, author, outcome, url, key }));
  let data;
  try { data = await api.others(mine.question.title, mine.question.url, snippets, mine.angle || ""); } catch { data = { answers: [], summary: "", failed: true }; }
  if (append && (data.failed || !data.answers?.length)) return; // 没取到：留着题库片段
  if (append) data = { answers: data.answers, summary: mine.others?.summary || data.summary || "" };
  mine.others = data;
  if (session !== mine) return; // 等的时候用户已经换了别的问题
  save();
  renderOthers(session.others, $("others-list"), $("others-summary"));
}

function renderOthers(data, list, summary) {
  list.textContent = "";
  if (!data) return;
  if (data.failed) { summary.textContent = "暂时取不到别人的回答，不影响采访和成稿。"; return; }
  summary.textContent = data.summary || (data.answers?.length ? "" : "这个问题下暂时没找到已有回答。");
  // 12/3 晚：原来是「下划线标题 + 一大段灰字」，读着累 → 每条一张小卡：结局标签、答主、戳人的那句加粗、摘要最多 5 行、「去知乎看全文」按钮
  for (const a of data.answers || []) {
    const li = el("li", "other-item");
    const head = el("div", "other-head");
    if (a.outcome) head.appendChild(el("span", "other-tag", a.outcome));
    else if (a.title) head.appendChild(el("span", "other-title", a.title));
    const who = [a.author ? `${a.author}` : "", a.voteup ? `${a.voteup} 赞同` : ""].filter(Boolean).join(" · ");
    if (who) head.appendChild(el("span", "other-who", who));
    li.appendChild(head);
    if (a.key) li.appendChild(el("p", "other-key", `「${a.key}」`));
    if (a.excerpt) li.appendChild(el("p", "other-text", a.excerpt));
    if (a.url) {
      const go = el("a", "zh-go other-link", "去知乎看全文 ↗");
      go.href = a.url; go.target = "_blank"; go.rel = "noopener";
      li.appendChild(go);
    }
    list.appendChild(li);
  }
}

// ---------- 成稿与原话核查 ----------
// 第二版成稿页：左边「逐段核对」（每段的来源、灰色过渡、黄底待确认、补问卡片、点一段改一段），
// 右边「发布预览」（干净的全文，复制的就是它；黄底还没确认的句子不出现在这里）。
// opts.keepOthers：切换格式 / 风格时为 true，别的格式已经写好的稿子留着（切回去不用重写）；
// 从采访页点「成稿」时为 false：采访内容可能变了，旧的几版稿子都作废
let drafting = false;
async function makeDraft(opts = {}) {
  if (busy || drafting) return;
  session.style = "plain"; // 风格先只用原汁原味
  const turns = plainTurns();
  const answered = turns.filter((t) => !t.skipped && !t.fromOption);
  if (!answered.length) return toast("先用自己的话聊一两句，再成稿吧");
  if (!opts.keepOthers) session.drafts = {};
  drafting = true;
  show("screen-draft");
  $("draft-title").textContent = session.question.title;
  renderOthers(session.others, ensureSideList(), ensureSideSummary());
  $("draft-missing").textContent = "";
  renderDraftOptions();
  draftNotice(answered.length);
  const box = $("draft");
  box.textContent = "";
  box.contentEditable = "false";
  renderPreview(true);
  avatar.setState("thinking");
  // 成稿前先从采访记录抽素材卡（已经有卡的轮次不重抽），再按卡片写稿；抽卡失败就照旧从问答整理，不挡主线
  session.cards = ownInterviewCards();
  $("draft-status").textContent = "正在整理素材卡…";
  let cardsOk = false;
  try {
    const r = await api.cards(session.question.title, turns, session.cards);
    session.cards = [...session.cards, ...(r.cards || [])];
    cardsOk = true;
    save();
  } catch (e) {
    console.warn("[成稿] 抽素材卡失败，改用旧方式成稿：", e.message);
  }
  // 12/3 晚：只回了「jj」这种话也能成稿，模型照着记者的问题编出「我很高兴」→ 一张素材卡都没有就不写，回去接着聊
  if (cardsOk && !session.cards.length) {
    drafting = false;
    $("draft-status").textContent = "";
    renderInterview();
    show("screen-interview");
    avatar.setState("idle");
    toast("你讲的还太少，我写不出稿子：再多讲一两句具体发生了什么吧");
    return;
  }
  $("draft-status").textContent = session.cards.length ? `从 ${session.cards.length} 张素材卡整理成稿…` : "正在整理成稿…";
  let raw = "";
  try {
    const extra = session.cards.length ? { cards: session.cards, style: session.style || "plain" } : {};
    const result = await api.draft(session.question.title, turns, session.format || "answer", (t) => {
      raw += t;
      box.textContent = raw.replace(/【[^】]*】?/g, "").replace(/(?:还缺什么|补上会更好)[:：][\s\S]*$/, "");
    }, extra);
    session.draft = { ...result, issues: [], issueSeq: 0 };
    save();
    drafting = false;
    renderDraft();
    renderMissing();
    await verifyParas();
  } catch (e) {
    $("draft-status").textContent = "";
    fail(e, "draft-notice", () => makeDraft(opts));
  } finally {
    drafting = false;
  }
}

// ---------- 成稿格式（回答 / 文章 / 想法）和风格（原汁原味 / 克制叙事）切换 ----------
// F8：同一段采访可以整理成三种格式；风格先只有两种。用的是同一批素材卡，只重写稿子。
// 每种组合写好的稿子（连同用户改过的段落、处理过的补问）都留着，切回去不用重写
const STYLES = { plain: "原汁原味", restrained: "克制叙事" };
const draftKey = () => `${session.format || "answer"}|${session.style || "plain"}`;

function renderDraftOptions() {
  const box = $("draft-options");
  if (!box) return;
  box.textContent = "";
  box.hidden = false;
  const group = (items, current, onPick, label) => {
    const g = el("div", "seg");
    g.setAttribute("role", "group");
    g.setAttribute("aria-label", label);
    for (const [k, name] of Object.entries(items)) {
      const b = el("button", "seg-btn" + (k === current ? " on" : ""), name);
      b.type = "button";
      b.setAttribute("aria-pressed", String(k === current));
      b.addEventListener("click", () => onPick(k));
      g.appendChild(b);
    }
    return g;
  };
  // 12/4 定：不再「回答 / 文章 / 想法」三个并排——文章和回答只差一个标题，评委切过去看不出区别。
  // 改成按入口定「完整版」：从问题进来是回答，从「没有具体问题？」进来是文章；另一个永远是「短版 · 想法」
  const full = fullFormat();
  const items = { [full]: FORMAT_NAME[full], idea: "短版 · 想法" };
  box.appendChild(group(items, session.format || full, (f) => switchDraft(f, session.style || "plain"), "格式"));
  // 风格切换（原汁原味 / 克制叙事）12/3 晚定：先不做，只用原汁原味。后端和 switchDraft 都支持，要加回来把下面这行放开
  // if ((session.cards || []).length) box.appendChild(group(STYLES, session.style || "plain", (st) => switchDraft(session.format || "answer", st), "风格"));
}

async function switchDraft(format, style) {
  if (drafting || draftBusy) return toast("稍等，正在整理稿子");
  if (`${format}|${style}` === draftKey()) return;
  if (editing >= 0) finishEdit(true);
  if (previewEditing >= 0) finishPreviewEdit(true);
  session.drafts = session.drafts || {};
  if (session.draft) session.drafts[draftKey()] = session.draft;
  session.format = format;
  session.style = style;
  const cached = session.drafts[`${format}|${style}`];
  if (cached) {
    session.draft = cached;
    save();
    renderDraftOptions();
    draftNotice(session.turns.filter((t) => !t.skipped).length);
    renderDraft();
    renderMissing();
    updateVerifyStatus();
    return;
  }
  save();
  await makeDraft({ keepOthers: true });
}

// 内容少时的提示：素材不够写一篇回答，可以先发一条想法（每一级台阶都有收获）
function draftNotice(answered) {
  if (showInterview2()) {
    const status = session.material || materialStatus(plainTurns(), ownInterviewCards());
    notice("draft-notice", "");
    if (!status.enough) {
      const shortText = status.charCount < 120;
      const tip = !status.hasConcreteCard && shortText
        ? `素材偏少：目前内容还比较短（约 ${status.charCount} 字），也还缺一件具体发生的事，回去多聊两句会更完整`
        : !status.hasConcreteCard
          ? "素材偏少：你聊了不少想法，但还缺一件具体发生的事，回去补讲一个场景会更有画面感"
          : `素材偏少：目前聊得比较简短（约 ${status.charCount} 字），回去再展开一两句细节，稿子会更丰满`;
      const b = el("button", "link draft-more-material", tip);
      b.type = "button";
      b.addEventListener("click", () => $("btn-back-interview").click());
      $("draft-notice").append(b);
      $("draft-notice").hidden = false;
    }
    return;
  }
  const few = answered < 3 || (session.cards || []).length < 4;
  const fmt = session.format || "answer";
  if (!few || fmt === "idea") return notice("draft-notice", "");
  notice("draft-notice", `素材还不太够写一篇完整的${FORMAT_NAME[fmt]}，可以回去多聊几句，或者先要一个短版，发成「想法」。`);
  const b = el("button", "link", "改成短版");
  b.type = "button";
  b.addEventListener("click", () => switchDraft("idea", session.style || "plain"));
  $("draft-notice").append(" ", b);
}

// 看不懂的回答（「jj」这种）：采访时由模型判断（返回 unclear），这一轮标上 unclear。
// 送去抽卡、成稿、核查时当成跳过，模型就没机会照着记者的问题把它「翻译」成「我很高兴」
function plainTurns() {
  const v2 = showInterview2();
  const { metaByTurn, missedTurns } = session.notes || {};
  return session.turns.map(({ q, a, skipped, unclear, fromOption }, i) => {
    const unreviewed = v2 && missedTurns?.includes(i + 1);
    const text = unclear || unreviewed ? "" : v2 ? experienceText(a, metaByTurn?.[i + 1]) : a;
    const empty = v2 && !/[\p{L}\p{N}\p{S}]/u.test(text);
    return { q, a: empty ? "" : text, skipped: Boolean(skipped || unclear || unreviewed || empty), ...(fromOption ? { fromOption: true } : {}) };
  });
}
const openIssues = (i) => (session.draft.issues || []).filter((x) => x.p === i && (x.state || "open") === "open");
// 黄底：没有自动改写、等用户确认的句子（自动改写过的那些已经不在稿子里了，只留补问卡片）
const flagsOf = (i) => openIssues(i).filter((x) => !x.applied);

function ensureSideSummary() {
  let s = $("others-side").querySelector(".side-summary");
  if (!s) { $("others-side").appendChild(el("h3", "section-title", "别人答了什么")); s = el("p", "side-summary"); $("others-side").appendChild(s); }
  return s;
}
function ensureSideList() {
  ensureSideSummary();
  let l = $("others-side").querySelector("ul");
  if (!l) { l = el("ul"); $("others-side").appendChild(l); }
  return l;
}

function renderDraft() {
  const box = $("draft");
  box.textContent = "";
  box.contentEditable = "false";
  const d = session.draft;
  const said = session.turns.filter((t) => !t.skipped);
  const byId = new Map((session.cards || []).map((c) => [c.id, c]));
  d.paragraphs.forEach((p, i) => {
    const para = el("p", "para" + (p.edited ? " edited" : ""));
    para.dataset.index = String(i);
    const textSpan = el("span", "para-text");
    if (p.text) appendWithFlags(textSpan, p.text, flagsOf(i), p.edited ? [] : p.transitions || []);
    else textSpan.appendChild(el("span", "note", "（这一段删掉了。点这里可以重新写）"));
    textSpan.title = "点一下就能改这一段，点别处保存";
    textSpan.addEventListener("click", () => startEdit(i));
    para.appendChild(textSpan);
    if (p.edited) {
      // 用户自己改过的段落：算他自己的话，不再核查，之后补问重写也不动它
      para.appendChild(el("span", "para-tag", "你改写的"));
    } else if (p.cards?.length) {
      const btn = el("span", "para-src-btn", `原话 · ${p.cards.length} 张卡 ▾`);
      const src = el("span", "para-source");
      src.hidden = true;
      src.textContent = p.cards.map((id) => byId.get(id)).filter(Boolean).map((c) => `第${c.turn}轮：「${c.quote}」`).join("\n");
      btn.addEventListener("click", () => { src.hidden = !src.hidden; btn.textContent = `原话 · ${p.cards.length} 张卡 ${src.hidden ? "▾" : "▴"}`; });
      para.append(btn, src);
    } else if (p.sources?.length) {
      const btn = el("span", "para-src-btn", "原话 ▾");
      const src = el("span", "para-source");
      src.hidden = true;
      src.textContent = p.sources.map((n) => `第${n}轮：${said[n - 1]?.a ?? "（找不到）"}`).join("\n");
      btn.addEventListener("click", () => { src.hidden = !src.hidden; btn.textContent = src.hidden ? "原话 ▾" : "原话 ▴"; });
      para.append(btn, src);
    }
    box.appendChild(para);
    // 补问卡片紧跟在有问题的那一段下面；自动改回原话的只留一行小字
    for (const is of openIssues(i)) box.appendChild(askCard(is));
    for (const is of (session.draft.issues || []).filter((x) => x.p === i && x.state === "fixed")) box.appendChild(fixedNote(is));
  });
  renderPreview();
}

// 标黄（核查查出、等用户确认）和灰色（AI 补的过渡）；同一句两样都有时以标黄为准
function appendWithFlags(target, text, issues, transitions = []) {
  const marks = [];
  const taken = (s, e) => marks.some((m) => s < m.e && e > m.s);
  for (const is of issues) {
    const s = text.indexOf(is.sentence);
    if (s >= 0 && !taken(s, s + is.sentence.length)) marks.push({ s, e: s + is.sentence.length, kind: "flag", is });
  }
  for (const t of transitions) {
    const s = text.indexOf(t);
    if (s >= 0 && !taken(s, s + t.length)) marks.push({ s, e: s + t.length, kind: "transition" });
  }
  marks.sort((a, b) => a.s - b.s);
  let pos = 0;
  for (const m of marks) {
    target.appendChild(document.createTextNode(text.slice(pos, m.s)));
    if (m.kind === "flag") {
      const mark = el("mark", "flag", text.slice(m.s, m.e));
      mark.title = `这句你没说过，请确认或删掉：${m.is.reason}`;
      target.appendChild(mark);
    } else {
      const span = el("span", "transition", text.slice(m.s, m.e));
      span.title = "这句是 AI 补的过渡，不是你的原话";
      target.appendChild(span);
    }
    pos = m.e;
  }
  target.appendChild(document.createTextNode(text.slice(pos)));
}

// ---------- 左侧改稿：点一段改一段 ----------
let editing = -1;
function startEdit(i) {
  if (editing === i) return;
  if (draftBusy) return toast("正在按你的回答改稿，稍等一下再改");
  if (previewEditing >= 0) finishPreviewEdit(true);
  if (editing >= 0) finishEdit(true);
  const para = $("draft").querySelector(`.para[data-index="${i}"]`);
  const span = para?.querySelector(".para-text");
  if (!span) return;
  editing = i;
  para.classList.add("editing");
  span.textContent = session.draft.paragraphs[i].text;
  try { span.contentEditable = "plaintext-only"; } catch { span.contentEditable = "true"; }
  if (span.contentEditable !== "plaintext-only") span.contentEditable = "true";
  span.focus();
  const range = document.createRange();
  range.selectNodeContents(span);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  span.addEventListener("blur", onEditBlur, { once: true });
  span.addEventListener("keydown", onEditKey);
  avatar.setState("listening");
}
function onEditBlur() { finishEdit(true); }
function onEditKey(e) {
  if (e.key === "Escape") { e.preventDefault(); finishEdit(false); }
  // 回车保存（Shift + 回车照常换行）
  else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.blur(); }
}
function finishEdit(keep) {
  if (editing < 0) return;
  const i = editing;
  editing = -1;
  const para = $("draft").querySelector(`.para[data-index="${i}"]`);
  const span = para?.querySelector(".para-text");
  const p = session.draft.paragraphs[i];
  if (keep && span) {
    const text = span.innerText.replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (text !== p.text) {
      // 用户自己打的字算他自己的话：这一段改成「你改写的」，不再核查；改的时候留下的黄底句子算他确认了
      p.text = text;
      p.edited = true;
      p.transitions = [];
      for (const is of openIssues(i)) is.state = "done";
      save();
      emit("air:draft-changed");
    }
  }
  renderDraft();
  avatar.setState("idle");
}

// ---------- 核查补问 ----------
// 核查发现没依据的地方，不只是改写或标黄，而是在那一段下面问用户一句。
// - 黄底（没自动改写）：是，展开说说 / 不是，删掉 / 改成别的
// - 已经自动改成有依据说法的：有，展开说说 / 没有，就这样
// 用户「展开说说」的回答当成一轮采访：抽新素材卡，只重写那一段，再核对一次那一段
// 自动改回原话的那句：一行小字，可以补充，也可以点「知道了」收起（12/4）
function fixedNote(is) {
  const box = el("div", "ask-fixed");
  box.dataset.issue = is.id;
  box.appendChild(el("span", "", `✓ 有一句你没说过的话，已改回你的原话（去掉了「${is.sentence.slice(0, 24)}${is.sentence.length > 24 ? "…" : ""}」）`));
  // 12/4 试用：去掉的那句其实写得对，只想用回去、不想再写一遍 → 加「这句是对的，用回去」
  const back = el("button", "link", "这句是对的，用回去");
  const add = el("button", "link", "补充一句");
  const ok = el("button", "link", "知道了");
  for (const b of [back, add, ok]) { b.type = "button"; box.append(" ", b); }
  ok.addEventListener("click", () => { is.state = "done"; save(); renderDraft(); updateVerifyStatus(); });
  back.addEventListener("click", () => {
    const d = session.draft;
    const p = d.paragraphs[is.p];
    if (!p) return;
    if (is.before && p.text === is.after) p.text = is.before;
    else if (is.rewrite && p.text.includes(is.rewrite)) p.text = p.text.replace(is.rewrite, is.sentence);
    else return toast("这一段已经改过了，用回不了，可以点「补充一句」或者自己改");
    d.confirmed = [...new Set([...(d.confirmed || []), is.sentence])];
    is.state = "done";
    is.confirmed = true;
    save();
    renderDraft();
    updateVerifyStatus();
  });
  add.addEventListener("click", () => openAskInput(is, box, is.ask || `「${is.sentence.slice(0, 20)}」这件事，实际是怎样的？`));
  return box;
}

// 补充一句的输入框（大卡片和小字共用）
function openAskInput(is, card, askText) {
  if (card.querySelector(".ask-input")) return card.querySelector(".ask-input").focus();
  const input = el("textarea", "ask-input");
  input.rows = 2;
  input.placeholder = "说说当时的真实情况…（Ctrl + Enter 发送）";
  const send = el("button", "ask-send", "发送");
  send.type = "button";
  const row = el("div", "row");
  row.appendChild(send);
  card.append(input, row);
  input.focus();
  const go = () => answerAsk(is, card, input.value.trim(), askText);
  send.addEventListener("click", go);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) go(); });
}

function askCard(is) {
  const fromRehearsal = is.from === "rehearsal";
  const card = el("div", "ask-card" + (is.applied ? " ask-applied" : "") + (fromRehearsal ? " ask-rehearsal" : ""));
  card.dataset.issue = is.id;
  const text = is.ask || `稿子里这句「${is.sentence.slice(0, 20)}${is.sentence.length > 20 ? "…" : ""}」你没说过，实际是怎样的？`;
  const draftExcerpt = is.sentence.length > 80 ? is.sentence.slice(0, 80) + "…" : is.sentence;
  if (fromRehearsal) {
    card.appendChild(el("p", "ask-why", `💬 彩排读者提醒：${is.reason || "这句话容易被读者误读或挑刺，建议补一点具体经历"}`));
    if (draftExcerpt) card.appendChild(el("p", "ask-src", `对应句子：「${draftExcerpt}」`));
  } else {
    // 核查出入说明：先点出具体哪儿对不上，再把「初稿写法」和「你当时的原话」分行对照。
    const reasonLine = is.reason
      ? `核查发现出入：${is.reason}（AI 写稿时可能补写了内容）`
      : "核查发现出入：这句里有部分内容在你的原话里找不到依据";
    card.appendChild(el("p", "ask-why", reasonLine));
    card.appendChild(el("p", "ask-src", `初稿写法：「${draftExcerpt}」`));
    const quotes = paraSaidList(session.draft.paragraphs[is.p]);
    const srcEl = el("p", "ask-src");
    if (quotes.length) {
      srcEl.append("你当时的原话：");
      for (const q of quotes) srcEl.append(document.createElement("br"), `· 「${q}」`);
    } else {
      srcEl.append("你的原话里找不到这句的出处。");
    }
    card.appendChild(srcEl);
  }
  card.appendChild(el("p", "ask-text", text));
  if (is.applied) card.appendChild(el("p", "note", "这里我先改成了你说过的样子。真有这回事的话，可以展开说说。"));
  // 12/4 试用：原来点「是」就必须再写一段，有人只想确认、不想多说 → 加「对，保留这句」
  const actions = el("div", "ask-actions");
  const keep = is.applied ? null : el("button", "ask-keep", fromRehearsal ? "保持原样" : "对，保留这句");
  const yes = el("button", is.applied ? "ask-yes" : "ask-yes secondary", is.applied ? "有，展开说说" : "补充一句");
  const no = fromRehearsal ? null : el("button", "ask-no secondary", is.applied ? "没有，就这样" : "不对，删掉");
  for (const b of [keep, yes, no].filter(Boolean)) { b.type = "button"; actions.appendChild(b); }
  let other = null;
  if (!is.applied) {
    other = el("button", "ask-other link", "自己改");
    other.type = "button";
    actions.appendChild(other);
  }
  card.appendChild(actions);
  keep?.addEventListener("click", () => {
    const d = session.draft;
    d.confirmed = [...new Set([...(d.confirmed || []), is.sentence])];
    is.state = "done";
    is.confirmed = true;
    save();
    renderDraft();
    updateVerifyStatus();
  });

  no.addEventListener("click", () => {
    const p = session.draft.paragraphs[is.p];
    if (!is.applied && p) p.text = p.text.replace(is.sentence, "").replace(/^[，,]\s*/, "").replace(/\s{2,}/g, " ").trim();
    is.state = "done";
    save();
    renderDraft();
    updateVerifyStatus();
  });
  other?.addEventListener("click", () => { is.state = "done"; save(); renderDraft(); startEdit(is.p); });
  yes.addEventListener("click", () => openAskInput(is, card, text));
  return card;
}

// 这一段依据的用户原话列表（来自素材卡的 quote），给补问卡片分行对照用
function paraSaidList(p) {
  if (!p) return [];
  const byId = new Map((session.cards || []).map((c) => [c.id, c]));
  const quotes = (p.cards || []).map((id) => byId.get(id)?.quote).filter(Boolean);
  return quotes.slice(0, 4).map((q) => (q.length > 60 ? q.slice(0, 60) + "…" : q));
}

let draftBusy = false;
async function answerAsk(is, card, answer, askText) {
  if (!answer) return toast("先写一句，或者点上面的其他按钮");
  if (draftBusy) return toast("上一条还在改，稍等一下");
  draftBusy = true;
  card.querySelectorAll("button, textarea").forEach((x) => { x.disabled = true; });
  const status = el("p", "note", "记下了，正在按你的话改这一段…");
  card.appendChild(status);
  avatar.setState("thinking");
  try {
    // 补问和回答当成新的一轮采访，抽这一轮的素材卡
    session.turns.push({ q: askText, why: "核查时发现稿子里这句你没说过", a: answer, skipped: false, fromCheck: true });
    const n = session.turns.length;
    save();
    try {
      const r = await api.cards(session.question.title, plainTurns(), session.cards || [], [n]);
      session.cards = [...(session.cards || []), ...(r.cards || [])];
      save();
    } catch (e) {
      console.warn("[补问] 抽卡失败，照样按回答改这一段：", e.message);
    }
    const p = session.draft.paragraphs[is.p];
    if (!p.edited) {
      const r = await api.rewritePara(session.question.title, plainTurns(), session.cards, p.text, { sentence: is.sentence, reason: is.reason, rewrite: is.rewrite, applied: is.applied, ask: askText }, answer);
      Object.assign(p, { text: r.paragraph.text, cards: r.paragraph.cards, sources: r.paragraph.sources, transitions: r.paragraph.transitions });
    }
    is.state = "done";
    // 这一段里别的问题，句子已经不在新稿里的，也一起算处理过了
    for (const x of openIssues(is.p)) if (!p.text.includes(x.sentence) && !x.applied) x.state = "done";
    save();
    renderDraft();
    draftBusy = false;
    if (!p.edited) await verifyParas([is.p]);
    else avatar.setState("done");
  } catch (e) {
    // 改写失败：回答已经记下了（重新成稿时会用上），这张卡恢复成可以再试
    draftBusy = false;
    status.textContent = `没改成：${e.message || "请重试"}。你的回答已经记下了。`;
    card.querySelectorAll("button, textarea").forEach((x) => { x.disabled = false; });
    session.turns = session.turns.filter((t) => !(t.fromCheck && t.a === answer && t.q === askText));
    save();
    avatar.setState("error");
  }
}

function renderMissing() {
  const ul = $("draft-missing");
  ul.textContent = "";
  for (const m of session.draft.missing || []) {
    const li = el("li", "missing-item", m);
    li.addEventListener("click", () => backToFill(m));
    ul.appendChild(li);
  }
}

// 原话核查。indices：只核这几段（补问重写后用）；不传就核全部（用户改过的段落不核）
async function verifyParas(indices) {
  const mine = session;
  const d = mine.draft;
  const which = (indices || d.paragraphs.map((_, i) => i)).filter((i) => d.paragraphs[i] && !d.paragraphs[i].edited && d.paragraphs[i].text);
  if (!which.length) return updateVerifyStatus();
  $("draft-status").textContent = indices ? "正在核对改过的这一段…" : "正在核对原话…（稿子可以先读）";
  avatar.setState("thinking");
  try {
    const submitted = which.map((i) => ({ text: d.paragraphs[i].text }));
    const turns = plainTurns();
    const call = () => api.verify(submitted, turns);
    // 线上（AI Works 云函数）偶尔会失败：先自动重试一次
    let r;
    try { r = await call(); } catch {
      $("draft-status").textContent = "核对时出了点小问题，正在重试…";
      await new Promise((ok) => setTimeout(ok, 1000));
      r = await call();
    }
    if (session !== mine || session.draft !== d) return;
    for (const raw of r.issues || []) {
      const i = which[raw.p];
      const p = d.paragraphs[i];
      if (!p || p.edited || !raw.sentence) continue;
      // 用户点过「对，保留」的句子不再标（12/4）
      if ((d.confirmed || []).includes(raw.sentence)) continue;
      if (openIssues(i).some((issue) => issue.sentence === raw.sentence)) continue;
      const unmatched = !p.text.includes(raw.sentence);
      const is = { ...raw, p: i, id: `i${++d.issueSeq}`, state: "open", applied: false, ...(unmatched ? { unmatched: true } : {}) };
      if (!unmatched && raw.level !== "major" && typeof raw.rewrite === "string") {
        // 有改写就先替换掉（稿子和发布预览里不留没依据的话）。
        // 12/4 试用：改回原话的这种多半是很小的补写，再弹一张大卡片问显得啰嗦 → 只在段落下面留一行小字（state: fixed），想补充再点
        // 记下改之前和改之后的整段，用户点「这句是对的」时能原样换回去（12/4）
        is.before = p.text;
        p.text = p.text.replace(raw.sentence, raw.rewrite);
        is.after = p.text;
        is.applied = true;
        is.state = "fixed";
      }
      d.issues.push(is);
    }
    d.verified = true;
    save();
    renderDraft();
    updateVerifyStatus();
    avatar.setState("done");
    if (!indices) emit("air:draft-ready");
  } catch (e) {
    if (session !== mine || session.draft !== d) return;
    // 重试过还是不行：给一个「重新核对」按钮，不用重新成稿
    const status = $("draft-status");
    status.textContent = "原话核查没有完成，可以再试一次，或者自己通读一遍再发布。";
    const again = el("button", "link", "重新核对");
    again.type = "button";
    again.addEventListener("click", () => verifyParas(indices));
    status.appendChild(again);
    avatar.setState("error");
    // 12/5 乙发现：核查失败时不发这个事件，订阅它的功能就收不到。稿子已经写好了，照样发
    if (!indices) emit("air:draft-ready");
  }
}

function updateVerifyStatus() {
  const d = session.draft;
  const open = (d.issues || []).filter((x) => (x.state || "open") === "open");
  if (!d.verified && !open.length) return;
  const flags = open.filter((x) => !x.applied && !x.unmatched).length;
  const fixed = (d.issues || []).filter((x) => x.state === "fixed" || (x.applied && x.state === "done" && !x.confirmed)).length;
  const fixedText = fixed ? `已把 ${fixed} 句你没说过的话改回原话` : "";
  $("draft-status").textContent = open.length
    ? `核对完成：有 ${open.length} 个地方想跟你确认一下（在对应段落下面）${flags ? `，其中 ${flags} 句标黄，确认前不会出现在发布预览里` : ""}${fixedText ? `；${fixedText}` : ""}`
    : fixedText ? `核对完成：${fixedText}` : "核对完成：每句都能对回你的原话";
}

function backToFill(item) {
  // 成稿提示词现在把「还缺什么」写成短问句，直接拿来问；旧格式（不是问句）照旧包一层
  const q = /[？?]$/.test(item) ? item : `能再说说「${item}」吗？`;
  session.pending = { q, why: "成稿时发现这里补上会更好" };
  save();
  renderInterview();
  show("screen-interview");
  avatar.setState("asking");
  $("answer-input").focus();
}

// ---------- 发布预览 ----------
// 页面里还没有 preview（界面同学还没加）时，按 id 清单的结构样板临时生成一份，放进成稿区，并把复制、去知乎两个按钮挪进来
function previewBox() {
  let box = $("preview");
  if (box) return box;
  box = el("section");
  box.id = "preview";
  box.appendChild(el("h3", "section-title", "发布预览"));
  const t = el("h4"); t.id = "preview-title";
  const body = el("div"); body.id = "preview-body";
  box.append(t, body, el("p", "note", "黄底待确认的句子不会出现在这里。复制的就是这里的内容。"));
  const row = el("div", "row");
  row.append($("btn-copy"), $("btn-goto"));
  box.appendChild(row);
  $("draft").after(box);
  return box;
}

// 发布预览里的段落（带原段落索引）：去掉还没确认的黄底句子，不带灰色标记和来源标签
function previewParaItems() {
  const d = session?.draft;
  if (!d?.paragraphs) return [];
  return d.paragraphs.map((p, i) => {
    let t = String(p.text || "");
    for (const is of flagsOf(i)) t = t.replace(is.sentence, "");
    t = t.replace(/^[，,]\s*/, "").replace(/[ \t]{2,}/g, " ").trim();
    return { index: i, text: t };
  }).filter((item) => item.text);
}

function previewParas() {
  return previewParaItems().map((item) => item.text);
}

let previewTitleEditing = false;
function startPreviewTitleEdit() {
  if (previewTitleEditing || session?.format === "idea" || !session?.draft) return;
  if (draftBusy) return toast("正在按你的回答改稿，稍等一下再改");
  if (editing >= 0) finishEdit(true);
  if (previewEditing >= 0) finishPreviewEdit(true);
  const titleEl = $("preview-title");
  if (!titleEl) return;
  previewTitleEditing = true;
  titleEl.classList.add("editing");
  titleEl.textContent = session?.draft?.title || session?.question?.title || "";
  try { titleEl.contentEditable = "plaintext-only"; } catch { titleEl.contentEditable = "true"; }
  if (titleEl.contentEditable !== "plaintext-only") titleEl.contentEditable = "true";
  titleEl.focus();
  const range = document.createRange();
  range.selectNodeContents(titleEl);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  titleEl.addEventListener("blur", onPreviewTitleBlur, { once: true });
  titleEl.addEventListener("keydown", onPreviewTitleKey);
  avatar.setState("listening");
}
function onPreviewTitleBlur() { finishPreviewTitleEdit(true); }
function onPreviewTitleKey(e) {
  if (e.key === "Escape") { e.preventDefault(); finishPreviewTitleEdit(false); }
  else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.target.blur(); }
}
function finishPreviewTitleEdit(keep) {
  if (!previewTitleEditing) return;
  previewTitleEditing = false;
  const titleEl = $("preview-title");
  if (titleEl) {
    titleEl.classList.remove("editing");
    titleEl.removeAttribute("contenteditable");
    titleEl.removeEventListener("keydown", onPreviewTitleKey);
  }
  if (keep && titleEl && session?.draft) {
    const next = titleEl.innerText.replace(/\s+/g, " ").trim().slice(0, 120);
    if (next) {
      if (session.format === "article" || session.draft.title) {
        session.draft.title = next;
      } else if (session.question) {
        session.question.title = next;
        $("draft-title").textContent = next;
      }
      save();
      emit("air:draft-changed");
    }
  }
  renderPreview();
  avatar.setState("idle");
}

let previewEditing = -1;
function startPreviewEdit(paraEl, index) {
  if (previewEditing === index) return;
  if (draftBusy) return toast("正在按你的回答改稿，稍等一下再改");
  if (previewTitleEditing) finishPreviewTitleEdit(true);
  if (editing >= 0) finishEdit(true);
  if (previewEditing >= 0) finishPreviewEdit(true);
  if (flagsOf(index).length) return toast("这一段还有待确认的黄底句子，请先在左侧确认后再改");
  previewEditing = index;
  paraEl.classList.add("editing");
  paraEl.textContent = session.draft.paragraphs[index].text;
  try { paraEl.contentEditable = "plaintext-only"; } catch { paraEl.contentEditable = "true"; }
  if (paraEl.contentEditable !== "plaintext-only") paraEl.contentEditable = "true";
  paraEl.focus();
  const range = document.createRange();
  range.selectNodeContents(paraEl);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  paraEl.addEventListener("blur", onPreviewBlur, { once: true });
  paraEl.addEventListener("keydown", onPreviewKey);
  avatar.setState("listening");
}
function onPreviewBlur() { finishPreviewEdit(true); }
function onPreviewKey(e) {
  if (e.key === "Escape") { e.preventDefault(); finishPreviewEdit(false); }
  else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.blur(); }
}
function finishPreviewEdit(keep) {
  if (previewEditing < 0) return;
  const i = previewEditing;
  previewEditing = -1;
  const paraEl = $("preview-body")?.querySelector(`.preview-para[data-index="${i}"]`);
  const p = session?.draft?.paragraphs?.[i];
  if (keep && paraEl && p) {
    const text = paraEl.innerText.replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (text !== p.text) {
      p.text = text;
      p.edited = true;
      p.transitions = [];
      for (const is of openIssues(i)) is.state = "done";
      save();
      emit("air:draft-changed");
    }
  }
  renderDraft();
  avatar.setState("idle");
}

function renderPreview(empty = false) {
  previewBox();
  // 想法没有标题；文章用稿子自己的标题；回答显示问题标题（点一下可直接修改标题）
  const titleEl = $("preview-title");
  titleEl.textContent = session?.format === "idea" ? "" : session?.draft?.title || session?.question?.title || "";
  titleEl.title = session?.format === "idea" || !titleEl.textContent ? "" : "点一下直接修改标题，回车或点别处保存";
  if (!titleEl.dataset.editBound) {
    titleEl.dataset.editBound = "1";
    titleEl.addEventListener("click", startPreviewTitleEdit);
  }
  const body = $("preview-body");
  body.textContent = "";
  if (empty) { body.appendChild(el("p", "note", "稿子写好后，干净的全文会显示在这里。")); return; }
  for (const item of previewParaItems()) {
    const pEl = el("p", "preview-para", item.text);
    pEl.dataset.index = String(item.index);
    pEl.title = "点一下直接微调这一段，回车或点别处保存";
    pEl.addEventListener("click", () => startPreviewEdit(pEl, item.index));
    body.appendChild(pEl);
  }
  // 预览较长时显示「展开全文 / 收起预览」按钮，避免把下方的彩排入口挤出视野
  const preview = $("preview");
  const toggle = $("preview-toggle");
  if (preview && toggle) {
    requestAnimationFrame(() => {
      const expanded = preview.classList.contains("expanded");
      const overflow = expanded || body.scrollHeight > body.clientHeight + 8;
      toggle.hidden = !overflow;
      toggle.textContent = expanded ? "收起预览" : "展开全文";
    });
  }
  // 「去知乎发布」：回答去问题页；文章去知乎专栏的写文章页；想法没有固定网页入口，只复制
  const fmt = session?.format || "answer";
  const goto = $("btn-goto");
  goto.textContent = fmt === "article" ? "去知乎写文章" : "去知乎发布";
  goto.hidden = !gotoUrl();
}

function gotoUrl() {
  const fmt = session?.format || "answer";
  if (fmt === "article") return "https://zhuanlan.zhihu.com/write";
  if (fmt === "idea") return "";
  return session?.question?.url || "";
}

function draftText() {
  const paras = previewParas();
  const title = session.draft?.title ? session.draft.title + "\n\n" : "";
  return paras.length ? title + paras.join("\n\n") : "";
}

async function copyDraft() {
  if (previewTitleEditing) finishPreviewTitleEdit(true);
  if (editing >= 0) finishEdit(true);
  if (previewEditing >= 0) finishPreviewEdit(true);
  const text = draftText();
  if (!text) return toast("还没有稿子");
  try { await navigator.clipboard.writeText(text); toast("已复制。发布前请再通读一遍"); }
  catch { toast("复制失败，请手动选中发布预览里的文字复制"); }
}

// ---------- 绑定事件 ----------
function bind() {
  document.addEventListener("click", (e) => { if (!$("home-resume")?.contains(e.target)) closeDraftPicker(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && closeDraftPicker()) $("my-drafts-toggle")?.focus(); });
  $("topic-submit").addEventListener("click", () => { const t = $("topic-input").value.trim(); if (t) openQuestions(t); else toast("先写一个主题"); });
  $("topic-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("topic-submit").click(); });
  $("paste-submit").addEventListener("click", submitPaste);
  $("paste-input").addEventListener("input", () => {
    const v = $("paste-input").value;
    if (!isZhihuLink(v) && !isAnyUrl(v)) $("paste-title-row").hidden = true;
  });
  $("paste-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("paste-submit").click(); });
  $("paste-title-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("paste-submit").click(); });
  $("replay-intro")?.addEventListener("click", () => {
    try { sessionStorage.removeItem("air.introSeen"); } catch { /* 忽略 */ }
    avatar.intro();
  });
  $("question-more").addEventListener("click", () => { qState.page = (qState.page + 1) % Math.ceil(qState.list.length / 5); renderQuestions(); });
  cardsArea();
  $("question-cards-more").addEventListener("click", () => { cardState.page = (cardState.page + 1) % Math.ceil(cardState.list.length / PAGE); renderQuestionCards(); });
  inviteBox();
  $("btn-chat-start").addEventListener("click", startChat);
  $("btn-chat-later").addEventListener("click", chatLater);
  $("question-close").addEventListener("click", () => { $("question-panel").hidden = true; avatar.setState("idle"); });
  $("clear-data").addEventListener("click", () => {
    if (!confirm("确定清空这台设备上的所有采访记录吗？")) return;
    Object.keys(localStorage).filter((k) => k.startsWith("air.")).forEach((k) => localStorage.removeItem(k));
    session = null;
    renderMyInterviews();
    toast("已清空");
  });

  $("answer-send").addEventListener("click", sendAnswer);
  $("answer-input").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    if (!showInterview2() && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); sendAnswer();
  });
  $("answer-input").addEventListener("input", () => {
    pickedOption = null;
    if (!busy) {
      const state = $("answer-input").value ? "listening" : "idle";
      avatar.setState(state);
    }
  });
  $("btn-skip").addEventListener("click", skip);
  $("btn-draft").addEventListener("click", makeDraft);
  $("others-toggle").addEventListener("click", () => { $("others-panel").hidden = !$("others-panel").hidden; });
  $("side-tab-cards")?.addEventListener("click", () => { selectSide("side-tab-cards"); setSideOpen(true); });
  $("side-tab-answer")?.addEventListener("click", () => { selectSide("side-tab-answer"); setSideOpen(true); });
  $("side-collapse")?.addEventListener("click", () => setSideOpen(!$("side-panel").classList.contains("open")));
  $("my-entry")?.addEventListener("click", () => {
    myOpen = !myOpen;
    renderMyInterviews();
    if (myOpen) $("my-interviews").scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  $("btn-home").addEventListener("click", () => { show("screen-home"); avatar.setState("idle"); });

  $("btn-back-interview").addEventListener("click", () => { renderInterview(); show("screen-interview"); avatar.setState("idle"); });
  $("btn-copy").addEventListener("click", copyDraft);
  $("preview-toggle")?.addEventListener("click", () => {
    const preview = $("preview");
    const toggle = $("preview-toggle");
    if (!preview || !toggle) return;
    const expanded = preview.classList.toggle("expanded");
    toggle.textContent = expanded ? "收起预览" : "展开全文";
  });
  $("btn-goto").addEventListener("click", () => { const u = gotoUrl(); if (u) window.open(u, "_blank", "noopener"); });
  $("btn-home-2").addEventListener("click", () => { show("screen-home"); avatar.setState("idle"); });
}

// ---------- 给第二、三层功能用的接口（public/features/ 里的文件通过 window.app 调用） ----------
function showQuestions(title, questions) {
  $("question-panel").hidden = false;
  $("question-panel-title").textContent = title;
  notice("question-notice", questions?.length ? "" : "暂时没有合适的问题");
  qState = { list: questions || [], page: 0 };
  renderQuestions();
}
window.app = {
  post: (path, body) => request(path, body),
  getSession: () => (session ? JSON.parse(JSON.stringify(session)) : null),
  getDrafts: () => {
    const out = [];
    const seen = new Set();
    const push = (s) => {
      if (!s?.draft?.paragraphs?.length) return;
      const key = s.id || s.question?.title || "";
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({
        id: s.id || key,
        title: s.draft?.title || s.question?.title || "未命名稿子",
        question: s.question?.title || "",
        paragraphs: s.draft.paragraphs.map((p) => ({ text: p.text })),
      });
    };
    push(session);
    for (const s of loadArchive()) push(s);
    return out;
  },
  showQuestions,
  startInterview,
  toast,
  // 12/3 甲加：给第二、三层功能（评论区彩排）用。把一条「要补的内容」变成成稿页的补问卡片，
  // 插到第 p 段下面，用户回答后走现有 askCard/answerAsk 流程，只重写这一段。
  // 用法：window.app.ask({ p, sentence, suggestion, ask, source })
  ask: (o = {}) => {
    if (!session?.draft?.paragraphs?.length) { toast("先成稿，才能针对稿子补问"); return null; }
    const d = session.draft;
    const p = Math.max(0, Math.min(Number(o.p) || 0, d.paragraphs.length - 1));
    d.issueSeq = (d.issueSeq || 0) + 1;
    const is = {
      id: `i${d.issueSeq}`,
      p,
      sentence: String(o.sentence || "").slice(0, 200),
      reason: String(o.suggestion || "彩排时读者提醒"),
      rewrite: null,
      applied: false,
      ask: String(o.ask || "这里再补充一点当时的真实情况？"),
      state: "open",
      from: o.source || "app",
    };
    (d.issues = d.issues || []).push(is);
    save();
    renderDraft();
    const card = document.querySelector(`#draft .ask-card[data-issue="${is.id}"]`);
    card?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    return is.id;
  },
};

// ---------- 启动 ----------
bind();
initHome();
// 开场动画在每次新开标签页访问时自动播一次；同一标签页内刷新不重复挡住页面。
// 随时可点首页底部的「重播开场」按钮手动重播。
{
  let seen = false;
  try { seen = sessionStorage.getItem("air.introSeen") === "1"; } catch { /* 存储不可用时照常播放 */ }
  const resuming = Boolean(session?.question) && (session.screen === "screen-interview" || (session.screen === "screen-draft" && session.draft));
  if (!seen && !resuming) {
    avatar.intro();
    try { sessionStorage.setItem("air.introSeen", "1"); } catch { /* 忽略 */ }
  }
}
// 刷新后恢复到上次所在的页面
resume();
