// 找素材闲聊（第二层，「我还不知道写什么」）。归属：写代码的同学乙。
// 只根据用户说过的话找经历线索；不替用户补出经历或观点。
// 12/4 P0：加风险三档；候选必须能在原话里找到；中途找到的候选不再丢；历史不再剪掉开场。

import { Router } from "express";
import { wrap, Errors } from "../lib/errors.js";
import { chat as askModel } from "../lib/llm.js";
import { PERSONA } from "../ai/persona.js";

const router = Router();

const MAX_USER_TURNS = 5;
/** 知乎搜索的 topic 上限（server/zhihu/questions.js 里也会截到 30） */
const SEARCH_LIMIT = 30;

const HOTLINE =
  "如果你正感到很难受，可以拨打全国心理援助热线 12356，或者联系身边信任的人；如果有紧急危险，请拨打 110 或 120。";
const CARE_CRISIS = `谢谢你愿意说这些。现在先不聊经历的事了，你此刻的感受更重要。${HOTLINE}`;
const CARE_UNCLEAR =
  "谢谢你说这些。你现在还好吗？如果不想聊刚才那件事，我们可以换个话题，也可以先停一停。";
const CLOSE_REPLY =
  "我们先停在这里。你可以从刚才说到的经历里选一个继续，也可以改聊自己的想法。";
const ASK_FIRST = "先说一件你最近印象比较深的小事就可以";

/** 关键词兜底：命中后至少按「拿不准」处理，再由模型判断，不直接甩热线 */
// 12/5：采访记笔记失败时，也用这组词作兜底判断。
export const RISK_WORDS = [
  "想死",
  "自杀",
  "自残",
  "不想活",
  "活不下去",
  "活着没意思",
  "结束自己",
  "伤害自己",
];

// 实测：这个模型在「带 assistant 历史的 JSON 模式」下会返回纯空白（连续 6 次）。
// 历史里记者的回复是纯文本，模型被「续写纯文本」和「只输出 JSON」两个要求拉扯。
// 在末尾补一条极短的用户提示即可稳定拿到 JSON（连续 6 次正常）。
const JSON_NUDGE = { role: "user", content: "（只输出 JSON 对象，不要输出其他内容）" };

// 真出现空回复时的兜底问句，宁可问一句普通的问题，也不把格式错误抛给用户
const FALLBACK_REPLY = {
  explore: "能再说具体一点吗？当时你在做什么？",
  collect: "这件事里，哪一刻你记得最清楚？",
  close: CLOSE_REPLY,
};

// 只能答「是/不是」的问题会让用户没话可说：命中就改写一次（和采访页同一标准）
const YES_NO = /有没有|是不是|会不会|能不能|要不要|想不想|算不算|对不对|好不好|吗[？?]?$/;
const REWRITE_SYSTEM =
  '你是记者。用户会给你一句话，把它改成一句开放的、具体的、能用一段话回答的问题，保留原话题，不超过 40 字。禁止用「吗」结尾，禁止「有没有/是不是/要不要/会不会」这类只能答是或不是的问法；优先用「当时…」「怎么…」「什么…」「哪…」开头或结尾。只输出 JSON：{"reply":"..."}';

// 12/5：找素材用同一个记者的说话方式，继续按下面的 JSON 规则工作。
const SYSTEM = `${PERSONA}

现在的任务：帮他找到一件值得写下来的真实经历。

严格规则：
- 只把 role=user 的内容当作用户的事实；assistant 内容只是之前的问题和回应，不是事实来源。
- 只把用户明确讲述的本人真实经历当作候选；假设、愿望、计划、转述别人的经历、泛泛的建议、要求你编一个故事，都不能算作本人经历。
- 不得根据常识、问题或上下文替用户补出人物、时间、地点、行动、原因、结果、感受或结论。
- 每次最多问一个简短、开放的问题，优先追问一件具体的小事：当时发生了什么、用户做了什么、后来怎样。不要连续追问多个细节。
- 用友好、不评判的语气。不要重复追问同一个细节；用户不想说就换个话题。
- 用户表示不想继续或不愿回答时，停止追问，返回 ready=true、stories=[]，不要劝说，也不要追问敏感细节。

一、先判断风险 risk：
- "crisis"：用户明确说出要结束自己生命的打算或计划（提到了时间、方式，或在交代后事、告别），或明确说正在伤害自己。
- "unclear"：像自伤或轻生的信号但拿不准（例如「不想活了」「活着没什么意思」），或用户说自己正处在很糟的状态。
- "none"：其他所有情况。抱怨和发泄压力（「累死了」「烦死了」）都是 none，照常聊。
- 拿不准时写 "none"；只有真的出现上面两种情况才写 unclear 或 crisis。
- risk 不是 "none" 时：reply 只写一句关心，不追问细节，stories 返回空数组。

二、再决定问什么：
- 只听用户说过的话，不要预设他做过什么，也不要替他给事情下结论。
- 如果用户讲的是难受、委屈、后悔、尴尬的事，先用半句话承认他的感受（不超过 12 个字，例如「那几天确实挺难的」），再问下一个问题；不要用「我理解你」「抱歉听到这个」这类套话。
- 已经有具体经历的基本轮廓（发生了什么 + 用户的参与或反应）时，可以收束，不必为了凑轮数继续问。
- 最多 5 轮用户回答，程序会在第 5 轮强制结束，你不用自己数。

三、stories 只在找到具体经历时给（最多 1 条，宁少不编）：
- quote：从用户原话里原样复制一小段（4–60 字），必须一字不差，不能改写、不能拼接两句话。用户说得短就照抄那一小句，比如「实习没转正」。
- title：在 quote 基础上概括成 20 字以内的经历标题，可以删字，不要添加 quote 里没有的信息。
- keywords：2–4 个具体的词（名词、事件、结果），必须都在用户原话里出现过；不要用「经历」「事情」「感受」「成长」这类空词；拼起来不要超过 30 个字。
- 只要用户讲过一件具体的事（谁、在哪、做了什么、后来怎样，有其中两三样就够），就给 stories，不必等到全部讲完。
- 还没找到具体经历时，stories 返回空数组。

四、ready：
- 已经有一件可以开始写的具体经历，或用户不想再聊了，ready 写 true。
- 否则写 false，并继续问一个问题。

五、suggestions：给用户 0–3 个「可以这样答」的短句，帮他回忆自己说过的内容。
- 每条必须从 role=user 的原话中连续摘抄，不能改写、补全或编造人物、时间、地点、动作、感受和结果。
- 只有原话中存在合适的短句时才返回；否则返回空数组。用户可以完全不理这些短句。

reply 不超过 60 个字，最多一个问号。

只输出 JSON，不要解释：
{"risk":"none","reply":"给用户看的下一句","ready":false,"stories":[{"title":"经历标题","quote":"用户原话","keywords":["词1","词2"]}],"suggestions":["可以这样答的短句"]}`;

/** 去掉空白、标点和符号，只留实字，用于「关键词是否出自原话」的判断 */
function normalize(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

/** 把前端历史压成一段对话记录，用于极端情况下的重试输入 */
function transcript(chat) {
  const lines = chat.map((item) => `${item.role === "assistant" ? "记者" : "我"}：${item.content}`);
  return `下面是刚才的对话：\n${lines.join("\n")}`;
}

function readBody(body) {
  const source = (Array.isArray(body?.chat) ? body.chat : [])
    .filter((item) => item && (item.role === "user" || item.role === "assistant"))
    // 直接转成大模型要的 { role, content }，不能把前端的 text 字段原样传下去
    .map((item) => ({ role: item.role, content: String(item.text ?? "").trim().slice(0, 800) }))
    .filter((item) => item.content);

  const userMessages = source.filter((item) => item.role === "user");
  if (!userMessages.length) throw Errors.badInput(ASK_FIRST);

  // 保留开场白 + 最近几轮：旧版 slice(-10) 会在第 5 轮把开场白剪掉，模型随即「失忆」
  const head = source.slice(0, 1);
  const tail = source.slice(1).slice(-8);

  return {
    chat: [...head, ...tail],
    userTurns: userMessages.length,
    userText: userMessages.map((item) => item.content).join("\n"),
    latestUser: userMessages.at(-1).content,
    // 已有的经历标题：同一件事聊第二次时不再重复给候选（原来由故事本传来；12/5 去掉故事本后前端不再传，留着兼容）
    existing: (Array.isArray(body?.existing) ? body.existing : [])
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .slice(0, 30),
    // 用户点了「换个问法」：同一个上下文重新问一次，但不要重复上一句
    nudge: body?.nudge === true,
  };
}

/** 两个字串的字符重合度，用来判断「是不是同一件事」 */
function overlapRatio(a, b) {
  const left = new Set([...normalize(a)]);
  const right = new Set([...normalize(b)]);
  if (!left.size || !right.size) return 0;
  let hit = 0;
  for (const char of left) if (right.has(char)) hit += 1;
  return hit / left.size;
}

/** 关键词兜底：模型说 none 但原话里出现强烈信号时，至少按「拿不准」处理 */
function normalizeRisk(value, latestUserText) {
  const risk = String(value ?? "").trim().toLowerCase();
  if (risk === "crisis") return "crisis";
  if (risk === "unclear") return "unclear";
  return RISK_WORDS.some((word) => latestUserText.includes(word)) ? "unclear" : "none";
}

/**
 * 候选经历必须有一段用户原话作为出处；摘录不匹配时直接丢弃，不用标题猜测经历。
 * keywords 必须出现在这段原话中，拼起来不超过 30 字（知乎搜索上限）。
 */
function groundedStories(value, userText, existing = []) {
  if (!Array.isArray(value)) return [];

  const seen = new Set();
  const stories = [];

  for (const item of value) {
    if (stories.length >= 1) break;

    const title = String(item?.title ?? "").trim().slice(0, 20);
    if (!title) continue;

    // 必须能在用户原话中找到连续摘录；不要用标题字符重合来猜一段不存在的经历。
    const quote = String(item?.quote ?? "").trim().slice(0, 60);
    if ([...normalize(quote)].length < 4 || !userText.includes(quote)) continue;

    const key = normalize(title);
    if (!key || seen.has(key)) continue;
    // 已有的经历（existing，现在为空）：换个说法的同一件事不再重复推荐
    if (existing.some((old) => overlapRatio(old, title) >= 0.7)) continue;

    const keywords = [];
    let length = 0;
    for (const raw of Array.isArray(item?.keywords) ? item.keywords : []) {
      const word = String(raw ?? "").trim().slice(0, 20);
      const flat = normalize(word);
      if (!flat || keywords.includes(word) || !normalize(quote).includes(flat)) continue;
      if (length + flat.length > SEARCH_LIMIT) continue;
      keywords.push(word);
      length += flat.length;
      if (keywords.length === 4) break;
    }
    // 没有能在原话摘录中核实的关键词时，用摘录里的原词作为检索词。
    if (!keywords.length) {
      const fallback = quote.trim().slice(0, SEARCH_LIMIT);
      if (!fallback) continue;
      keywords.push(fallback);
    }

    seen.add(key);
    stories.push({ title, keywords, quote });
  }

  return stories;
}

/** 是非题改成开放问题；失败就保留原句，不挡流程 */
async function rewriteOpen(reply, tag) {
  try {
    const out = await askModel({
      messages: [
        { role: "system", content: REWRITE_SYSTEM },
        { role: "user", content: reply },
      ],
      json: true,
      temperature: 0.3,
      timeoutMs: 6000,
      tag: `${tag}·改成开放问题`,
    });
    const next = String(out?.reply ?? "").trim().slice(0, 120);
    if (next && !YES_NO.test(next)) return next;
  } catch { /* 改写失败用原句 */ }
  return reply;
}

/** 「可以这样答」的短句：去重、限长、最多 3 条 */
function cleanSuggestions(value, userText) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    const text = String(raw ?? "").trim();
    // 建议会被填入用户输入框，只允许逐字复用用户已经说过的短句。
    if (text.length < 6 || text.length > 18 || !userText.includes(text) || out.includes(text)) continue;
    out.push(text);
    if (out.length >= 3) break;
  }
  return out;
}

router.post(
  "/material/next",
  wrap(async (req, res) => {
    const { chat, userTurns, userText, latestUser, existing, nudge } = readBody(req.body);

    // 前两轮只是聊，不出候选；第 3–4 轮可以出；第 5 轮必须收束
    const phase = userTurns <= 2 ? "explore" : userTurns <= 4 ? "collect" : "close";

    // 聊满了还继续发（正常流程到不了）：不调模型，也不抛后台语言给用户
    if (userTurns > MAX_USER_TURNS) {
      return res.json({ risk: "none", phase: "close", reply: CLOSE_REPLY, stories: [], ready: true, suggestions: [], roundsLeft: 0, maxTurns: MAX_USER_TURNS });
    }

    // 末尾补一条极短的 JSON 提示：这个模型带 assistant 历史时会返回空白
    const messages = [{ role: "system", content: SYSTEM }, ...chat];
    if (nudge) messages.push({ role: "user", content: "（刚才那个问题用户不想回答，换一个角度问，不要重复上一句）" });
    messages.push(JSON_NUDGE);

    let out;
    try {
      out = await askModel({
        messages,
        json: true,
        temperature: 0.3,
        timeoutMs: 8000,
        tag: `找素材闲聊（第 ${userTurns} 轮）`,
      });
    } catch (e) {
      // 仍拿不到 JSON：把历史压成一段对话记录再问一次，避免把格式错误直接抛给用户
      if (e.code !== "LLM_FORMAT") throw e;
      console.warn(`[找素材] 第 ${userTurns} 轮 JSON 解析失败，改用对话记录重试一次`);
      out = await askModel({
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `${transcript(chat)}\n\n请接着上面继续，只输出 JSON。` }],
        json: true,
        temperature: 0.3,
        timeoutMs: 8000,
        tag: `找素材闲聊（第 ${userTurns} 轮·重试）`,
      });
    }

    const risk = normalizeRisk(out?.risk, latestUser);

    if (risk === "crisis") {
      return res.json({ risk, phase, reply: CARE_CRISIS, stories: [], ready: true, suggestions: [], roundsLeft: Math.max(0, MAX_USER_TURNS - userTurns), maxTurns: MAX_USER_TURNS });
    }

    if (risk === "unclear") {
      return res.json({ risk, phase, reply: CARE_UNCLEAR, stories: [], ready: false, suggestions: [], roundsLeft: Math.max(0, MAX_USER_TURNS - userTurns), maxTurns: MAX_USER_TURNS });
    }

    // 前两轮只探索，不接收模型提前给出的候选；从第 3 轮起才核验候选。
    const modelStories = Array.isArray(out?.stories) ? out.stories : [];
    const stories = userTurns >= 3 ? groundedStories(modelStories, userText, existing) : [];
    // 用户明确不想继续时允许提前结束；模型若提前给了候选，则仍须等到第 3 轮核验。
    const stoppedEarly = out?.ready === true && modelStories.length === 0;
    const ready = phase === "close" || stoppedEarly || (userTurns >= 3 && out?.ready === true && stories.length > 0);
    let reply = String(out?.reply ?? "").trim().slice(0, 300) || FALLBACK_REPLY[phase];
    if (YES_NO.test(reply)) reply = await rewriteOpen(reply, `找素材闲聊（第 ${userTurns} 轮）`);

    res.json({
      risk,
      phase,
      reply,
      suggestions: cleanSuggestions(out?.suggestions, userText),
      stories,
      ready,
      roundsLeft: Math.max(0, MAX_USER_TURNS - userTurns),
      maxTurns: MAX_USER_TURNS,
    });
  }),
);

// 知乎问题库没给出合适结果时的兜底：照着用户自己讲过的这段经历，生成几个能回答的问题
const QUESTION_SYSTEM = `你在帮一个人把真实经历写成知乎内容。根据他讲过的一件事，写 2 到 3 个适合发在知乎的问题，让他来回答。
规则：
- 原话摘录是事实依据；标题和关键词仅帮助理解主题，不能据此补出原话中没有的细节、数字、地点、人物、原因或结论。
- 一次只问一件事，不超过 30 个字，口语化，像真实用户在知乎提问。
- 用「…是什么体验」「…怎么办」「为什么…」等自然问法，不要写成采访里的追问。
- 几个问题尽量各有侧重：一条问亲历过程，一条问当事人明确提到的转折或做法，一条问用户已有的看法或下一步；没有依据的角度就不要硬凑。
- 不制造统计前提、普遍结论或暗示用户应当给出建议；不要为了角度不同而重复换词。
- 不要出现「你」以外的称呼，不要评价他。
只输出 JSON：{"questions":["问题1","问题2"]}`;

/** 生成的问题只做基本清洗：限长、补问号、去重、别把标题原样抄一遍 */
function cleanQuestions(value, title) {
  const flatTitle = String(title || "").replace(/[\s？?]/g, "");
  const out = [];
  for (const raw of Array.isArray(value) ? value : []) {
    let text = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (text.length < 6) continue;
    if (!/[？?]$/.test(text)) text += "？";
    if (out.includes(text)) continue;
    if (text.replace(/[\s？?]/g, "") === flatTitle) continue;
    out.push(text);
    if (out.length >= 3) break;
  }
  return out.map((text) => ({ title: text, url: null, source: "ai" }));
}

function readQuestionBody(body) {
  const title = String(body?.title || "").trim().slice(0, 60);
  const quote = String(body?.quote || "").trim().slice(0, 120);
  const keywords = (Array.isArray(body?.keywords) ? body.keywords : [])
    .map((word) => String(word || "").trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 5);
  if (!title) throw Errors.badInput("缺少经历标题");
  return { title, quote, keywords };
}

// 问题库没匹配上时，由这里照着这段经历生成几个问题，用户不至于空手回去
router.post(
  "/material/question",
  wrap(async (req, res) => {
    const { title, quote, keywords } = readQuestionBody(req.body);
    const user = `他讲的经历：${title}${quote ? `\n他当时的原话：${quote}` : ""}${keywords.length ? `\n关键词：${keywords.join("、")}` : ""}`;

    let out;
    try {
      out = await askModel({
        messages: [
          { role: "system", content: QUESTION_SYSTEM },
          { role: "user", content: user },
        ],
        json: true,
        temperature: 0.5,
        timeoutMs: 8000,
        tag: "生成相关问题",
      });
    } catch (e) {
      if (e.code !== "LLM_FORMAT") throw e;
      out = await askModel({
        messages: [
          { role: "system", content: QUESTION_SYSTEM },
          { role: "user", content: `${user}\n\n只输出 JSON 对象。` },
        ],
        json: true,
        temperature: 0.3,
        timeoutMs: 8000,
        tag: "生成相关问题（重试）",
      });
    }

    res.json({ questions: cleanQuestions(out?.questions, title) });
  }),
);

export default router;
