// 评论区彩排（第二层 · F6）。归属：写代码的同学甲。
// 流程：成稿完成（air:draft-ready）→ 显示「发布前先彩排一下」→ 调 /api/rehearsal
//      → 面板里出 5 类读者的评论 + 风险句列表 → 点风险句跳到稿子对应位置。
// 原则：评论只是模拟读者，风险句的改法只提示「该补什么经历」，绝不替用户改写或编内容。

const $ = (id) => document.getElementById(id);
const STORE = "air.rehearsal";
const ROLE_ORDER = ["同路人", "过来人", "不同看法的人", "较真的人"];

// 只插入一次样式：面板和风险标注的观感由这个功能自己负责，不动 style.css
function ensureStyle() {
  if ($("rehearsal-style")) return;
  const css = document.createElement("style");
  css.id = "rehearsal-style";
  css.textContent = `
/* 面板外壳交给 style.css（界面同学已经给 #rehearsal-panel 定了样式），这里只管内容排版 */
.rc-head { font-size: 15px; margin: 0 0 8px; }
.rc-head + .rc-head, .rc-risk-block { margin-top: 14px; }
#rehearsal-panel ul, #rehearsal-panel ol { padding-left: 18px; margin: 0; }
.rc-comment { margin-bottom: 10px; }
.rc-role { font-weight: 600; margin-right: 6px; }
.rc-role-同路人 { color: #1677ff; }
.rc-role-过来人 { color: #531dab; }
.rc-role-较真的人 { color: #d4380d; }
.rc-role-不同看法的人 { color: #b45309; }
.rc-target { display: block; color: var(--muted, #646a73); font-size: 12px; margin-top: 2px; }
.rc-risk-item { cursor: pointer; margin-bottom: 8px; color: var(--primary, #1772f6); }
.rc-risk-item .rc-why { display: block; color: var(--muted, #646a73); font-size: 12px; }
.rc-ask { margin-top: 6px; font-size: 12px; padding: 4px 10px; min-height: auto; }
.rc-tip { color: var(--muted, #646a73); font-size: 12px; margin: 10px 0 0; }
.rc-error { color: #cf1322; }
#draft mark.rc-risk { background: #fff1f0; border-bottom: 1px dashed #ff7875; cursor: help; }
#draft .para.rc-risk-para { border-left: 3px solid #ff7875; padding-left: 8px; }
.rc-flash { animation: rc-flash 0.9s ease 2; }
@keyframes rc-flash { from { background: #ffe58f; } to { background: transparent; } }
@media (prefers-reduced-motion: reduce) { .rc-flash { animation: none; } }
`;
  document.head.appendChild(css);
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function currentSession() {
  try { return window.app?.getSession?.() || null; } catch { return null; }
}

function draftSignature(draft) {
  return (draft?.paragraphs || []).map((p) => String(p?.text || "").trim()).join("\n||\n");
}

function savedFor(session) {
  try {
    const s = JSON.parse(localStorage.getItem(STORE));
    if (!s || !session?.draft) return null;
    const same = s.question === session.question?.title && s.sig === draftSignature(session.draft);
    return same ? s : null;
  } catch { return null; }
}

function clearRisks() {
  for (const m of document.querySelectorAll("#draft mark.rc-risk")) {
    const text = m.textContent;
    m.replaceWith(document.createTextNode(text));
  }
  for (const p of document.querySelectorAll("#draft .para")) p.classList.remove("rc-risk-para");
  document.querySelectorAll("#draft .para").forEach((p) => p.normalize());
}

// 把风险句在稿子里标出来；找不到原句（用户改过稿）就整段加左侧红条
function markRisks(risks) {
  clearRisks();
  risks.forEach((risk, i) => {
    const para = document.querySelector(`#draft .para[data-index="${risk.p}"]`);
    if (!para) return;
    const text = para.querySelector(".para-text");
    if (!text) return;
    let marked = false;
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(risk.sentence);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + risk.sentence.length);
      const mark = document.createElement("mark");
      mark.className = "rc-risk";
      mark.dataset.risk = String(i);
      mark.title = risk.suggestion || "这一句可能被挑刺，建议补充经历";
      range.surroundContents(mark);
      marked = true;
      break;
    }
    if (!marked) para.classList.add("rc-risk-para");
  });
}

function jumpToRisk(i) {
  const mark = document.querySelector(`#draft mark.rc-risk[data-risk="${i}"]`);
  const target = mark || document.querySelector(`#draft .para.rc-risk-para`);
  if (!target) return;
  target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  target.classList.remove("rc-flash");
  void target.offsetWidth; // 重新触发动画
  target.classList.add("rc-flash");
  setTimeout(() => target.classList.remove("rc-flash"), 2200);
}

function render(result, session, prev) {
  ensureStyle();
  const panel = $("rehearsal-panel");
  panel.textContent = "";
  panel.hidden = false;

  const comments = [...(result.comments || [])].sort(
    (a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)
  );

  panel.appendChild(el("p", "rc-head", "4 类知乎读者会这样看你的稿子"));
  const ul = el("ul");
  for (const c of comments) {
    const li = el("li", "rc-comment");
    li.appendChild(el("span", "rc-role rc-role-" + c.role, c.role));
    li.appendChild(el("span", "rc-text", c.text));
    if (c.target) li.appendChild(el("span", "rc-target", "针对：" + c.target));
    ul.appendChild(li);
  }
  panel.appendChild(ul);

  const risks = result.risks || [];
  const block = el("div", "rc-risk-block");
  block.appendChild(el("p", "rc-head", risks.length ? "最容易被挑刺的地方（点一下定位）" : "这次没看出明显的风险句"));
  if (risks.length) {
    const ol = el("ol", "rc-risk-list");
    // 主力把「补问」入口暴露成 window.app.ask 之后，这里才会出现「回应这条」；
    // 没暴露时不渲染，避免出现点了没反应的按钮。
    const ask = typeof window.app?.ask === "function" ? window.app.ask : null;
    risks.forEach((r, i) => {
      const li = el("li", "rc-risk-item", `第 ${r.p + 1} 段：「${r.sentence}」`);
      if (r.suggestion) li.appendChild(el("span", "rc-why", "建议：" + r.suggestion));
      li.addEventListener("click", () => jumpToRisk(i));
      if (ask) {
        const btn = el("button", "rc-ask secondary", "回应这条");
        btn.type = "button";
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          ask({
            p: r.p,
            sentence: r.sentence,
            suggestion: r.suggestion,
            ask: `彩排时读者挑了这句「${r.sentence}」。当时的真实情况是怎样的？`,
            source: "rehearsal",
          });
        });
        li.appendChild(btn);
      }
      ol.appendChild(li);
    });
    block.appendChild(ol);
  }
  panel.appendChild(block);
  // 第二次彩排时告诉用户风险句是变多还是变少（改了稿子才比得出来）
  if (prev && Array.isArray(prev.risks) && prev.risks.length !== risks.length) {
    const diff = risks.length - prev.risks.length;
    panel.appendChild(el("p", "rc-tip", diff < 0
      ? `上次彩排是 ${prev.risks.length} 处风险，这次 ${risks.length} 处，少了 ${-diff} 处。`
      : `上次彩排是 ${prev.risks.length} 处风险，这次 ${risks.length} 处，多了 ${diff} 处，可以再看看新出现的这几句。`));
  }
  panel.appendChild(el("p", "rc-tip", "这些评论是模拟读者写的，不是真实评论；改法只提示该补什么经历，稿子里的原话不会被改动。"));

  markRisks(risks);
  document.dispatchEvent(new CustomEvent("air:rehearsal-ready", { detail: result }));
  panel.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

function showLoading() {
  ensureStyle();
  const panel = $("rehearsal-panel");
  panel.textContent = "";
  panel.hidden = false;
  panel.appendChild(el("p", "rc-head", "正在请 4 类知乎读者读你的稿子…"));
  panel.appendChild(el("p", "rc-tip", "大概需要几秒钟。"));
}

function showError(msg) {
  ensureStyle();
  const panel = $("rehearsal-panel");
  panel.textContent = "";
  panel.hidden = false;
  panel.appendChild(el("p", "rc-head rc-error", "彩排没成功：" + (msg || "请稍后重试")));
  const btn = el("button", "secondary rc-again", "重试");
  btn.type = "button";
  btn.addEventListener("click", run);
  panel.appendChild(btn);
}

let running = false;
async function run() {
  if (running) return;
  const session = currentSession();
  const draft = session?.draft;
  if (!draft?.paragraphs?.length) {
    window.app?.toast?.("还没有成稿，先点「够了，帮我成稿」");
    return;
  }

  running = true;
  const btn = $("btn-rehearsal");
  const prev = savedFor(session); // 上一轮的彩排结果，用来对比风险句多了还是少了
  btn.disabled = true;
  btn.textContent = "彩排中…";
  showLoading();
  window.avatar?.setState?.("thinking");

  try {
    const result = await window.app.post("/api/rehearsal", {
      question: session.question?.title || "",
      paragraphs: draft.paragraphs.map((p) => ({ text: p.text })),
      // 把采访里已经说过的原话一起传过去，评论就不会再问已经答过的事
      turns: (session.turns || []).filter((t) => !t.skipped).slice(-8).map((t) => ({ q: t.q, a: t.a })),
    });
    const saved = {
      at: new Date().toISOString(),
      question: session.question?.title || "",
      sig: draftSignature(draft),
      paraCount: draft.paragraphs.length,
      comments: result.comments || [],
      risks: result.risks || [],
    };
    try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* 存储满了就跳过 */ }
    render(saved, session, prev);
    window.avatar?.setState?.("done");
    window.app?.toast?.("彩排完成，看看读者会怎么说");
  } catch (e) {
    showError(e?.message);
    window.avatar?.setState?.("error");
  } finally {
    running = false;
    btn.disabled = false;
    btn.textContent = "再彩排一次";
    if (!btn.dataset.bound) btn.dataset.bound = "1";
  }
}

function boot() {
  const btn = $("btn-rehearsal");
  const panel = $("rehearsal-panel");
  if (!btn || !panel) return;

  btn.addEventListener("click", run);

  // 每次成稿完成：显示按钮，清掉上一份稿子的彩排结果和标注
  document.addEventListener("air:draft-ready", (e) => {
    const session = e.detail || currentSession();
    clearRisks();
    $("rehearsal-panel").hidden = true;
    $("rehearsal-panel").textContent = "";
    try { localStorage.removeItem(STORE); } catch { /* 忽略 */ }
    const hasDraft = Boolean(session?.draft?.paragraphs?.length);
    btn.hidden = !hasDraft;
    const desc = $("rehearsal-desc");
    if (desc) desc.hidden = !hasDraft;
    btn.textContent = "发布前先彩排一下";
  });

  // 开始新的采访：把彩排收起来
  document.addEventListener("air:interview-start", () => {
    clearRisks();
    panel.hidden = true;
    panel.textContent = "";
  });

  // 刷新后回到上次的稿子：按钮要出来，上次的彩排结果也恢复
  const session = currentSession();
  if (session?.draft?.paragraphs?.length) {
    btn.hidden = false;
    const desc = $("rehearsal-desc");
    if (desc) desc.hidden = false;
    const saved = savedFor(session);
    if (saved) {
      render(saved, session);
      btn.textContent = "再彩排一次";
    }
  }
}

boot();
