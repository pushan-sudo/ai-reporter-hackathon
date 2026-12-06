// 开场后的「选几个感兴趣的领域」。归属：写代码的同学甲（界面同学之后可以整体替换样式）。
// 做法：不改 index.html 的结构，自己注入一个弹层；选完存 air.topics，再把首页的主题卡片过滤掉没选的。
// 没选就跳过时用 /api/presets 返回的 defaultTopics。

const KEY = "air.topics";
const SKIP_KEY = "air.topicsSkipped";
const MAX = 6;
const SPEECH_INTERVAL = 3000;
const LIMIT_LINE = `最多 ${MAX} 个，换一个吧`;
const TOPIC_LINES = new Map([
  ["考研", "考研啊，这个我很想听"],
  ["实习", "实习的经历，我想听听"],
  ["找工作", "想听听你找工作的经历"],
  ["转专业", "转专业，是怎么下定决心的？"],
  ["租房", "租房的细节最值得记"],
  ["兼职", "兼职那段经历，想听听"],
  ["职场", "工作里有哪些意外收获？"],
  ["学习", "想听听你的学习方法"],
]);

let presets = { topics: [], defaultTopics: [] };
let chosen = [];
let overlay = null;
let opening = false;
let openingNumber = 0;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function ensureStyle() {
  if ($("ob-style")) return;
  const css = document.createElement("style");
  css.id = "ob-style";
  css.textContent = `
.ob-mask { box-sizing: border-box; position: fixed; inset: 0; z-index: 40; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 16px; border: 0; background: transparent; color: inherit; overflow: auto; }
.ob-mask[open] { display: flex; }
.ob-mask::backdrop { background: rgba(19,31,48,.55); }
.ob-layout { position: relative; width: min(100%, 680px); margin: auto; }
.ob-box { background: #fffdfa; border: 1px solid #dededb; border-radius: 20px; padding: 22px; box-shadow: 0 20px 70px #17233438; }
.ob-title { margin: 0 0 6px; font-size: 22px; line-height: 1.4; }
.ob-avatar-slot:empty { display: none; }
.ob-avatar-slot > .av-portrait { display: block; width: 100%; height: auto; filter: drop-shadow(0 4px 5px #26354a18); }
.ob-avatar-slot > .av-portrait :is(.av-sleep-closed, .av-eyes-wink, .av-eyes-worried, .av-mouth-think, .av-mouth-error) { display: none; }
.ob-avatar-slot #avatar.av-docked .av-label { width: max-content; max-width: min(154px, 100%); text-align: center; white-space: normal; overflow-wrap: anywhere; }
.ob-lead { margin: 0 0 14px; color: #626b79; font-size: 14px; }
.ob-list { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 16px; }
.ob-list, .ob-foot { position: relative; z-index: 1; }
.ob-mask .ob-chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-height: 44px; padding: 8px 12px; border: 1px solid #c9cdd2; border-radius: 12px; background: #fff; color: #222d40; cursor: pointer; text-align: left; font-weight: 500; }
.ob-mask .ob-chip small { color: #626b79; font-size: 11px; font-weight: 400; }
.ob-mask .ob-chip:hover { background: #f4f7fa; border-color: #a9b8c9; color: #1d456e; }
.ob-mask .ob-chip.on { background: #e7eee9; border-color: #93ab9c; color: #2d4638; }
.ob-mask .ob-chip.on:hover { background: #dfe8e1; }
.ob-mask .ob-chip.on > span::before { content: "✓ "; color: #4f7a5e; }
.ob-foot { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; border-top: 1px solid #dededb; padding-top: 14px; }
.ob-count { color: #626b79; font-size: 13px; margin-right: auto; }
.ob-skip { background: none; color: #626b79; border: none; }
.ob-change { margin-left: 8px; font-size: 13px; }
@media (min-width: 1040px) {
  .ob-avatar-slot { position: absolute; top: 50%; right: calc(100% + 24px); width: clamp(136px, calc(50vw - 384px), 152px); aspect-ratio: 240 / 230; transform: translateY(-50%); }
  .ob-avatar-slot #avatar.av-docked .av-copy { right: auto; left: 50%; transform: translateX(-50%); width: 154px; display: grid; justify-items: center; }
}
@media not all and (min-width: 1040px) {
  .ob-heading { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; }
  .ob-title { grid-column: 2; grid-row: 1; }
  .ob-avatar-slot:not(:empty), .ob-avatar-slot #avatar.av-docked, .ob-avatar-slot #avatar.av-docked :is(.av-shell,.av-companion) { display: contents; }
  .ob-avatar-slot > .av-portrait, .ob-avatar-slot #avatar.av-docked .av-stage { grid-column: 1; grid-row: 1; width: clamp(64px, 18.5vw, 72px); margin-right: 8px; }
  .ob-avatar-slot #avatar.av-docked .av-copy { position: static; grid-column: 1 / -1; grid-row: 2; transform: none; min-height: 34px; margin-bottom: 7px; text-align: left; }
  .ob-avatar-slot #avatar.av-docked .av-label { max-width: 100%; }
  .ob-avatar-slot #avatar.av-docked .av-label::after { content: none; }
}
@media (max-width: 520px) { .ob-chip { flex: 1 1 44%; } .ob-box { padding: 16px; } }
`;
  document.head.appendChild(css);
}

function showReporterPortrait(slot) {
  const portrait = document.querySelector("#avatar .av-portrait")?.cloneNode(true);
  if (!portrait) return;
  const ids = new Map();
  portrait.querySelectorAll("[id]").forEach((node) => {
    const id = node.id;
    node.id = `ob-${id}`;
    ids.set(id, node.id);
  });
  portrait.querySelectorAll("[fill], [stroke]").forEach((node) => {
    for (const name of ["fill", "stroke"]) {
      const value = node.getAttribute(name);
      const id = value?.match(/^url\(#([^)]+)\)$/)?.[1];
      if (ids.has(id)) node.setAttribute(name, `url(#${ids.get(id)})`);
    }
  });
  slot.appendChild(portrait);
}

function selectedList() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
function saveSelection(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* 忽略 */ }
}

// 首页只显示选中的主题；没选就显示 defaultTopics
function applyFilter() {
  const chosenNow = selectedList();
  const list = chosenNow.length ? chosenNow : presets.defaultTopics || [];
  document.querySelectorAll("#topic-cards .topic-card").forEach((b) => {
    b.hidden = list.length > 0 && !list.includes(b.dataset.topic);
  });
  ensureChangeLink();
}

function ensureChangeLink() {
  if (shouldPrompt() || $("ob-change")) return;
  const cards = $("topic-cards");
  const wrap = cards?.parentElement;
  if (!wrap) return;
  const btn = el("button", "ob-change link", "想换几个主题？");
  btn.id = "ob-change";
  btn.type = "button";
  btn.addEventListener("click", () => open(true));
  wrap.insertBefore(btn, cards.nextSibling);
}

function renderChips(onChange) {
  const list = overlay.querySelector(".ob-list");
  list.textContent = "";
  const sel = new Set(chosen);
  for (const t of presets.topics) {
    const b = el("button", "ob-chip" + (sel.has(t.topic) ? " on" : ""));
    b.type = "button";
    b.dataset.topic = t.topic;
    b.setAttribute("aria-pressed", String(sel.has(t.topic)));
    b.appendChild(el("span", "", t.topic));
    if (t.desc) b.appendChild(el("small", "", t.desc));
    b.addEventListener("click", () => {
      const i = chosen.indexOf(t.topic);
      if (i < 0 && chosen.length >= MAX) { onChange(t.topic, "limit"); return; }
      if (i >= 0) chosen.splice(i, 1);
      else chosen.push(t.topic);
      b.classList.toggle("on", i < 0);
      b.setAttribute("aria-pressed", String(i < 0));
      onChange(t.topic, i < 0 ? "add" : "remove");
    });
    list.appendChild(b);
  }
}

function shouldPrompt() {
  try { return localStorage.getItem(KEY) === null && localStorage.getItem(SKIP_KEY) !== "1"; }
  catch { return true; }
}

async function open(fromChange = false) {
  if (overlay || opening || !presets.topics.length) return;
  opening = true;
  try {
    await window.avatar?.whenIntroEnds?.();
    if (!fromChange && (document.hidden || $("screen-home")?.hidden || !shouldPrompt())) return;
    showPicker(fromChange);
  } finally {
    opening = false;
  }
}

function showPicker(fromChange) {
  ensureStyle();
  chosen = selectedList();
  const attempt = ++openingNumber;
  const previousFocus = document.activeElement;
  const dialog = el("dialog", "ob-mask");
  dialog.id = "ob";
  dialog.setAttribute("aria-labelledby", "ob-title");
  overlay = dialog;
  const layout = el("div", "ob-layout");
  const box = el("div", "ob-box");
  layout.appendChild(box);
  dialog.appendChild(layout);

  const heading = el("div", "ob-heading");
  const title = el("h2", "ob-title", fromChange ? "换几个感兴趣的主题" : "先选几个你感兴趣的领域");
  title.id = "ob-title";
  title.tabIndex = -1;
  const reporterSlot = el("div", "ob-avatar-slot");
  heading.append(title, reporterSlot);
  box.appendChild(heading);
  const lead = fromChange
    ? "点带勾的主题可以去掉。保存后，首页会显示你这次选的主题。"
    : "选 1–6 个，之后首页就显示这些主题。没兴趣的可以不选，直接跳过。";
  box.appendChild(el("p", "ob-lead", lead));

  const list = el("div", "ob-list");
  box.appendChild(list);

  const foot = el("div", "ob-foot");
  const count = el("span", "ob-count");
  count.setAttribute("role", "status");
  const start = el("button", "", fromChange ? "保存更改" : "就从这些开始");
  start.type = "button";
  const dismiss = el("button", "ob-skip", fromChange ? "取消" : "跳过，随便看看");
  dismiss.type = "button";
  foot.append(count, dismiss, start);
  box.appendChild(foot);

  function updateCount(blocked = false) {
    let hint = "";
    if (blocked) hint = ` · ${LIMIT_LINE}`;
    else if (!chosen.length) hint = fromChange ? "（保存后显示默认主题）" : "（不选也可以，直接跳过）";
    count.textContent = `已选 ${chosen.length}/${MAX}${hint}`;
    if (fromChange) start.textContent = chosen.length ? "保存更改" : "使用默认主题";
  }

  let accompanied = false;
  let lastSpoke = -Infinity;
  let limitWarned = false;
  function say(line, immediate = false) {
    const now = performance.now();
    if (!accompanied || !line || (!immediate && now - lastSpoke < SPEECH_INTERVAL)) return;
    window.avatar?.say?.(line);
    lastSpoke = now;
  }
  function react(topic, action) {
    const blocked = action === "limit";
    const firstBlocked = blocked && !limitWarned;
    limitWarned = blocked;
    updateCount(blocked);
    if (!accompanied) return;
    if (blocked) {
      window.avatar?.nod?.();
      say(LIMIT_LINE, firstBlocked);
      return;
    }
    const line = action === "add" && chosen.length < MAX ? TOPIC_LINES.get(topic) : undefined;
    if (line && performance.now() - lastSpoke >= SPEECH_INTERVAL) {
      window.avatar?.note?.();
      say(line);
    } else {
      window.avatar?.nod?.();
    }
  }
  function close(line) {
    const returning = accompanied ? window.avatar?.undock?.() : undefined;
    dialog.close();
    dialog.remove();
    overlay = null;
    if (accompanied) window.avatar?.stay?.(false);
    if (previousFocus?.isConnected && previousFocus.getClientRects().length) previousFocus.focus({ preventScroll: true });
    if (!line) return;
    if (!accompanied) { window.app?.toast?.(line); return; }
    Promise.resolve(returning).then(() => {
      if (!overlay && !opening && attempt === openingNumber) window.avatar?.say?.(line);
    });
  }
  start.addEventListener("click", () => {
    saveSelection(chosen);
    try { localStorage.removeItem(SKIP_KEY); } catch { /* 忽略 */ }
    close(fromChange ? "好，主题更新了" : "好，就从这些开始");
    applyFilter();
  });
  dismiss.addEventListener("click", () => {
    if (fromChange) { close(); return; }
    saveSelection([]);
    try { localStorage.setItem(SKIP_KEY, "1"); } catch { /* 忽略 */ }
    close("没关系，先随便看看");
    applyFilter();
  });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });

  document.body.appendChild(dialog);
  renderChips(react);
  updateCount();
  dialog.showModal();
  title.focus({ preventScroll: true });
  accompanied = Boolean(window.avatar?.dockAt?.(reporterSlot));
  if (accompanied) {
    window.avatar?.stay?.(true);
    say("挑几个熟悉的，我好从这问起", true);
  } else {
    showReporterPortrait(reporterSlot);
  }
}

async function boot() {
  try {
    presets = await window.app.post("/api/presets");
  } catch {
    return; // 拿不到预设就不打扰用户
  }
  if (!presets?.topics?.length) return;

  // 首页主题卡片是 app.js 异步渲染的，等它出来再过滤
  const cards = $("topic-cards");
  const MO = window.MutationObserver;
  if (cards && MO) {
    new MO(() => applyFilter()).observe(cards, { childList: true });
    if (cards.children.length) applyFilter();
  }

  if (shouldPrompt()) {
    // 保留首次弹出的间隔；开场还在播时，open 会等实际结束。
    setTimeout(() => { if (!document.hidden) open(false); }, 2200);
  }
}

window.topics = { open: () => open(true) };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
