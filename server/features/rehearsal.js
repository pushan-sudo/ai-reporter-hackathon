// 评论区彩排（第二层）。归属：写代码的同学甲。
// 接口：POST /api/rehearsal { question, paragraphs:[{text}] } → { comments, risks }
// 5 类读者各一条评论 + 最容易被挑刺的句子和改法建议。改法只提示「该补什么经历」，不替用户编内容。

import { Router } from "express";
import { wrap, Errors } from "../lib/errors.js";
import { chat } from "../lib/llm.js";

const router = Router();

const ROLES = ["同路人", "过来人", "不同看法的人", "较真的人"];

const SYSTEM = `你在帮一个用户做「发布前彩排」：他写好了一篇知乎回答，你要扮演 4 类这道题下真的会来看的知乎读者，各写一条真实自然的评论，并帮他提前发现稿子里的盲区和硬伤。

只写 4 条评论，同路人、过来人、不同看法的人、较真的人各一条，不能重复角色、不能多写也不能少写。
每条 1–2 句，必须针对稿子里的具体内容（点到具体说法），不要空泛套话；**不要把 4 条全写成问句**（整组最多 1–2 条带提问），采用「半句常见处境 + 落回稿子具体痛点/盲区」的写法（不要编造具体到像传奇故事的虚构细节，只带这类人最典型的常见处境）：
- 同路人（共鸣 + 最想补的画面）：先用半句常见处境产生共鸣（例如「我平时也……」「我也一样，……」），再点出稿子里哪一处如果能补一个具体事例或画面会更有代入感。
- 过来人（经历对照 + 深度提醒）：先用半句同类走过来的常见处境做对照（例如「我以前也……，后来发现……」），再点出稿子里还没讲透的关键一层或容易踩的坑。
- 不同看法的人（反方压力测试）：先用半句另一侧的常见视角开场（例如「我倒习惯……」「换个角度看……」），再温和直接地点出稿子里最容易被反方反驳的片面处或边界，帮作者提前防住对立面。
- 较真的人（抓真硬伤）：专盯「文不对题/偏离原题」「只有泛泛感想缺少具体事例」「说得太满（基本都、从来、一定、所有人、每天、每次、绝对、肯定）」「前后说法对不上」这四类真正影响可信度的硬伤；对热梗/缩写不太熟时也可以提一句确认意思。不要硬造矛盾，两条说法能同时成立时不许说它们冲突。

重要：
- 这是个人经历回答，不要求「对每个人都成立」，不要问「依据是什么」「怎么衡量」「能不能给个标准」；
- 不要催用户写成干货攻略，重点是帮他看清「哪里偏题、哪里太虚缺事例、哪里说太满容易被反驳」；
- 模拟读者只带半句常见处境，绝对不要编造具体地名、年份或狗血经历，也不要把没发生过的事安到作者头上。

风险句（risks）：从稿子里原样摘抄 1–3 句最容易被读者挑刺、质疑或觉得空泛的句子（包括：说得太满的词、明显偏离题目的说法、只有结论/愿望却没有具体事例支撑的句子、前后衔接跳跃处）。如果整篇确实扎实具体无明显漏洞，才返回空数组。
每条风险句给一句具体可落地的改法建议（suggestion），只能建议「补什么具体经历、事例或边界」，绝对不能替用户编内容、不能给出编造好的改写文本。

只输出 JSON，不要别的字，comments 必须正好 4 条且 role 各不相同：
{"comments":[
 {"role":"同路人","text":"评论内容","target":"针对的稿中说法"},
 {"role":"过来人","text":"评论内容","target":"针对的稿中说法"},
 {"role":"不同看法的人","text":"评论内容","target":"针对的稿中说法"},
 {"role":"较真的人","text":"评论内容","target":"针对的稿中说法"}
],"risks":[{"p":段落序号,"sentence":"稿子里的原句","suggestion":"建议补充什么"}]}
段落序号从 1 开始，对应下面给出的段落编号。`;

function readBody(body) {
  const question = String(body?.question || "").trim().slice(0, 200);
  const paragraphs = (Array.isArray(body?.paragraphs) ? body.paragraphs : [])
    .slice(0, 30)
    .map((p) => String(typeof p === "string" ? p : p?.text || "").slice(0, 2000))
    .filter((t) => t.trim());
  // 采访原话：避免评论去问用户其实已经答过的事
  const turns = (Array.isArray(body?.turns) ? body.turns : [])
    .slice(-8)
    .map((t) => {
      const q = String(t?.q || "").trim().slice(0, 120);
      const a = String(t?.a || "").trim().slice(0, 300);
      return q && a ? `问：${q}\n答：${a}` : "";
    })
    .filter(Boolean);
  if (!question) throw Errors.badInput("缺少问题标题");
  if (!paragraphs.length) throw Errors.badInput("还没有稿子，没法彩排");
  return { question, paragraphs, turns };
}

// POST /api/rehearsal
router.post("/rehearsal", wrap(async (req, res) => {
  const { question, paragraphs, turns } = readBody(req.body);
  const numbered = paragraphs.map((t, i) => `${i + 1}. ${t}`).join("\n\n");
  const said = turns.length ? `\n\n用户在采访里已经说过的（别再问这些）：\n${turns.join("\n\n")}` : "";

  const out = await chat({
    json: true,
    tag: "评论区彩排",
    temperature: 0.3,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `问题：${question}\n\n稿子（按段落编号）：\n${numbered}${said}` },
    ],
  });

  // 模型有时会重复角色或漏掉某一类：同一角色只留第一条，再按固定顺序排好
  const byRole = new Map();
  for (const c of Array.isArray(out?.comments) ? out.comments : []) {
    if (!c || !ROLES.includes(c.role) || !String(c.text || "").trim()) continue;
    if (byRole.has(c.role)) continue;
    byRole.set(c.role, { role: c.role, text: String(c.text).trim(), target: String(c.target || "").trim() });
  }
  const comments = ROLES.filter((r) => byRole.has(r)).map((r) => byRole.get(r));
  // 5 类读者缺得太多说明模型没按格式来，交给前端提示重试
  if (comments.length < 3) throw Errors.llmFormat();

  const risks = (Array.isArray(out?.risks) ? out.risks : [])
    .filter((r) => Number.isInteger(r?.p) && r.p >= 1 && r.p <= paragraphs.length && String(r.sentence || "").trim())
    .slice(0, 3)
    .map((r) => ({
      p: r.p - 1, // 对外统一用 0 开始，和 /api/verify 的 issues.p 一致
      sentence: String(r.sentence).trim().slice(0, 300),
      suggestion: String(r.suggestion || "").trim().slice(0, 300),
    }));

  res.json({ comments, risks });
}));

export default router;
