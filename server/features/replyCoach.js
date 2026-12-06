// 回复前三秒（第三层 · F10）。归属：写代码的同学甲。
// 接口：POST /api/reply-coach { comment, paragraphs, risks } → { advice, meaning, readerType, replies }
// 目标不是帮用户吵赢，而是让他冷静、体面地回应；按具体评论动态给出 3 种拉开差距的回法。

import { Router } from "express";
import { wrap, Errors } from "../lib/errors.js";
import { chat } from "../lib/llm.js";

const router = Router();

const READER_TYPES = ["同路人", "过来人", "不同看法的人", "较真的人"];
const VERDICTS = ["建议别回", "简短澄清一句就行", "值得认真回"];

const SYSTEM = `你在帮一个知乎答主处理一条刺耳的评论。目标不是帮他吵赢，而是让他冷静、体面地回应。

要做四件事：
1. advice：先给一个明确判断（verdict 只能选「建议别回」「简短澄清一句就行」「值得认真回」之一），并用一句大白话（reason，不超过 40 字）说清为什么（例如「对方只是发泄情绪，回了只会陷入自证」或「对方语气冲但确实点出了细节缺口，补一句会更有说服力」）。
2. meaning：用一两句话剥离情绪，说明对方真正在说什么、在意什么，不要给人贴标签，不要复述脏话。
3. readerType：判断这条评论更像哪类读者，只能从「同路人、过来人、不同看法的人、较真的人」里选一个：
   - 揪住措辞、漏洞、逻辑矛盾，或带嘲讽挖苦语气的 → 较真的人；
   - 站在对立立场或持相反观点反驳你的 → 不同看法的人；
   - 用自己走过的路对照、质疑你的做法或泼冷水的 → 过来人；
   - 正在同样处境里、情绪共鸣但可能误会了你意思的 → 同路人。
4. replies：根据这条评论的具体情况，动态设计 3 种真正拉开风格差距的回法（不要每次都用同一套刻板模板！）。
   每种回法包含 style（2–6 个字的风格名，由你按场景自选，例如「轻松化解」「幽默接住」「就事论事」「大方补细节」「礼貌收尾」「直接不回」等，3 个风格名不能重复）和 text（具体回复文案，不超过 80 字，像真人说话，不要像客服或 HR 套话）：
   - 3 种回法要覆盖不同用力程度（例如：一个偏轻松/四两拨千斤，一个偏实在澄清/交代边界，一个偏体面收口或直接不回）；
   - 如果是「直接不回」，text 里简短写明为什么不回（以及可选的一句极短收尾）。

硬性要求：不许人身攻击、不许阴阳怪气、不许煽动对立、不许编造答主没说过的事实。
只输出 JSON，不要别的字：
{"advice":{"verdict":"简短澄清一句就行","reason":"…"},"meaning":"…","readerType":"较真的人","replies":[{"style":"轻松化解","text":"…"},{"style":"就事论事","text":"…"},{"style":"礼貌收尾","text":"…"}]}`;

function readBody(body) {
  const comment = String(body?.comment || "").trim().slice(0, 1000);
  if (!comment) throw Errors.badInput("先把想回的评论粘贴进来");
  const paragraphs = (Array.isArray(body?.paragraphs) ? body.paragraphs : [])
    .slice(0, 20)
    .map((p) => String(typeof p === "string" ? p : p?.text || "").slice(0, 1200))
    .filter((t) => t.trim());
  const risks = (Array.isArray(body?.risks) ? body.risks : [])
    .slice(0, 5)
    .map((r) => ({ sentence: String(r?.sentence || "").slice(0, 200), suggestion: String(r?.suggestion || "").slice(0, 200) }))
    .filter((r) => r.sentence);
  return { comment, paragraphs, risks };
}

// POST /api/reply-coach
router.post("/reply-coach", wrap(async (req, res) => {
  const { comment, paragraphs, risks } = readBody(req.body);

  const context = [];
  if (paragraphs.length) context.push(`稿子（节选）：\n${paragraphs.map((t, i) => `${i + 1}. ${t}`).join("\n")}`);
  if (risks.length) context.push(`发布前彩排时担心被挑刺的句子：\n${risks.map((r) => `- ${r.sentence}`).join("\n")}`);

  const base = [
    { role: "system", content: SYSTEM },
    { role: "user", content: `${context.length ? context.join("\n\n") + "\n\n" : ""}收到的评论：\n${comment}` },
  ];

  let parsed = null;
  for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
    const messages = attempt === 0
      ? base
      : [...base, { role: "user", content: "上一次格式不完整。请严格输出 advice、meaning、readerType 和 3 条风格各不相同的 replies，只输出 JSON。" }];
    const out = await chat({ json: true, tag: "回复前三秒", messages });
    parsed = normalize(out);
  }
  if (!parsed) throw Errors.llmFormat();

  res.json(parsed);
}));

function normalize(out) {
  const meaning = String(out?.meaning || "").trim();
  const readerType = READER_TYPES.includes(out?.readerType) ? out.readerType : "较真的人";
  const rawVerdict = String(out?.advice?.verdict || "").trim();
  const verdict = VERDICTS.includes(rawVerdict) ? rawVerdict : "简短澄清一句就行";
  const reason = String(out?.advice?.reason || "").trim().slice(0, 120);
  const seen = new Set();
  const replies = [];
  for (const r of Array.isArray(out?.replies) ? out.replies : []) {
    const style = String(r?.style || "").trim().slice(0, 12);
    const text = String(r?.text || "").trim().slice(0, 300);
    if (!style || !text || seen.has(style)) continue;
    seen.add(style);
    replies.push({ style, text });
    if (replies.length === 3) break;
  }
  if (!meaning || replies.length < 2) return null;
  return { advice: { verdict, reason }, meaning, readerType, replies };
}

export default router;
