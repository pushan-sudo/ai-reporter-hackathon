// 回复前三秒（第三层 · F10）。归属：写代码的同学甲。
// 首页入口 #reply-coach-entry → 弹层 #reply-coach-panel：粘贴一条刺耳的评论，
// 得到「对方真正在说什么 + 像哪类读者 + 三种回法（讲道理 / 求同存异 / 不回了）」。
// 目标不是帮用户吵赢，而是让他冷静、体面地回应。

const $ = (id) => document.getElementById(id);
const REHEARSAL_KEY = "air.rehearsal";

function ensureStyle() {
  if ($("reply-coach-style")) return;
  const css = document.createElement("style");
  css.id = "reply-coach-style";
  css.textContent = `
.rc2-lead { color: var(--muted, #646a73); font-size: 14px; margin: 4px 0 12px; }
.rc2-input { width: 100%; min-height: 88px; padding: 10px 12px; border: 1px solid var(--line, #e4e6eb); border-radius: 10px; font: inherit; resize: vertical; }
.rc2-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0; }
.rc2-close { background: none; color: var(--muted, #646a73); border: none; }
.rc2-result { margin-top: 12px; }
.rc2-block { border-top: 1px solid var(--line, #e4e6eb); padding-top: 10px; margin-top: 10px; }
.rc2-label { font-size: 13px; color: var(--muted, #646a73); margin: 0 0 4px; }
.rc2-reply { background: var(--bg, #f7f8fa); border: 1px solid var(--line, #e4e6eb); border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; cursor: pointer; }
.rc2-reply:hover { border-color: var(--primary, #1772f6); }
.rc2-style { font-weight: 600; margin-right: 6px; color: var(--primary, #1772f6); }
.rc2-verdict { display: inline-block; padding: 2px 9px; border-radius: 999px; background: #edf3fa; color: #1d4b82; font-size: 13px; font-weight: 700; margin-right: 6px; }
.rc2-tip { color: var(--muted, #646a73); font-size: 12px; margin-top: 6px; }
.rc2-error { color: #cf1322; }
`;
  document.head.appendChild(css);
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function savedRehearsal() {
  try { return JSON.parse(localStorage.getItem(REHEARSAL_KEY)); } catch { return null; }
}

function currentDraft() {
  try { return window.app?.getSession?.()?.draft || null; } catch { return null; }
}

function openPanel() {
  ensureStyle();
  const panel = $("reply-coach-panel");
  const box = panel.querySelector(".panel-box");
  if (!box) return;
  panel.hidden = false;
  box.textContent = "";

  box.appendChild(el("h2", "section-title", "回复前三秒"));
  box.appendChild(el("p", "rc2-lead", "先别急着回。把对方那条评论粘贴进来，我先帮你判断值不值得回、拆出他真正在意什么，再按情况给 3 种不同力度的体面回法。"));

  const ta = document.createElement("textarea");
  ta.className = "rc2-input";
  ta.placeholder = "粘贴收到的评论…";
  ta.maxLength = 1000;
  box.appendChild(ta);

  const drafts = typeof window.app?.getDrafts === "function" ? window.app.getDrafts() : [];
  let draftSelect = null;
  if (drafts.length) {
    const wrap = el("label", "rc2-tip");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "8px";
    wrap.style.flexWrap = "wrap";
    wrap.append(document.createTextNode("结合哪篇稿子分析："));
    draftSelect = document.createElement("select");
    draftSelect.style.maxWidth = "100%";
    draftSelect.style.padding = "4px 8px";
    draftSelect.style.borderRadius = "8px";
    draftSelect.style.border = "1px solid var(--line, #e4e6eb)";
    draftSelect.style.font = "inherit";
    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "不结合任何稿子（仅分析评论）";
    draftSelect.appendChild(noneOpt);
    drafts.forEach((d, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      const label = d.title.length > 26 ? d.title.slice(0, 26) + "…" : d.title;
      opt.textContent = idx === 0 ? `${label}（最近）` : label;
      draftSelect.appendChild(opt);
    });
    draftSelect.value = "0";
    wrap.appendChild(draftSelect);
    box.appendChild(wrap);
  }

  const row = el("div", "rc2-row");
  const submit = el("button", "", "帮我看看怎么回");
  submit.type = "button";
  const close = el("button", "rc2-close", "关闭");
  close.type = "button";
  row.appendChild(submit);
  row.appendChild(close);
  box.appendChild(row);

  const result = el("div", "rc2-result");
  box.appendChild(result);

  close.addEventListener("click", () => { panel.hidden = true; });

  submit.addEventListener("click", async () => {
    const comment = ta.value.trim();
    if (!comment) { ta.focus(); return window.app?.toast?.("先把想回的评论粘贴进来"); }
    submit.disabled = true;
    submit.textContent = "想一下…";
    result.textContent = "";
    result.appendChild(el("p", "rc2-lead", "正在看对方到底在说什么…"));
    try {
      const picked = draftSelect && draftSelect.value !== "" ? drafts[Number(draftSelect.value)] : null;
      const rawSaved = picked ? savedRehearsal() : null;
      const saved = rawSaved && rawSaved.question === picked.question ? rawSaved : null;
      const r = await window.app.post("/api/reply-coach", {
        comment,
        paragraphs: picked?.paragraphs || [],
        risks: saved?.risks || [],
      });
      render(result, r, saved);
    } catch (e) {
      result.textContent = "";
      result.appendChild(el("p", "rc2-error", "没成功：" + (e?.message || "请稍后重试")));
      const retry = el("button", "rc2-close", "再试一次");
      retry.type = "button";
      retry.addEventListener("click", () => submit.click());
      result.appendChild(retry);
    } finally {
      submit.disabled = false;
      submit.textContent = "帮我看看怎么回";
    }
  });

  ta.focus();
}

function render(resultBox, data, saved) {
  resultBox.textContent = "";

  if (data.advice?.verdict) {
    const block0 = el("div", "rc2-block");
    block0.appendChild(el("p", "rc2-label", "先给你一句判断"));
    const p = el("p");
    p.append(el("span", "rc2-verdict", data.advice.verdict));
    if (data.advice.reason) p.append(document.createTextNode(data.advice.reason));
    block0.appendChild(p);
    resultBox.appendChild(block0);
  }

  const block1 = el("div", "rc2-block");
  block1.appendChild(el("p", "rc2-label", "对方真正在意的"));
  block1.appendChild(el("p", "", data.meaning || ""));
  resultBox.appendChild(block1);

  const block2 = el("div", "rc2-block");
  block2.appendChild(el("p", "rc2-label", "这条更像哪类读者"));
  block2.appendChild(el("p", "", data.readerType || "路人"));
  const predicted = Array.isArray(saved?.comments) ? saved.comments.map((c) => c.role) : [];
  if (predicted.length) {
    const hit = predicted.includes(data.readerType);
    block2.appendChild(el("p", "rc2-tip", hit
      ? `和你彩排时担心的「${data.readerType}」是同一类，说明彩排那条评论不是白担心。`
      : `你彩排时预判的读者是：${predicted.join("、")}；这条不在其中，可能是个新角度。`));
  }
  resultBox.appendChild(block2);

  const block3 = el("div", "rc2-block");
  block3.appendChild(el("p", "rc2-label", "3 种不同力度的回法（点一下复制）"));
  for (const reply of data.replies || []) {
    const card = el("div", "rc2-reply");
    card.appendChild(el("span", "rc2-style", reply.style));
    card.appendChild(el("span", "", reply.text));
    card.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(reply.text);
        window.app?.toast?.("已复制「" + reply.style + "」");
      } catch {
        window.app?.toast?.("复制失败，请手动选中");
      }
    });
    block3.appendChild(card);
  }
  block3.appendChild(el("p", "rc2-tip", "回不回、怎么回都由你决定。目标是别被带节奏，不是吵赢。"));
  resultBox.appendChild(block3);
}

function boot() {
  const entry = $("reply-coach-entry");
  const panel = $("reply-coach-panel");
  if (!entry || !panel) return;
  entry.hidden = false;
  const desc = $("reply-coach-desc");
  if (desc) desc.hidden = false;
  panel.addEventListener("click", (e) => { if (e.target === panel) panel.hidden = true; });
  entry.addEventListener("click", openPanel);
}

boot();
