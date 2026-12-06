// 「没有具体问题？」弹层的基础样式和安全文本节点工具。
const $ = (id) => document.getElementById(id);

export function ensureStyles() {
  if ($("material-style")) return;
  const style = document.createElement("style");
  style.id = "material-style";
  style.textContent = `
.material-messages { display: grid; gap: 8px; margin: 12px 0; }
.material-story { padding: 12px 0; border-top: 1px solid var(--line, #dededb); }
.material-story-title { margin: 0 0 6px; font-weight: 650; }
#more-panel .panel-box > textarea { margin: 8px 0; }
`;
  document.head.appendChild(style);
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
