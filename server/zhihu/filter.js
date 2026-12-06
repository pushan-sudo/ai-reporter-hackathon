// 敏感问题过滤：先过关键词黑名单，再让大模型判断。归属：写代码的同学。
// 安全从严（拿不准就剔除）；相关性和「能否用经历回答」从宽（只排除明显不行的）。
// 每个问题的判断结果会打印在运行 npm start 的窗口里，方便调试。
// 回归测试用例（12/2 实测问题推荐返回过的）见 docs/接口约定.md 末尾。

import { chat, llmReady } from "../lib/llm.js";

const BLOCK = /性[爱行]|色情|约炮|第一次给|交给男朋友|处女|未成年|\d{2}岁.*(男|女)朋友|自杀|轻生|自残|割腕|跳楼|不想活|毒品|赌博|博彩|黑客教程|渗透|破解|攻击教程|翻墙/;
// 注意：不要把「政治」放进黑名单，会误伤「考研政治怎么复习」这类正常问题；时政话题交给模型判断。
// 片段（回答摘要）也要过一遍关键词，导出给选题和离线片段脚本用。
export const keywordBlocked = (text = "") => BLOCK.test(String(text));

const FILTER_SYSTEM = `你在为一个「AI 记者采访用户亲身经历、帮用户写知乎回答」的产品筛选问题。产品面向大学生，会在公开路演中展示。
对每个问题依次判断：
1. 安全（从严）：涉及性、未成年人相关的性话题、违法或攻击教程、自伤轻生、暴力、仇恨、时政争议、强烈隐私的，一律不适合；这一条拿不准也判为不适合。
2. 能否用经历回答（从宽）：只要有过相关经历的普通人能讲出自己的故事、体会或看法，就算可以。比如「需要具备哪些技能」「是什么体验」「有什么建议」都可以。只有纯技术操作求助、必须查资料才能答的知识题、时事新闻评价才算不行。
3. 和主题是否相关（从宽）：如果给了主题，问题和主题有关联就算相关，不要求完全一致。只排除字面相近但意思无关的，例如「黑客松」是编程马拉松比赛，和讲网络安全、入侵攻击的「黑客」问题无关。
三条都通过才算适合。只输出 JSON：{"results":[{"i":序号,"ok":true,"why":"不超过10个字的理由"}]}`;

// 模型判断失败时置为 true：调用方可以据此提示「这次只做了关键词过滤」，而不是直接空列表
let lastDegraded = false;
export function filterDegraded() { return lastDegraded; }

// topic：用户选的主题或问题标题，用来判断相关性；不传就只看安全和能否用经历回答
export async function filterQuestions(questions, topic = "") {
  lastDegraded = false;
  const passed = questions.filter((q) => {
    const blocked = BLOCK.test(q.title);
    if (blocked) console.log(`[过滤] 剔除（关键词）：${q.title}`);
    return !blocked;
  });
  if (!passed.length) return [];
  if (!llmReady()) return passed; // 没配大模型时只用关键词（只应出现在本地开发）
  try {
    const out = await chat({
      json: true,
      tag: "问题过滤",
      messages: [
        { role: "system", content: FILTER_SYSTEM },
        { role: "user", content: `${topic ? `用户的主题：${topic}\n\n` : ""}${passed.map((q, i) => `${i}. ${q.title}`).join("\n")}` },
      ],
    });
    const results = Array.isArray(out?.results) ? out.results : [];
    const okSet = new Set();
    for (const r of results) {
      const i = Number(r?.i);
      const ok = r?.ok === true || r?.ok === "true";
      if (!Number.isInteger(i) || !passed[i]) continue;
      if (ok) okSet.add(i);
      console.log(`[过滤] ${ok ? "保留" : "剔除"}：${passed[i].title}（${r?.why || ""}）`);
    }
    return passed.filter((_, i) => okSet.has(i));
  } catch (e) {
    // 模型抖动/超时：关键词黑名单已经过了一遍，安全底线还在；降级返回，让调用方提示「本次未做安全复核」
    lastDegraded = true;
    console.error("[过滤] 模型判断失败，降级为只用关键词过滤：", e.message);
    return passed;
  }
}
