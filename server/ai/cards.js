// 素材卡：格式、抽卡提示词、程序检查。归属：主力。
// 格式说明见 docs/接口约定.md「素材卡」一节。
//
// 一张卡：{ id, turn, type, slot, text, quote }
// - id、turn 由程序填；type、slot、text、quote 由模型填
// - turn 是这一轮在 turns 里的位置（从 1 开始，跳过的轮次也算一轮）
// - quote 必须是用户这一轮回答里一字不差的一段，程序检查，对不上的卡扔掉
// - text 只给素材板显示；成稿用 quote

export const CARD_TYPES = ["场景", "经过", "细节", "感受", "观点"];

// 采访进度（素材槽）。own 只在有卡片时显示
export const SLOTS = {
  scene: "开场场景",
  turn: "转折",
  detail: "具体细节",
  change: "当时 vs 现在",
  angle: "独特角度",
  advice: "给提问者的话",
  own: "你自己提的话题",
};

const MAX_PER_TURN = 3;
const MAX_TEXT = 20;

// 位置和类型要对得上，对不上就当没填（12/3 测试：「网上看人经常说……」被标成开场场景、
// 「买了耳塞，忍了一个学期」被标成给提问者的话，采访进度就会错标成「已聊到」，记者不再去问）
const SLOT_TYPES = {
  scene: ["场景"],
  turn: ["场景", "经过", "感受", "观点"],
  detail: ["场景", "细节"],
  change: ["感受", "观点"],
  angle: CARD_TYPES,
  advice: ["观点"],
  own: CARD_TYPES,
};

// 抽卡规则。之后采访「一次调用」的提示词也会复用这一段，保证两边抽法一样
export const CARD_RULES = `素材卡规则：
1. 只从「用户答」里摘，不从记者的问题里摘。
2. quote 必须从用户这一轮的回答里原样复制一段连续的文字：一个字都不能改、不能补、不能省略中间的字，也不能把两处拼在一起。取能说清这件素材的最短一段。
3. 用户的回答要靠记者问题里的内容才看得懂时（例如只答了「会的」「没有」「对」「是的」），这一轮不出卡。
4. text 是给用户看的短标签，不超过 16 个字，用用户自己的说法；不加用户没说过的东西，不评价，不用「你」「用户」「他」。原话里有明显的错别字（例如「我也很高新」应是「高兴」），text 里写对的字；quote 仍然照原话一字不改。
5. type 只能是下面五种之一：
   - 场景：一个具体的时刻或画面（某天、某个地方、正在干什么、看到或听到什么）
   - 经过：发生了什么，做了什么或没做什么
   - 细节：具体的东西、例子、数字、名字
   - 感受：当时或现在的想法、感觉、态度
   - 观点：用户自己下的判断、结论或建议
6. slot 表示这张卡能填进回答的哪个位置。大多数卡写 null 就对了；只有非常明确时才填，宁可不填，不要硬填：
   - scene 开场场景：只用于 type 为「场景」的卡，必须是一个具体的时刻或画面（例如「HR 打电话那天我正在地铁上」）。「网上经常有人说」「觉得很麻烦」都不是场景
   - turn 转折：事情或想法在这里变了方向（例如「住进去第一晚才发现楼下是烧烤摊」）
   - detail 具体细节：让读者信服的具体东西、数字、例子
   - change 当时 vs 现在：用户自己同时说了当时怎么想和现在怎么看（例如「当时觉得天塌了，现在觉得还好」）；只说了一种的不算
   - angle 独特角度：和这个问题下常见回答明显不一样的地方（例如别人都在讲做成了什么，他讲的是一直没做成）。一整场采访一般只有一两张
   - advice 给提问者的话：用户明确说给提问者或读者听的话（例如「我想说……」「建议……」「一定要……」）；他自己做了什么不算
   - own 用户自己提的话题：和知乎问题关系不大，但用户主动讲起的事
7. 一轮最多 3 张；同一件事不要拆成好几张；前面已经记下的不要重复记；没有能用的素材就不出卡。
8. 用户说自己做没做成、有没有做过、结果怎样的话，一定要记成卡（例如「我其实几乎没有成功过」「最后没转正」）。这是整件事的底，漏了它，写稿时就可能被写成相反的意思。`;

export const CARDS_SYSTEM = `你是记者的助手。下面是一段采访记录，请从用户的回答里摘出可以写进知乎回答的「素材卡」。

${CARD_RULES}

只输出 JSON，格式：
{"cards":[{"turn":2,"type":"感受","slot":null,"text":"觉得很麻烦","quote":"感觉很麻烦"}]}
turn 写这张卡来自第几轮。没有素材时输出 {"cards":[]}。`;

export function cardsUser({ question, turns, cards = [], only }) {
  const record = turns
    .map((t, i) => `第${i + 1}轮\n记者问：${t.q}\n用户答：${t.fromOption ? "（只点了选项，无用户原话）" : t.skipped ? "（用户跳过了这个问题）" : t.a}`)
    .join("\n\n");
  const have = cards.length
    ? `\n\n已经记下的素材卡（不要重复）：\n${cards.map((c) => `- 第${c.turn}轮 ${c.type}：${c.quote}`).join("\n")}`
    : "";
  const scope = only?.length ? `\n\n这次只从第 ${only.join("、")} 轮的回答里摘。` : "\n\n请从所有轮次的回答里摘。";
  return `知乎问题：${question}\n\n采访记录：\n${record}${have}${scope}`;
}

const squash = (s) => String(s || "").replace(/\s+/g, "");
const NO_CARD = /^(?:(?:我|现在|已经|那时候|当时|暂时)?(?:也|其实|还)?(?:记不清(?:楚)?(?:具体内容)?|不记得|忘了|想不起来|(?:好像|应该)?没有(?:别的|经验|建议|想法|想说的|好说的|可说的)?|没经验|没建议|说不上来|说不清|没想什么|没什么(?:特别的|别的|想说的|好说的|可说的|建议|经验)?|还好|就这[样些]|就那样|不知道|嗯+|对|是的)(?:了|吧|啊|呢)?)+$/u;
export const emptyCardQuote = (quote) => {
  const value = String(quote || "").replace(/[\s\p{P}]/gu, "");
  return !value || NO_CARD.test(value);
};
export const sourceTurn = (turn) => Boolean(turn && !turn.skipped && !turn.fromOption && !turn.unclear);
export function usableCards(cards, turns, offset = 0) {
  return cards.filter((card) => {
    if (!card || !Number.isInteger(card.turn) || card.turn < 1 || emptyCardQuote(card.quote)) return false;
    // 12/5：v2 会截掉较早的对话窗口，窗口外的历史卡由路由用完整轮次校验。
    return card.turn <= offset || sourceTurn(turns[card.turn - offset - 1]);
  });
}

// 检查模型给的卡片，补上 id 和 turn。返回 { cards, dropped, adjusted }：
// dropped 是扔掉的卡和原因，adjusted 是被程序改过位置的卡（测试脚本用）
// 12/5：采访 v2 按回答长短给卡片留空间，旧调用仍按每轮 3 张检查。
export function checkCards(raw, turns, { existing = [], only, maxPerTurn = MAX_PER_TURN } = {}) {
  const adjusted = [];
  const list = Array.isArray(raw?.cards) ? raw.cards : Array.isArray(raw) ? raw : [];
  const allowed = new Set((only?.length ? only : turns.map((_, i) => i + 1)).filter((n) => sourceTurn(turns[n - 1])));
  let next = existing.reduce((m, c) => Math.max(m, Number(String(c.id).slice(1)) || 0), 0) + 1;
  const seen = existing.map((c) => squash(c.quote));
  // 原话和已有的卡一样，或者一张包含另一张，都算重复
  const overlaps = (q) => seen.some((s) => s && (s.includes(q) || q.includes(s)));
  const perTurn = {};
  for (const c of existing) perTurn[c.turn] = (perTurn[c.turn] || 0) + 1;
  const cards = [];
  const dropped = [];

  for (const c of list) {
    const quote = String(c?.quote || "").trim().replace(/^[「“"']+|[」”"']+$/g, "");
    if (emptyCardQuote(quote)) { dropped.push({ card: c, reason: "没有可写入的原话" }); continue; }
    // 找原话所在的轮次：先看模型说的那一轮，对不上再在允许的轮次里找
    const said = Number(c?.turn);
    if (turns[said - 1]?.fromOption) { dropped.push({ card: c, reason: "用户只点了选项" }); continue; }
    const candidates = [said, ...allowed].filter((n, i, a) => allowed.has(n) && a.indexOf(n) === i);
    const turn = candidates.find((n) => squash(turns[n - 1].a).includes(squash(quote)));
    if (!turn) { dropped.push({ card: c, reason: "原话对不上（不是用户一字不差说过的）" }); continue; }
    if (overlaps(squash(quote))) { dropped.push({ card: c, reason: "和已有的卡重复" }); continue; }
    if ((perTurn[turn] || 0) >= maxPerTurn) { dropped.push({ card: c, reason: `这一轮已经有 ${maxPerTurn} 张` }); continue; }

    let type = String(c?.type || "").trim();
    if (type === "原话") type = "经过";
    if (!CARD_TYPES.includes(type)) type = "经过";
    let slot = Object.hasOwn(SLOTS, c?.slot) ? c.slot : null;
    if (slot && !SLOT_TYPES[slot].includes(type)) {
      adjusted.push({ quote, reason: `「${SLOTS[slot]}」和类型「${type}」对不上，位置改成不填` });
      slot = null;
    }
    // 标签也要来自用户的话：用户这一轮回答里没有的汉字超过 1 个，就改用原话开头当标签
    // （12/3 测试：有张卡的标签写成了「没试过涮几秒」，「涮几秒」是记者问题里的词）
    const answer = turns[turn - 1].a;
    let text = String(c?.text || "").trim() || quote;
    const foreign = (text.match(/[\u4e00-\u9fff]/g) || []).filter((ch) => !answer.includes(ch));
    if (foreign.length > 1) {
      adjusted.push({ quote, reason: `标签「${text}」里有原话没有的字（${[...new Set(foreign)].join("")}），改用原话当标签` });
      text = quote;
    }
    if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT - 1) + "…";

    seen.push(squash(quote));
    perTurn[turn] = (perTurn[turn] || 0) + 1;
    cards.push({ id: `c${next++}`, turn, type, slot, text, quote, ...(c?.answer === true ? { answer: true } : {}) });
  }
  return { cards, dropped, adjusted };
}

// 采访进度：有卡片的位置算「已聊到」，下一问要问的位置算「正在问」，其余「还没聊」
export function slotsFrom(cards, target) {
  const out = {};
  for (const k of Object.keys(SLOTS)) {
    const done = cards.some((c) => c.slot === k);
    if (k === "own" && !done) continue;
    out[k] = done ? "done" : k === target ? "asking" : "todo";
  }
  return out;
}

// 兼容旧页面和提议成稿的规则：由卡片类型算出四个方面（只增不减）
export function aspectsFrom(cards) {
  const has = (...types) => cards.some((c) => types.includes(c.type));
  return {
    经过: has("经过", "场景"),
    细节: has("细节", "场景"),
    感受: has("感受"),
    建议: cards.some((c) => c.slot === "advice"),
  };
}
