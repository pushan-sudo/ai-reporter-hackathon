// 12/5：笔记由客户端来回传。这里只合并本轮确认的新内容，保留原来的进度。
import { checkCards, emptyCardQuote, sourceTurn } from "./cards.js";
import { experienceText, isEmptyExperience } from "../../public/interview-material.js";

export const SKELETON = {
  core: "这件事是什么，或者他对题目的感受、态度或回答；有一句也算，例如「像赌一个未知的结果」",
  moment: "一个具体的场面或转折",
  thoughts: "他当时的想法或感受",
  after: "后来的结果或现在的看法",
  answer: "他自己对这道题的回答，或者想对别人说的话",
};

const keys = Object.keys(SKELETON);
const list = (value) => Array.isArray(value) ? value : [];
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const number = (value) => Number.isSafeInteger(value) && value > 0 ? value : 0;
const texts = (value, max, count) => [...new Set(list(value).map((s) => clean(s, max)).filter(Boolean))].slice(0, count);
export const bare = (s) => s.replace(/[\s\p{P}]/gu, "").toLowerCase();
export const length = (s) => [...s.replace(/\s/g, "")].length;
export const cardLimit = (s) => length(s) <= 40 ? 2 : length(s) <= 120 ? 4 : 6;
export const unquoteAsk = (ask) => ask.replace(/[「」“”"]/gu, "").trim();
export const INTERVIEW_STAGES = ["context", "moment", "arc", "answer"];
const reporterAside = /(?:为什么问(?:这个(?:问题)?|这题|这种问题)|问这个(?:问题)?干[嘛吗]|你(?:是不是卡住了|有点笨笨的)|这还用问(?:吗)?|问这么多干嘛|别问这么细)/u;
const reportedSpeech = /(?:我|他|她|对方|朋友|同学|老师|同事)(?:就|当时)?(?:说|问|回|吐槽)(?:了句|了一句|了)?[：:\s「“]/u;

export function redactRound(round, reportedMeta, { unreviewed = false } = {}) {
  const raw = round.a;
  const patterns = raw.split(/[，,。！？!?；;\n]+/u);
  const known = [];
  for (const [index, part] of patterns.entries()) {
    if (!reporterAside.test(part) || reportedSpeech.test(part)) continue;
    known.push(part);
    const following = patterns[index + 1];
    if (/^\s*(?:肯定|当然)(?:就)?是我自己(?:啊|呀|吧)?\s*$/u.test(following || "")) known.push(following);
  }
  const meta = texts([...(Array.isArray(reportedMeta) ? reportedMeta : [reportedMeta]), ...known], 3000, 24)
    .filter((quote) => raw.includes(quote)).sort((a, b) => b.length - a.length);
  const a = unreviewed ? "" : experienceText(raw, meta);
  return { ...round, a, meta, ...(bare(a) ? {} : { metaOnly: Boolean(meta.length) || unreviewed }) };
}
const answerExcerpt = (a) => a.trim().match(/(?:^|[。！？!?\n]\s*)(?:对我来说|我的答案是|我(?:对这道题的)?回答(?:是|就是))[，,：:\s]*([^。！？!?\n]+[。！？!?]?)/u)?.[1] || "";

export function recapQuotes(cards, turns, offset, wrapUp) {
  const types = { 场景: 3, 经过: 3, 细节: 2, 观点: 1, 感受: 0 };
  const latest = offset + turns.length;
  const candidates = cards.flatMap((card) => {
    const source = turns[card.turn - offset - 1];
    if ((!wrapUp && card.turn < latest - 3) || !sourceTurn(source)) return [];
    let quote = card.quote.trim();
    if (emptyCardQuote(quote) || !source.a.includes(quote)) return [];
    // 若摘出来的原话以连词开头（如「但是还是咬牙在坚持」）或过短，尝试从同一轮原话里补全成完整的一句，仍保持 100% 用户原话。
    if (/^(?:但是|但|不过|可是|然而|所以|因此|而且|并且|然后|于是|就是|因为)/u.test(quote) || [...quote].length < 10) {
      const fullSentence = source.a
        .split(/(?<=[。！？!?\n])/u)
        .map((s) => s.trim())
        .find((s) => s.includes(quote));
      if (fullSentence && [...fullSentence].length <= 56) quote = fullSentence;
    }
    const excerpt = [...quote].length <= 56 ? quote
      : quote.match(/^[^。！？；\n]{12,55}[。！？；\n]/u)?.[0].trim() || [...quote].slice(0, 56).join("").trimEnd();
    return emptyCardQuote(excerpt) || isEmptyExperience(bare(excerpt)) ? [] : [{ ...card, excerpt }];
  });
  // 优先展示具体场景/经过（concrete），避免把开头泛泛的背景动作单独拎出来。
  const score = (card) => (card.concrete ? 20 : 0) + (types[card.type] ?? 0) * 8 + Math.min(length(bare(card.excerpt)), 40);
  candidates.sort((a, b) => score(b) - score(a) || b.turn - a.turn);
  if (wrapUp) {
    const answer = candidates.filter((c) => c.answer).reduce((best, card) => !best || card.turn > best.turn ? card : best, null);
    const event = candidates.find((c) => !c.answer && (c.type === "场景" || c.type === "经过"));
    const feeling = candidates.find((c) => !c.answer && c !== event && c.turn !== event?.turn && (c.type === "感受" || c.type === "观点"));
    const picked = [event, feeling, answer].filter(Boolean);
    if (picked.length < 2) {
      const extra = candidates.find((c) => !picked.some((p) => p.excerpt === c.excerpt));
      if (extra) picked.push(extra);
    }
    return [...new Set(picked.sort((a, b) => a.turn - b.turn).map((c) => c.excerpt))];
  }
  const unique = new Map();
  for (const card of candidates) if (!unique.has(card.turn)) unique.set(card.turn, card);
  if (unique.size < 2) return [];
  const selected = [...unique.values()].slice(0, 3);
  if (selected.length === 2) {
    const extra = candidates.find((card) => !selected.some((pick) => pick.excerpt === card.excerpt));
    if (extra) selected.push(extra);
  }
  const excerpts = [...new Set(selected.sort((a, b) => a.turn - b.turn).map((card) => card.excerpt))];
  return excerpts.length >= 2 ? excerpts : [];
}

export function normalizeNotes(raw) {
  return {
    facts: list(raw?.facts).map((item) => ({ t: number(item?.t), text: clean(item?.text, 500) })).filter((item) => item.t && item.text).slice(-240),
    stage: INTERVIEW_STAGES.includes(raw?.stage) ? raw.stage : "context",
    stageAsked: number(raw?.stageAsked),
    context: texts(raw?.context, 300, 12),
    momentThought: texts(raw?.momentThought, 300, 12),
    arc: texts(raw?.arc, 300, 12),
    extra: raw?.extra === true,
    extraAsked: number(raw?.extraAsked) % 2,
    promptMoreShown: raw?.promptMoreShown === true,
    closingExempt: raw?.closingExempt === true,
    metaByTurn: Object.fromEntries(Object.entries(raw?.metaByTurn || {}).filter(([t, quotes]) => /^\d+$/.test(t) && Array.isArray(quotes))
      .slice(-80).map(([t, quotes]) => [t, texts(quotes, 3000, 24)])),
    threads: list(raw?.threads).map((item) => ({
      id: clean(item?.id, 20), text: clean(item?.text, 150), t: number(item?.t),
      status: item?.status === "done" || number(item?.asks) >= 3 ? "done" : "open", asks: Math.min(3, number(item?.asks)),
      relevant: item?.relevant === true,
    })).filter((item) => /^h\d+$/.test(item.id) && item.text && item.t).slice(-160),
    asked: list(raw?.asked).map((item) => ({
      t: number(item?.t), topic: clean(item?.topic, 10), q: clean(item?.q, 600), ack: clean(item?.ack, 400), ask: clean(item?.ask, 200), fallback: item?.fallback === true,
    })).filter((item) => item.t && item.q).slice(-80),
    avoid: texts(raw?.avoid, 150, 80),
    skeleton: Object.fromEntries(keys.map((key) => [key, raw?.skeleton?.[key] === true])),
    lastSummaryAt: number(raw?.lastSummaryAt),
    shortStreak: number(raw?.shortStreak),
    ...(typeof raw?.lastAckRepeat === "boolean" ? { lastAckRepeat: raw.lastAckRepeat } : {}),
    spoken: list(raw?.spoken).map((item) => ({
      ack: clean(item?.ack, 400), ask: clean(item?.ask, 200), q: clean(item?.q, 600), fallback: item?.fallback === true,
    })).filter((item) => item.q).slice(-4),
    ...(number(raw?.lastWrapAt) ? { lastWrapAt: raw.lastWrapAt } : {}),
    ...(list(raw?.missedTurns).length ? { listenMissed: true, missedTurns: [...new Set(list(raw.missedTurns).map(number).filter(Boolean))].slice(-40) } : {}),
  };
}

export function mergeNotes(notes, out, round, t, { isAnswerStage = false } = {}) {
  const { q, a, skipped } = round;
  recordQuestion(notes, q, t, out.askedTopic);
  if (round.meta?.length) notes.metaByTurn[t] = round.meta;
  const firstHand = !skipped && !out.unclear && !round.metaOnly && !round.fromOption && Boolean(bare(a));
  const exact = (quote) => a.includes(quote) && !emptyCardQuote(quote);
  if (firstHand) {
    for (const field of ["context", "momentThought", "arc"]) {
      notes[field] = [...new Set([...notes[field], ...texts(out[field], 300, 6).filter(exact)])].slice(-12);
    }
  }
  // 无法理解的原话不进事实和进度，避免记者沿着猜出来的意思往下问。
  if (firstHand) {
    for (const text of texts(out.facts, 500, 6)) {
      if (round.meta?.length && !exact(text)) continue;
      if (!notes.facts.some((fact) => bare(fact.text) === bare(text))) notes.facts.push({ t, text });
    }
    for (const key of keys) notes.skeleton[key] ||= out.skeleton?.[key] === true;
    if (!round.fromOption && (answerExcerpt(a) || (isAnswerStage && !out.done && !isEmptyExperience(bare(a))))) {
      notes.skeleton.answer = true;
    }
  }
  notes.shortStreak = ["vague", "none", "refuse"].includes(out.answered) || skipped || length(a) < 6 ? notes.shortStreak + 1 : 0;

  const closed = new Set(list(out.closedThreads));
  for (const thread of notes.threads) {
    if (thread.t >= t || thread.status !== "open") continue;
    if (thread.id === out.followedThread) thread.asks++;
    if (thread.asks >= 3 || closed.has(thread.id)) thread.status = "done";
  }
  if (firstHand) {
    let next = Math.max(0, ...notes.threads.map(({ id }) => Number(id.slice(1)))) + 1;
    for (const item of list(out.newThreads).slice(0, 6)) {
      const text = clean(item?.text, 150);
      const phrase = bare(text);
      if (!phrase || !exact(text) || notes.threads.some((thread) => bare(thread.text) === phrase)) continue;
      notes.threads.push({ id: `h${next++}`, text, t, status: "open", asks: 0, relevant: item.relevant === true });
    }
  }
  for (const direction of texts(out.avoid, 150, 6)) {
    if (!notes.avoid.includes(direction)) notes.avoid.push(direction);
  }
  if (notes.missedTurns) notes.missedTurns = notes.missedTurns.filter((n) => n !== t);
}

export function recordQuestion(notes, q, t, topic) {
  if (!q) return;
  const previous = notes.asked.find((item) => item.t === t);
  const label = clean(topic, 10);
  if (previous) {
    if (label) previous.topic = label;
  } else {
    const spoken = notes.spoken.findLast((item) => item.q === q);
    // 12/5：长期保存「接」的原文，跨过最近三轮也能识别完全重复的接话。
    notes.asked.push({ t, topic: label, q, ack: spoken?.ack || "", ask: spoken?.ask || "", fallback: spoken?.fallback || false });
  }
}

export function cardsForRound(out, turns, existing, index, offset, { isAnswerStage = false } = {}) {
  const round = turns[index];
  if (round.skipped || round.fromOption || round.metaOnly || out.unclear || isEmptyExperience(bare(round.a))) return [];
  const word = bare(round.a);
  // 12/5：模型识别到具体事实却没抽卡时，可以用短答的整句原文补一张。
  const emptyReply = /^(?:对|对的|是|是的|不是|没|没有|嗯+|哦+|好|行|不了|不知道|不记得(?:了)?|记不清(?:了)?|说不上(?:来)?|没有了|没了|就这些(?:了)?|说完了|没(?:有)?什么(?:好说的)?|没啥好说的(?:了)?)$/u;
  const shortFact = !out.done && ["full", "vague"].includes(out.answered) && [...word].length >= 2 && [...word].length <= 12 && !emptyReply.test(word)
    && list(out.facts).some((fact) => typeof fact === "string" && bare(fact).includes(word));
  // 12/5：用户明确亮出自己的答案时，即使模型漏标，也把那句对应到原话卡上。
  const directAnswer = answerExcerpt(round.a);
  const source = list(out.cards).filter((card) => typeof card?.quote === "string" && round.a.includes(card.quote.trim().replace(/^[「“"']+|[」”"']+$/g, "")));
  const raw = directAnswer ? [{ quote: directAnswer, type: "观点", slot: null, answer: true }, ...source]
    : source.length ? source : shortFact ? [{ quote: round.a.trim(), type: "经过", slot: null }] : [];
  const checked = checkCards(raw, turns, {
    existing: existing.map((card) => ({ ...card, turn: card.turn - offset })),
    only: [index + 1],
    maxPerTurn: cardLimit(round.a),
  }).cards.map(({ answer, ...card }) => ({ ...card, turn: card.turn + offset,
    ...(source.some((item) => item.concrete === true && item.quote.includes(card.quote)) && ["场景", "经过"].includes(card.type) ? { concrete: true } : {}),
    ...((answer && out.skeleton?.answer === true || directAnswer && bare(directAnswer).includes(bare(card.quote))) ? { answer: true } : {}),
  }));
  // 收尾问「用一两句话回答原题」时，如果模型漏标 answer，把这一轮最长的一张卡兜底标为 answer。
  if (isAnswerStage && !out.done && checked.length && !checked.some((card) => card.answer)) {
    const primary = checked.reduce((best, card) => length(card.quote) > length(best.quote) ? card : best, checked[0]);
    primary.answer = true;
  }
  return checked;
}

function pairs(s) {
  const chars = [...bare(s)];
  return new Set(chars.slice(1).map((char, i) => chars[i] + char));
}

export function questionSimilarity(a, b) {
  const left = pairs(a);
  const right = pairs(b);
  const common = [...left].filter((pair) => right.has(pair)).length;
  return common / (left.size + right.size - common) || 0;
}
