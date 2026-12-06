// 12/5：采访 v2 先听、再决定方向，最后由记者组织语言；整轮共用一份时间预算。
import { config } from "../config.js";
import { Errors } from "../lib/errors.js";
import { RISK_WORDS } from "../features/material.js";
import { CARD_RULES, usableCards } from "./cards.js";
import { cardLimit, cardsForRound, mergeNotes, normalizeNotes, recapQuotes, recordQuestion, redactRound, SKELETON, unquoteAsk } from "./interview2-notes.js";
import { boundedChat, explicitDone, talk } from "./interview2-talk.js";
import { CARE_CRISIS } from "./routes.js";
import { directInterview, MOVES } from "./interview-director.js";
import { materialStatus } from "../../public/interview-material.js";
export { directInterview } from "./interview-director.js";

const FLASH = "deepseek-flash";
const ANSWERED = ["full", "vague", "none", "offtopic", "refuse"];
const LISTEN_SYSTEM = `你是记者的助手，逐轮处理用户的原话，只记录有根据的事情。把输入里的所有 rounds 都依次处理（包括上次没来得及记的回答），只输出 JSON 对象：
{"rounds":[{"t":1,"risk":"none","unclear":false,"answered":"full","done":false,"annoyed":false,"meta":[],"context":[],"momentThought":[],"arc":[],"cards":[],"facts":[],"newThreads":[],"closedThreads":[],"followedThread":null,"askedTopic":"","avoid":[],"skeleton":{}}]}
每个输入轮次对应一个输出，t 原样返回。以下是字段的含义：
- risk：仅在用户明确说有结束生命的打算或计划，或正在伤害自己时写 crisis。抱怨、发泄压力、回忆过去感受、拿不准时都写 none。
- unclear：乱按字母、和上一问对不上且猜不出意思的一两个字才写 true。笑声、语气词、表情、缩写、英文和能理解的短答写 false，拿不准也写 false。写 true 时不要猜意思，不记卡、事实、线头或进度。
- answered：回到上一问且讲清了写 full，答了但笼统写 vague，没答或跳过写 none，答非所问写 offtopic，明确不愿聊写 refuse。
- done：用户在说这场采访没什么要讲了（「没了」「就这些」「说完了」「没啥好说的」）才写 true；仅仅想不起某一小段不算。
- annoyed：用户不耐烦、嫌问题问得多或吐槽记者时写 true，例如「问这么多干嘛」「你是不是卡住了」「笨笨的」「别问这么细」。
- meta：原样摘出对记者说的部分，如「为什么问这个问题，肯定就是我自己啊」「你有点笨笨的」「这还用问」。混合回答只摘旁白，数组。旁白不进事实、进度、卡片或线头。「为什么问」可以只是质疑一问，不等于不耐烦。
- context：原样摘背景事实。例如「考计算机，准备了八个月」「白天都是课，晚上才有我的时间」。立场题记录他自己的立场和理由。单说结果或态度词不算。
- momentThought：原样摘具体那一次当时的念头或感受，泛泛心情不算。「激动地挥拳」「我当时心里想」后面的内容可以用。
- arc：原样摘与题目相关的前因、实际变化/后果、踩坑与调整后的经验，或立场题里对利弊的权衡、改变条件与对另一边人的看法。无关未来计划、旅行地点不算。
- facts：用他的原话或最贴近原话记这轮新知道的事。像「对」「没有」这样能理解的确认，也记下最贴近回答的意思，不添记者猜测的细节。
- newThreads：每条为 {"text":"用户原话","relevant":true}。有关题目核心或当前阶段才写 true；例如上岸后想旅游及旅游目的地写 false。已有线头不要重复记。
- closedThreads：已经聊透或他不想聊的 open 线头 id。followedThread：在给出的 openThreads 里按意思匹配上一问的实际追问，即使记者换了说法也写对应 id。只是接话提到这个说法、实际上问别的，或者没有追问时写 null。
- askedTopic：记者实际问的话题，10 字以内，没有提问就留空。avoid：用户明确不想聊的方向。
- skeleton：按这一轮的内容给已经聊到的格写 true，其余写 false。${Object.entries(SKELETON).map(([key, label]) => `${key} 是${label}`).join("；")}。
- cards：跳过、unclear、危机或 fromOption 为 true 时都是空数组；点选轮的 moment、answer 也留 false。回答再短，只要有实际内容，也要出 1 张卡，例如「愣了一下」「第一个告诉了我妈」。单独的「对」「没有」「嗯」不出卡。用户亲自用一句话总结对知乎问题的回答时，把那一句单独摘为卡片且附上 answer:true，只给这一种卡加 answer。场景或经过有具体的动作、可以看见的细节或明确发生的事件时，给该卡 concrete:true；泛泛结果、习惯、感受、不清楚做什么的笼统描述不给。每轮最多记该轮 maxCards 张，遵循下列规则。

${CARD_RULES.replace("一轮最多 3 张；", "每轮以 maxCards 为上限；")}`;

async function listen({ question, profile, notes, rounds, timeoutMs, tag }) {
  const out = await boundedChat({ model: FLASH, json: true, temperature: 0, tag: `${tag}·记笔记`, messages: [
    { role: "system", content: LISTEN_SYSTEM },
    { role: "user", content: JSON.stringify({
      question, core: profile.core, stance: profile.stance, arcDirection: profile.arcDirection,
      notes: { facts: notes.facts, avoid: notes.avoid, skeleton: notes.skeleton, stage: notes.stage },
      openThreads: notes.threads.filter((thread) => thread.status === "open" && thread.relevant),
      rounds: rounds.map(({ t, round }) => ({
        t, q: round.q, a: round.skipped ? "（跳过了这个问题）" : round.a, skipped: round.skipped,
        fromOption: round.fromOption === true, maxCards: cardLimit(round.a),
      })),
    }) },
  ] }, timeoutMs);
  const each = rounds.map(({ t }) => out?.rounds?.find?.((item) => item?.t === t));
  if (each.some((item) => !["none", "crisis"].includes(item?.risk) || typeof item.unclear !== "boolean" || !ANSWERED.includes(item.answered))) throw Errors.llmFormat();
  return each;
}

export async function interviewStep2({ question, turns, cards = [], profile: rawProfile, notes: rawNotes, history = turns, offset = 0, answeredCount = turns.filter((t) => !t.skipped).length, tag = "采访 v2", debug = config.debugLlm }) {
  const started = performance.now();
  const deadline = started + 12_000;
  const remaining = () => deadline - performance.now();
  const notes = normalizeNotes(rawNotes);
  const last = turns.at(-1);
  const t = offset + turns.length;
  const profile = {
    core: String(rawProfile?.core || question).slice(0, 300),
    stance: Boolean(rawProfile?.stance),
    contextAsk: unquoteAsk(String(rawProfile?.contextAsk || "")).slice(0, 80),
    momentAsk: unquoteAsk(String(rawProfile?.momentAsk || "")).slice(0, 80),
    arcDirection: rawProfile?.arcDirection,
    habit: rawProfile?.habit === true,
    examples: Array.isArray(rawProfile?.examples) ? rawProfile.examples.slice(0, 3).map((item) => String(item?.text || "").slice(0, 300)) : [],
  };
  cards = usableCards(cards, turns, offset);
  const result = ({ ack = "", ask = "", options = [], ...extra }) => ({
    version: 2, risk: "none", crisis: false, unclear: false, cards: [], notes: normalizeNotes(notes), skeleton: { ...notes.skeleton },
    target: null, ack, ask, question: ack + ask, options, suggestDraft: false, wrapUp: false, ...extra,
  });
  if (!last) {
    const first = rawProfile?.stance || rawProfile?.opener;
    const ack = String(rawProfile?.lead || "").trim().slice(0, 20).replace(/([^。！？!?])$/, "$1。");
    const opener = unquoteAsk(profile.contextAsk || String(first?.ask || "")).slice(0, 80);
    const ask = opener && !/在做什么|在干嘛|在哪/u.test(opener) ? opener : "这件事最初是怎么开始的？";
    const instruction = { stage: "context", move: MOVES.invite, anchor: ask };
    notes.stageAsked = 1;
    notes.spoken.push({ ack, ask, q: ack + ask });
    return result({ ack, ask, target: "core", instruction });
  }

  notes.missedTurns = (notes.missedTurns || []).filter((n) => n > offset && n < t);
  const rounds = [...notes.missedTurns, t].sort((a, b) => a - b).map((n) => ({ t: n, index: n - offset - 1, round: turns[n - offset - 1] }));
  let heard = { answered: "offtopic", unclear: false, done: false, annoyed: false };
  let heardRounds = [];
  let listenError;
  try {
    heardRounds = await listen({ question, profile, notes, rounds, timeoutMs: Math.max(1, Math.floor(Math.min(5000, remaining()))), tag });
    heard = heardRounds.at(-1);
  } catch (error) {
    listenError = error;
    notes.missedTurns.push(t);
    recordQuestion(notes, last.q, t);
  }
  const listenMissed = Boolean(listenError);
  const listenMs = Math.round(performance.now() - started);
  if (!last.skipped && explicitDone(last.a)) heard.done = true;
  const debugInfo = (instruction, spoken = {}) => debug ? { debug: {
    hint: instruction?.anchor || "", instruction, answered: heard.answered, ms: { listen: listenMs, talk: spoken.talkMs || 0 },
    talkModel: spoken.talkModel || null, talkFallback: spoken.talkFallback || false, talkTimeout: spoken.talkTimeout || false,
    done: heard.done === true, annoyed: heard.annoyed === true, followedThread: heard.followedThread || null,
    openThreads: notes.threads.filter((thread) => thread.status === "open").map(({ id, text, asks }) => ({ id, text, asks })),
    fallbackReason: spoken.fallbackReason || "", rawAttempts: spoken.rawAttempts || [], usedFallbackSentence: spoken.usedFallbackSentence || false,
    recoverySkipped: spoken.recoverySkipped || "",
  } } : {};
  const riskFallback = listenMissed && !last.skipped && RISK_WORDS.some((word) => last.a.includes(word));
  if (riskFallback || heardRounds.some((item) => item.risk === "crisis")) {
    return result({ ack: CARE_CRISIS.question, risk: "crisis", crisis: true, ...(listenMissed ? { listenMissed } : {}), ...debugInfo(null) });
  }

  const fresh = [];
  const reviewed = new Map(heardRounds.map((item, i) => [rounds[i].t, item]));
  const safeTurns = turns.map((round, i) => {
    const n = offset + i + 1;
    const item = reviewed.get(n);
    return redactRound({ ...round, unclear: item ? item.unclear : round.unclear }, item?.meta ?? notes.metaByTurn[n],
      { unreviewed: !item && notes.missedTurns.includes(n) });
  });
  heardRounds.forEach((item, i) => {
    const { index, t: roundNumber } = rounds[i];
    const isAnswerStage = roundNumber === t && notes.stage === "answer";
    mergeNotes(notes, item, safeTurns[index], roundNumber, { isAnswerStage });
    fresh.push(...cardsForRound(item, safeTurns, [...cards, ...fresh], index, offset, { isAnswerStage }));
  });
  const allCards = [...cards, ...fresh].filter((card) => {
    const source = safeTurns[card.turn - offset - 1];
    if (source) return !source.unclear && source.a.includes(card.quote);
    const prior = history[card.turn - (offset + turns.length - history.length) - 1];
    return prior && redactRound(prior, notes.metaByTurn[card.turn]).a.includes(card.quote);
  });
  notes.skeleton.moment ||= allCards.some((card) => card.concrete);
  notes.skeleton.core ||= notes.context.length > 0;
  notes.skeleton.after ||= notes.arc.length > 0;
  const safeHistory = [...history.slice(0, history.length - turns.length), ...safeTurns];
  const material = materialStatus(safeHistory, allCards, notes.metaByTurn, offset + turns.length - safeHistory.length);
  const recapDue = answeredCount >= 4 && answeredCount - notes.lastSummaryAt >= 4;
  const concreteQuote = allCards.findLast((card) => card.concrete && ["场景", "经过"].includes(card.type))?.quote;
  const direction = directInterview({ question, profile, notes, heard, last: safeTurns.at(-1), answeredCount, material: { ...material, concreteQuote }, recapDue, t });
  direction.arcDirection = profile.arcDirection;
  direction.core = profile.core + question;
  const { stage, move, anchor, wrapUp } = direction;
  const instruction = { stage, move, anchor };
  const recap = wrapUp || direction.summarize ? recapQuotes(allCards, safeTurns, offset, wrapUp) : [];
  direction.summarize = !wrapUp && recap.length > 0;
  const lastMeta = safeTurns.at(-1)?.meta || [];
  const talkStarted = performance.now();
  const { line, talkError, ...spoken } = wrapUp ? { line: { ack: "", ask: "", options: [] } }
    : await talk({ question, turns: safeTurns, notes, heard, direction, remaining, tag, examples: profile.examples, lastMeta });
  // 两边都没能工作时，用 v1 同样的错误响应，让客户端重试同一轮。
  if (listenError && talkError) {
    throw ["NO_KEY", "QUOTA_EXCEEDED"].includes(listenError.code) ? listenError : talkError;
  }
  if (direction.summarize) notes.lastSummaryAt = answeredCount;
  if (direction.supplement) notes.promptMoreShown = true;
  if (notes.extra && !wrapUp && stage !== "answer") notes.extraAsked = (notes.extraAsked + 1) % 2;
  if (wrapUp) {
    notes.lastAckRepeat = false;
    notes.lastWrapAt = t;
  }
  notes.stageAsked = stage === notes.stage ? notes.stageAsked + Number(!wrapUp) : Number(!wrapUp);
  notes.stage = stage;
  notes.spoken.push({ ack: line.ack, ask: line.ask, q: line.ack + line.ask, fallback: spoken.usedFallbackSentence });
  return result({ ...line, instruction, material, unclear: heard.unclear, cards: fresh, target: direction.target, suggestDraft: material.enough, wrapUp,
    ...(recap.length || wrapUp ? { recap } : {}), ...(listenMissed ? { listenMissed } : {}),
    ...debugInfo(instruction, { ...spoken, talkMs: wrapUp ? 0 : Math.round(performance.now() - talkStarted) }) });
}
