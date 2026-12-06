// 首页三种开始方式（按主题找问题 / 已经有想答的问题 / 没有具体问题？）的标签切换。归属：主力（12/5 首页改版）。
// 只管显示哪一块，按钮和输入框的功能还是 app.js、material.js 原来那一套。
// 记住上次停在哪一块（只在这次打开的浏览器标签里记），刷新后还停在那。

const KEY = "air.homeTab";
const tabs = [...document.querySelectorAll('#screen-home [role="tab"]')];
const paneOf = (tab) => document.getElementById(tab.getAttribute("aria-controls"));

function select(tab, focus = false, quiet = false) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const pane = paneOf(t);
    if (pane) pane.hidden = !on;
  }
  try { sessionStorage.setItem(KEY, tab.id); } catch { /* 忽略 */ }
  if (focus) tab.focus();
  // 切到「已经有想答的问题」时，光标直接放进输入框
  if (tab.id === "home-tab-paste" && !focus && !quiet) document.getElementById("paste-input")?.focus({ preventScroll: true });
}

if (tabs.length) {
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab));
    // 键盘：左右方向键切换标签，Home / End 到第一个 / 最后一个
    tab.addEventListener("keydown", (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length], true);
    });
  });
  let saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch { /* 忽略 */ }
  const start = tabs.find((t) => t.id === saved);
  if (start) select(start, false, true);
}
