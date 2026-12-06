// 采访提纲（12/4 新增，主力）：采访开始前，根据这个问题下别人的回答，列出 4–5 个「好回答通常会讲的要点」。
// 记者按要点一块块问（每块先问一个具体好答的问题，最多再追问 1 次就换下一块；「想对后来人说」只问 1 次），聊完就收尾。
// 每个要点顺便从别人的回答里摘一句原话（程序逐字核对），采访时问题下面可以展开「看看别人怎么说」。
//
// 材料从哪来：前端传来的题库片段（同学甲准备的）+ 知乎搜索带回的回答摘要（同学甲的 othersForQuestion，只调用、不改）。
// 以后同学甲如果接上「问题下的回答摘要」接口（question_answers），把结果一起放进 sources 就行，这里不用改。
// 提纲只用来决定「问什么」，不进稿子：稿子还是只用用户自己的话。

import { chat } from "../lib/llm.js";
import { isYesNo } from "./routes.js";

import { readFileSync } from "node:fs";

export const OUTLINE_SYSTEM = `你是一位做足功课的记者。下面给你一个知乎问题，和这个问题下（或相近问题下）几段别人的回答。你要为接下来采访一位有亲身经历的用户列一份采访提纲。

要求：
1. 列 4–5 个要点 points：这几段回答里反复讲到的、读这个问题的人最想看的几块。每个要点都是答主「自己的经历」里的一块（例如「查成绩那一刻」「备考怎么安排」「最难熬的时候」「上岸后的变化」「想对后来人说的话」），不是知识点，也不是建议清单。
2. 要点按好聊的顺序排：第一块是一个具体的时刻或场景（最好回忆、最好开口）。第一块的 ask 可以问那个时刻在哪、在干嘛，也可以问那一刻的第一反应——都要落在一个具体的时刻上，不要问「大概是什么样的」「有什么体会」这种大而泛的问题；如果给了「用户被戳中的那段」，第一块就从那段讲的那个时刻问起。那段是别人的经历：不能把那段里的具体情况（例如「边工作边复习」「二战」「被调剂」）单独列成一块，也不能问「你是不是也……」「你是……吗？」；之后再往前或往后展开；「想对提问的人说什么」这类放最后。
3. name：要点的短名字，不超过 8 个字。要点是这个问题下「谁来答都会有的一块经历」，不能是某一位答主独特的说法或遭遇（例如不能因为一段材料写了「我在学院里很透明」，就列一块「透明的那三年」；不能因为一段写了「考完试收拾宿舍赶去实习」，就列一块「入职前奔波」）。材料有 3 段以上时，每一块至少要有两段材料讲到。
4. ask：这一块的第一个问题，问用户自己的情况，问的内容要和 name 对得上（name 是「最累的时候」，就不能问「一天怎么过的」）。不要预设用户的身份和处境：材料里多是某一类人（宝妈、上班族、留学生、二战的人）时，问题和要点也要换成谁来答都成立的说法——例如材料多在讲「有娃后为孩子下厨」，不能问「第一次为了孩子下厨那天」，要问「第一次自己下厨那天，你做了什么？」（12/4 实测：用户是学生，被问「为了孩子下厨」）。用户多半是在校学生或刚毕业的年轻人。必须具体、好答：问一个时刻、一个地方、一件事、一个数字（例如「查到结果那天，你人在哪、在干嘛？」「备考那会儿，一天大概怎么过的？」）。不要问「大概是什么样的」「说说你的感受」「有什么体会」这种泛问题；不问只能答「是/不是」的问题；不超过 30 个字；不要把别人回答里的细节说成是用户的。
5. options：2–3 个很短的选项，帮用户点一下就能开口（每个不超过 8 个字，用很普通的说法，例如「在家」「在宿舍」「记不清了」）。不要照搬材料里某个人的具体遭遇当选项（例如「复试被刷后」「很透明」），选项要谁都可能选。
6. example：从材料里挑一句「答主讲自己在这一块的亲身经历」的话（一个场景、一件做过的事、当时的感受），让用户看了知道这一块可以怎么讲。src 写材料编号，quote 从那段材料里原样复制（一字不改、连续的一段，10–60 个字）。下面这些都不要，宁可写 null：讲道理、下定义、给建议、空泛感慨的话（例如「考研比拼的根本不是智力」「保研就是一个信心被打碎又不断重建的过程」「我一直觉得，考试分两种」）；机构或官方账号的话；对「题主」说的话；被截断、没说完的半句；和这一块对不上的话（例如「上岸后的变化」配了一句复试路上的场景，「想对后来人说」配了一句备考时的场景）。「想对后来人说」这类块 example 一律写 null。不要硬凑、不要改写。
6.5 不要预设用户站哪边（12/4 实测：「你愿意花时间去做饭吗？」下别人多半在讲愿意，提纲就默认用户也愿意，而用户其实不愿意做饭）：
   - 问题本身有不同的答法（愿不愿意、值不值得、后不后悔、要不要、喜不喜欢、会不会），又没有给「用户被戳中的那段」时：写 stance，先问他自己是哪种情况——一个开放的问法，选项覆盖两边。例如 {"ask":"说到做饭，你平时吃饭一般怎么解决？","options":["自己做","点外卖","吃食堂"]}。程序会把它放在第一块；points 里就不要再列这一块。points 用两边都成立的说法（「让你这么选的一件事」「最近一次（做或不做）的时候」「身边人怎么看」），等他说了自己的情况，程序会再按他的情况重列一次。
   - 问题没有不同的答法（「……是什么体验」「讲讲你的……经历」），或者给了「用户被戳中的那段」（他点了「我也是」，说明他是那种情况）：stance 写 null。
6.6 最后「想对后来人说」这一块：只有这件事是别人也会走一遍、想听过来人提醒的（考研、找实习、第一次租房、转专业），才列这一块；问态度、喜好、选择的问题（愿不愿意做饭、喜不喜欢某样东西）不列——12/4 实测，对一个不爱做饭的人问「如果有个朋友在纠结要不要自己做饭，你会跟他说什么」，莫名其妙。列的时候不要说「提问的人」「题主」，要说清对谁、在什么情况下，例如「如果有个学弟学妹正在准备考研，你最想提醒他什么？」；name 写「想跟别人说的」。
7. lead：一句很短的开场白（不超过 25 个字），让用户知道你看过别人的回答，例如「这个问题下不少人在讲上岸那一刻的懵。」只根据材料说，不编，不说「别人都没写过」这种绝对的话。没有材料时写空字符串。

只输出 JSON：
{"lead":"……","stance":null,"points":[{"name":"……","ask":"……","options":["……","……"],"example":{"src":1,"quote":"……"}}]}`;

export function outlineUser({ question, angle = "", sources = [], stanceAnswer = "" }) {
  const list = sources.length
    ? sources.map((s, i) => `材料${i + 1}${s.author ? `（答主：${s.author}）` : ""}${s.outcome ? `（结局：${s.outcome}）` : ""}：${s.text}`).join("\n\n")
    : "（没有找到别人的回答，只根据问题本身列提纲；example 都写 null，lead 写空字符串）";
  const angleText = angle ? `\n\n用户被戳中的那段（是别人的经历，用来决定第一块从哪问起）：「${angle.slice(0, 300)}」` : "";
  // 他已经说了自己是哪种情况（12/4）：按他的情况重列后面几块
  const stanceText = stanceAnswer
    ? `\n\n用户已经说了自己的情况：「${stanceAnswer.slice(0, 300)}」。这次 stance 写 null，points 只列后面的 3–4 块（不要列「想跟别人说的」那块），每一块都要对得上他的情况：例如他基本不做饭、点外卖，就围绕「不做」来问（「最近一次本来可以自己做、最后点了外卖的时候」「室友或家里人怎么看你不做饭」），不要再问做饭的过程和感受；也不要再列「你自己的情况」那块。别人的回答里和他情况相反的部分，只当背景，不要拿来出问题。`
    : "";
  return `知乎问题：${question}${angleText}\n\n别人的回答：\n${list}${stanceText}`;
}

const squash = (s) => String(s || "").replace(/\s+/g, "");
// 程序再挡一遍不合适的例句（12/4 第二轮测试里出现过）：机构号、对题主说的话、材料被截断处的半句、「想对后来人说」块
const ORG = /集团|公司|官方|研究院|研究所|协会|学会|日报|新闻|电视台|政府|编辑|咨询|教育|培训|机构|工作室|小助手|大学$|学院$|中心$/;
const ADVICE = /后来人|想对|想说|建议|提醒|跟别人说/;
function badExample(name, quote, src) {
  if (ADVICE.test(name)) return true;
  if (ORG.test(String(src.author || ""))) return true;
  if (/题主/.test(quote)) return true;
  // 讲道理、给建议的话：句子里没有「我」，又是对读者说的（你……／应／只要／必须／不妨／建议／一定要）
  // （12/4 测试：「你可以专业问题回答不好……」「在准备自我介绍时，应预判……」「只要找对方法，完全可以……」）
  if (!/(?<!自)我/.test(quote) && /你|应该|应|只要|必须|不妨|建议|一定要|千万/.test(quote)) return true;
  const text = squash(src.text).replace(/[…\.]+$/, "");
  const q = squash(quote).replace(/[…\.]+$/, "");
  // 例句一直到材料末尾、而材料本身是截断的（结尾不是句号问号等）：多半是半句话
  if (text.endsWith(q) && !/[。！？!?」”）)]$/.test(text)) return true;
  return false;
}

// 检查模型给的提纲：名字、问题、选项的长度；例句必须在材料原文里（去掉空白后逐字比对）
export function checkOutline(out, sources, { allowStance = true, replan = false } = {}) {
  const points = (Array.isArray(out?.points) ? out.points : [])
    .map((p, i) => {
      const name = String(p?.name || "").trim().slice(0, 10);
      const ask = String(p?.ask || "").trim();
      // 句中带「吗？」也算是非题（12/4：「你是一边工作一边复习吗？每天怎么挤时间？」——把别人的情况套到用户身上）
      if (!name || !ask || ask.length > 40 || isYesNo(ask) || /吗[？?]/.test(ask)) return null;
      // 「提问的人」「题主」用户看不懂（12/4 实测），换成谁都明白的问法
      if (/提问的人|题主/.test(ask)) return { name: "想跟别人说的", ask: "如果身边有人也遇到这件事，你最想跟他说哪句话？", options: [], example: null };
      const options = (Array.isArray(p?.options) ? p.options : []).map((o) => String(o || "").trim()).filter((o) => o && o.length <= 10).slice(0, 3);
      let example = null;
      const src = sources[Number(p?.example?.src) - 1];
      const quote = String(p?.example?.quote || "").trim();
      if (src && quote.length >= 8 && quote.length <= 90 && squash(src.text).includes(squash(quote)) && !badExample(name, quote, src)) {
        example = { text: quote, author: src.author || "", outcome: src.outcome || "", url: src.url || "" };
      }
      return { name, ask, options, example };
    })
    .filter(Boolean)
    .slice(0, 5);
  // 「想对后来人说」这类放到最后（模型偶尔排在中间）
  const body = [...points.filter((p) => !ADVICE.test(p.name)), ...points.filter((p) => ADVICE.test(p.name))];
  // 有不同答法的问题：先问他自己是哪种情况（stance），放成第一块；等他答了，再按他的情况重列后面几块
  const sAsk = String(out?.stance?.ask || "").trim();
  const sOpts = (Array.isArray(out?.stance?.options) ? out.stance.options : []).map((o) => String(o || "").trim()).filter((o) => o && o.length <= 10).slice(0, 4);
  const stance = allowStance && sAsk && sAsk.length <= 40 && !isYesNo(sAsk) && !/吗[？?]/.test(sAsk) && sOpts.length >= 2
    ? { name: "你自己的情况", ask: sAsk, options: sOpts, example: null, stance: true }
    : null;
  // 问态度、选择的问题（有 stance，或者已经按他的情况重列）不要「想跟别人说的」那块（12/4 实测：问不爱做饭的人「你会跟朋友说什么」很怪）
  const noAdvice = Boolean(stance) || replan;
  const kept = noAdvice ? body.filter((p) => !ADVICE.test(p.name)) : body;
  const ordered = [...(stance ? [stance] : []), ...kept].slice(0, 5).map((p, i) => ({ id: `p${i + 1}`, ...p }));
  const leadRaw = String(out?.lead || "").trim();
  const lead = sources.length && leadRaw.length >= 6 && leadRaw.length <= 40 ? leadRaw : "";
  return { lead, points: ordered };
}

// 列提纲：一次调用（关思考，约 2 秒）。要点少于 3 个算失败，前端退回原来的第一问
// 列提纲用过的材料，按问题记一份：他说了自己的情况后重列，不用再去知乎取（云函数冷启动时会丢，丢了就只按问题本身重列）
const sourcesByQuestion = new Map();

export async function makeOutline({ question, angle = "", sources = null, stanceAnswer = "", tag = "采访提纲" }) {
  const src = sources || sourcesByQuestion.get(question) || [];
  const used = src.filter((s) => String(s?.text || "").trim()).slice(0, 8).map((s) => ({ ...s, text: String(s.text).slice(0, 400) }));
  if (sources && used.length) sourcesByQuestion.set(question, used);
  const out = await chat({
    json: true,
    tag,
    temperature: 0.4,
    thinking: false,
    timeoutMs: 12000,
    messages: [
      { role: "system", content: OUTLINE_SYSTEM },
      { role: "user", content: outlineUser({ question, angle, sources: used, stanceAnswer }) },
    ],
  });
  const r = checkOutline(out, used, { allowStance: !angle && !stanceAnswer, replan: Boolean(stanceAnswer) });
  // 按他的情况重列时不配「别人怎么说」：材料多半是另一边的人写的（12/4 测试：不做饭的人那块配了「下班接孩子回来……」）
  if (stanceAnswer) for (const p of r.points) p.example = null;
  return { ...r, ok: r.points.length >= (stanceAnswer ? 2 : 3), sources: used.length };
}

// 12/5：v2 开场先弄清题目本身。别人的回答只帮助理解读者想听什么和提供可核对的例句。
export const PROFILE_SYSTEM = `你是一位做足功课的记者。给这道知乎问题做一张题目画像，帮助记者采访一位用户自己的真实经历。

- core：一句话说清这道题真正在问什么。比如「骗局是什么、他是怎么发现不对的」「他愿不愿意做饭、为什么」。
- readerWants：读这道题的人最想知道的 3–5 件事，每件一句。
- opener：用中性问法直接问 core 或事情的关键一刻，具体、好开口，不超过 30 字，只问一件事，不问是非题。心态题：「最后一个月，你心里大概是什么状态？」骗局题：「你遇到的那次，对方一开始是怎么找上你的？」一年感受题：「这一年下来，你最大的感受是什么？」。不问「每天怎么过的」「最近一次大概是什么情况」这类泛问题，不只问在哪、在干嘛。问题和选项都不预设「最崩」「最难熬」「被骗得最惨」「哭了」这类极端情绪或经历。
- 首问先定位背景或个人处境，禁止「在做什么」「在干嘛」「在哪」，一律不给选项。
- stance：立场题另写一个开放、具体的首问，问他自己的选择和理由，正反两边都能回答。经历题写 null。
- momentAsk：问与题目核心相关的具体一次。习惯题 habit 为 true，问最近一次或印象最深的一次。arcDirection 根据题目核心选择 before（前因、之前的难处）或 after（后果或变化）。
- 别人的身份、处境、立场和具体经历都不能套给用户。用户点的那段只当话头，问题仍问他自己的版本。
- lead：用自然口语说这题下大家在聊什么，不超过 20 字，例如「这题下好多人在讲最后一个月的慌。」。禁用「材料」「答主」「回答里」之类的词。只根据已有的片段说，没有材料或说得不自然就写空字符串。
- examples：最多 3 条亲身经历的例句。src 是材料编号，quote 必须是连续原话（10–60 字）。不要给建议、讲道理、机构账号的话、对题主说的话或没说完的半句。找不到就留空数组。

只输出 JSON：{"lead":"…","core":"…","readerWants":["…"],"opener":{"ask":"…"},"stance":null,"momentAsk":"…","habit":false,"arcDirection":"before","examples":[{"src":1,"quote":"…"}]}。非空的 stance 和 opener 使用相同结构。`;

// 12/5：把模型偶尔带进来的极端前提和选项挡在开场之外。
const EXTREME_OPENER = /最崩|崩溃|最难熬|最惨|惨到|哭了|崩了|绝望|最黑暗|最痛苦|痛哭|哭出来|大哭|崩不住/;
// 12/5：挡住模型给的套话，以及让用户先选身份或处境的选项。
const VAGUE_OPENER = /(?:每天|一天)(?:一般|大概|通常)?(?:是)?怎么过|最近一次(?:大概)?(?:是什么情况|怎么回事)|(?:平时|每天)(?:都|一般)?做些什么|你人在哪[、，,]?在干嘛/;
const SITE_ONLY_OPENER = /在做什么|在干嘛|在哪/u;
const PRESETS = JSON.parse(readFileSync(new URL("../../data/presets.json", import.meta.url), "utf8"));
const seededQuestions = [...PRESETS.topics.flatMap((t) => t.questions), ...(PRESETS.interviewQuestions || [])].filter((q) => q.interviewSeed);
const titleKey = (title) => title.replace(/[\s\p{P}]/gu, "");

export function findInterviewSeed(question, url = "") {
  const id = url.match(/\/question\/(\d+)/)?.[1];
  return seededQuestions.find((q) => id && q.url?.includes(`/question/${id}`) || titleKey(q.title) === titleKey(question))?.interviewSeed;
}

function profileQuestion(value) {
  const ask = String(value?.ask || "").trim();
  if (!ask || [...ask].length > 36 || !/[？?]$/.test(ask) || isYesNo(ask) || SITE_ONLY_OPENER.test(ask) || EXTREME_OPENER.test(ask) || VAGUE_OPENER.test(ask)) return null;
  return { ask, options: [] };
}

export async function makeProfile({ question, angle = "", sources = [], url = "" }) {
  const seed = findInterviewSeed(question, url);
  const used = sources.filter((s) => String(s?.text || "").trim()).slice(0, 8).map((s) => ({ ...s, text: String(s.text).slice(0, 400) }));
  const materials = used.map((s, i) => `材料${i + 1}${s.author ? `（答主：${s.author}）` : ""}：${s.text}`).join("\n\n");
  const generate = (retry = false) => chat({
    json: true, retryJson: false, thinking: false, temperature: 0.4, timeoutMs: retry ? 4000 : 6500, tag: "题目画像",
    messages: [
      { role: "system", content: PROFILE_SYSTEM },
      { role: "user", content: `知乎问题：${question}${angle ? `\n用户被戳中的那段别人的经历（只当话头）：${angle}` : ""}\n\n材料：\n${materials || "（没有材料）"}${retry ? "\n重新写第一问。禁用在做什么、在干嘛、在哪。" : ""}` },
    ],
  });
  let out = await generate().catch((error) => {
    if (!seed) throw error;
    return {};
  });
  if (!seed && (!profileQuestion(out.opener) || out.stance && !profileQuestion(out.stance))) {
    out = await generate(true).catch(() => out);
  }
  const lead = String(out?.lead || "").trim();
  const core = String(out?.core || "").trim();
  const opener = profileQuestion(out?.opener);
  const stance = seed && /愿意|值不值|喜不喜欢/u.test(question) ? { ask: seed.contextAsk, options: [] }
    : angle || seed ? null : profileQuestion(out?.stance);
  const examples = [];
  for (const example of Array.isArray(out?.examples) ? out.examples : []) {
    const src = used[Number(example?.src) - 1];
    const quote = String(example?.quote || "").trim();
    if (!src || [...quote].length < 10 || [...quote].length > 60 || !squash(src.text).includes(squash(quote)) || badExample("", quote, src)) continue;
    if (examples.some((item) => squash(item.text) === squash(quote))) continue;
    // 附上原文链接和出处，侧栏只拿画像也能渲染。
    examples.push({ src: Number(example.src), quote, text: quote, author: src.author || "", outcome: src.outcome || "", url: src.url || "" });
    if (examples.length === 3) break;
  }
  return {
    lead: used.length && [...lead].length <= 20 && !/材料|答主|回答里|答案里|样本|片段|文中/.test(lead) ? lead : "",
    core: seed?.core || core || question,
    readerWants: [...new Set((Array.isArray(out?.readerWants) ? out.readerWants : []).filter((w) => typeof w === "string").map((w) => w.trim()).filter(Boolean))].slice(0, 5),
    opener: seed ? { ask: seed.contextAsk, options: [] } : opener || { ask: "你最初是怎么遇到这件事的？", options: [] },
    stance,
    contextAsk: stance?.ask || seed?.contextAsk || opener?.ask,
    momentAsk: seed?.momentAsk || profileQuestion({ ask: out?.momentAsk })?.ask,
    habit: out?.habit === true || /熬夜|习惯|每天|坚持/u.test(question),
    arcDirection: out?.arcDirection === "after" ? "after" : "before",
    examples,
  };
}
