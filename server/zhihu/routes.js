// 知乎相关接口。归属：写代码的同学。接口格式见 docs/接口约定.md。

import { Router } from "express";
import { wrap, Errors } from "../lib/errors.js";
import { presetSummary, questionsForTopic } from "./questions.js";
import { othersForQuestion, pickOthers } from "./others.js";

const router = Router();

// GET /api/presets → 预设主题及每个主题的问题数
router.get("/presets", (req, res) => res.json(presetSummary()));

// POST /api/questions {topic?, keywords?} → { questions, notice, matchedTopic, source, quota }
router.post("/questions", wrap(async (req, res) => {
  const topic = String(req.body?.topic || "").trim();
  const keywords = Array.isArray(req.body?.keywords) ? req.body.keywords : [];
  if (!topic && !keywords.length) throw Errors.badInput("请先输入或选择一个主题");
  res.json(await questionsForTopic(topic, keywords));
}));

// POST /api/others {title, url, snippets?, angle?} → { answers, summary }
// 12/4 主力改：题库片段一起传来，和问题下的回答一起分类别，同一类只展示 1 条；用户点的那段（angle）不展示
router.post("/others", wrap(async (req, res) => {
  const title = String(req.body?.title || "").trim();
  const url = String(req.body?.url || "").trim();
  const questionUrl = /zhihu\.com\/question\/\d+/.test(url) ? url : "";
  // 只贴了链接、没标题时也允许：有链接就能取「这个问题下的回答」
  if (!title && !questionUrl) throw Errors.badInput("缺少问题标题");
  const snippets = (Array.isArray(req.body?.snippets) ? req.body.snippets : []).slice(0, 6)
    .map((x) => ({ text: String(x?.text || "").slice(0, 600), author: String(x?.author || "").slice(0, 40), outcome: String(x?.outcome || "").slice(0, 20), url: String(x?.url || "").slice(0, 300), key: String(x?.key || "").slice(0, 120) }));
  const angle = String(req.body?.angle || "").slice(0, 600);
  const o = await othersForQuestion(title || "这个问题", questionUrl, snippets);
  res.json({ answers: pickOthers(o.answers, { exclude: angle }), summary: o.summary });
}));

export default router;
