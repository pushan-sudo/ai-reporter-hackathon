// 12/5：说话的校验、改写和回退都共用采访的时间预算。
import { config } from "../config.js";
import { Errors } from "../lib/errors.js";
import { chat } from "../lib/llm.js";
import { bare, length, questionSimilarity, unquoteAsk } from "./interview2-notes.js";
import { PERSONA, EXAMPLES } from "./persona.js";
import { MOVES } from "./interview-director.js";
import { isYesNo } from "./routes.js";

const FLASH = "deepseek-flash";
const OLD_FALLBACK = "这件事你还想多说哪一部分";
const COMMENT = /挺真实|挺扎|挺实在|有画面感|挺具体|挺准|挺狠|挺反常识|听着踏实|说得实在|有意思|挺完整|挺多人|挺妙|细节太好了|我太懂了|我也是|我(?:也|曾经)(?:遇到|经历|碰到)过|(?:很多|不少|大多数)人.{0,6}(?:都|也)(?:有|会|这样)/u;
const EXTREME = /崩溃|最崩|崩了|(?:坚持|撑|熬|扛)不下去|撑不住|最难熬|绝望/gu;
const QUOTES_AND_DASH = /[「」『』]|——+/gu;
const CONFIRMATION = /(?:没说错吧|没理解错吧|没记错吧|我(?:说|理解|记)得对吗|(?:^|[，,：:\s])(?:对吗|是这样吗))[？?]+[」』”’）)]*$/u;
const GUESSING_ACK = /(?:那)?(?:应该|大概|估计|肯定|八成)(?:是|会|挺|很)|看来.{0,6}(?:你|这|其实|没|挺|很|是)|说明(?:你|这)/u;
const SELF_EXPLAIN_ACK = /我就(?:顺着|想顺着|随便)|我(?:之所以|这么|这样)问|我问这个(?:是|只是)/u;

export function explicitDone(text) {
  return /(?:^|[，。！？；,!;]\s*)(?:(?:嗯|呃)[，,]?\s*)?(?:(?:差不多|基本|大概)[就也]?\s*)?(?:没了|就这些(?:了)?|说完了|没啥好说的(?:了)?|没什么(?:要|好|想)说的(?:了)?|没有(?:了|什么要说的了))[。！？.!?\s]*$/.test(text.trim());
}

export async function boundedChat(args, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      chat({ ...args, timeoutMs, thinking: false, retryJson: false }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Errors.timeout()), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// 12/5：模型有时直接像记者一样说话，能拆出来就保留它的原句。
export function parseTalk(raw, { allowOptions = false, wrapUp = false } = {}) {
  const fields = {};
  const labels = [...raw.matchAll(/(?:^|(?<=[\s。！？!?]))\*{0,2}(接|问|选项|参考)\*{0,2}[ \t]*[:：][ \t]*\*{0,2}/gu)];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    fields[label[1]] = raw.slice(label.index + label[0].length, labels[i + 1]?.index).replace(/(?:\*{1,2}|```)[\s]*$/g, "").trim();
  }
  // 12/5：模型往往直接写完接话，再单独标「问」。保留前面的原文。
  if (!Object.hasOwn(fields, "接") && Object.hasOwn(fields, "问")) fields.接 = raw.slice(0, labels[0].index).trim();
  const options = allowOptions ? [...new Set((fields.选项 || "").split(/[｜|]/).map((o) => o.trim()).filter((o) => o && [...o].length <= 8))].slice(0, 3) : [];
  if (!Object.hasOwn(fields, "接") && !Object.hasOwn(fields, "问")) {
    const optionLabel = labels.find((label) => label[1] === "选项" || label[1] === "参考");
    const plain = raw.slice(0, optionLabel?.index).trim();
    if (wrapUp) fields.接 = plain;
    else {
      const questions = [...plain.matchAll(/[^\n。！？!?]+[？?]+/gu)];
      const last = questions.at(-1);
      const previous = questions.at(-2);
      if (last) {
        const combined = /^\s*还是/.test(last[0]) && previous && !plain.slice(previous.index + previous[0].length, last.index).trim();
        const start = combined ? previous.index : last.index;
        fields.接 = plain.slice(0, start).trim();
        fields.问 = plain.slice(start, last.index + last[0].length).trim();
      } else fields.问 = plain;
    }
  }
  if (wrapUp) return { ack: fields.接 || "", ask: "", options: [] };
  const reference = /^\d+$/.test(fields.参考 || "") ? Number(fields.参考) : 0;
  return { ack: fields.接 || "", ask: unquoteAsk(fields.问 || ""), options: options.length >= 2 ? options : [], ...(reference ? { reference } : {}) };
}

export function isEitherOr(question) {
  const choice = question.match(/([^。！!；;\n]+?)还是([^。！？!?；;\n]+)/u);
  if (!choice) return false;
  const left = choice[1].trim().replace(/^(?:(?:那时候|那次|那会儿|当时|后来|现在|最后|那|其实|觉得|你|他|她|我)[，,、\s]*)+/, "");
  return Boolean(bare(left));
}

export function isTalkYesNo(ask) {
  return isFeelingTagQuestion(ask) || (!/有没有.{0,4}(?:哪|什么)/.test(ask) && !isEitherOr(ask) && isYesNo(ask));
}

const isFeelingTagQuestion = (ask) => /吧[？?]+\s*$/u.test(ask) && /解气|开心|难受|爽|累|委屈|紧张/u.test(ask);

function similarQuestion(ask, notes) {
  return notes.asked.slice(-4).find(({ q, ask: previousAsk, fallback }) => {
    const previous = previousAsk || q;
    return bare(previous) === bare(ask) || (!fallback && !bare(previous).includes(OLD_FALLBACK) && questionSimilarity(ask, previous) > 0.65);
  });
}

const usesNewExtreme = (ask, said) => [...ask.matchAll(EXTREME)].some(([word]) => !said.some((answer) => answer.includes(word)));

export function checkTalk(line, notes, direction, said = []) {
  if (!line.ask) return "「问」为空";
  if (!/[？?]$|^(?:说说|讲讲|聊聊|请说|请讲|请聊)/u.test(line.ask)) return "请写一个完整的问句或开放邀请";
  if (offStage(line.ask, direction, notes, said)) return "问题跑题了，请围绕本轮目标和题目核心提问";
  if (isFeelingTagQuestion(line.ask)) return "替用户猜了感受，只能答是或不是，换成开放问法";
  if (CONFIRMATION.test(line.ask)) return "要问一个还没问过的新问题，不能只确认说得对不对";
  if (usesNewExtreme(line.ask, said)) return "用户没说过这种极端感受，换成中性问法";
  if (length(line.ask) > 38) return "尽量在 38 字内，只问一件事，把铺垫放到「接」里";
  const same = similarQuestion(line.ask, notes);
  if (same) return `和第 ${same.t} 轮问过的「${same.ask || same.q}」太像了`;
  if (direction.move !== MOVES.expand && isTalkYesNo(line.ask)) return "只能答是或不是，换成开放问法";
  const previous = notes.asked.at(-1);
  if (previous && isEitherOr(previous.ask || previous.q) && isEitherOr(line.ask)) return "连续两轮都是二选一，换成开放问法";
  return "";
}

// 只保留最必要的跑题红线；收尾问允许自然总结表达，用户自己说过的词不再被 sideTopic 误杀。
function offStage(ask, direction, notes, said = []) {
  const key = bare(ask);
  const anchor = bare(direction.anchor || "");
  if (direction.fallback?.some((question) => bare(question) === key)) return false;

  const strictFinal = /一两句话|一句话回答|两句话回答|怎么回答(?:这道|这题)/u.test(ask);
  const naturalFinal = /一两句|一句话|两句话|用你自己的话|怎么(?:回答|形容|概括|总结)|对你来说.*是什么/u.test(ask);
  if (direction.move === MOVES.answer) return !naturalFinal;
  if (strictFinal) return true;

  const sideTopic = /旅行|旅游|新疆|实习|简历|外卖/u;
  const scope = direction.core || "";
  const saidText = said.join("");
  if (sideTopic.test(ask) && ![...ask.matchAll(new RegExp(sideTopic.source, "gu"))].every(([word]) =>
    scope.includes(word) || saidText.includes(word) || anchor.includes(word),
  )) return true;

  const irrelevant = notes.threads.filter((thread) => !thread.relevant).some(({ text }) => {
    const phrase = bare(text);
    return phrase.length >= 2 && (key.includes(phrase) || questionSimilarity(key, phrase) >= 0.35);
  });
  if (irrelevant) return true;

  if (direction.stage === "moment" && /之后.*(?:计划|打算)|以后想|下一步想|想去哪/u.test(ask)) return true;
  if (direction.stage === "arc" && /想去哪|有什么计划|打算去|有没有打算|准备去哪/u.test(ask)) return true;
  return false;
}

function localFallback(direction, notes) {
  const candidates = direction.fallback || [];
  const seen = notes.asked.map(({ ask, q }) => bare(ask || q));
  const distinct = (question) => seen.every((previous) => previous !== bare(question) && questionSimilarity(question, previous) < 0.52);
  const ask = candidates.find(distinct) || candidates.find((question) => !seen.includes(bare(question))) || candidates[0] || "";
  return { ack: "", ask, options: [] };
}

const sentencesOf = (text) => text.match(/[^\n。！？!?；;]+(?:[。！？!?；;]+[」』”’）)]*)?|[。！？!?；;]+[」』”’）)]*|\n+/gu) || [];
const recapWords = /^(?:我捋一下|我记一下|小结一下)[:：]/u;
const copyWithI = (ack, answer) => {
  const source = bare(answer || "");
  return ack.split(/[，,。！？!?；;、：:\n]/u).map(bare).some((part) => part.length > 2 && part.includes("我") && source.includes(part));
};
const echo = (ack, answer) => {
  const chars = [...bare(ack || "")];
  if (chars.length <= 6) return false;
  const available = new Map();
  for (const c of bare(answer || "")) available.set(c, (available.get(c) || 0) + 1);
  let shared = 0;
  for (const c of chars) {
    const n = available.get(c) || 0;
    if (n) { shared++; available.set(c, n - 1); }
  }
  return shared / chars.length > 0.88;
};

function finishTalk(line, notes, direction, turns, said) {
  if (direction.summarize) {
    notes.lastAckRepeat = false;
    return { ask: line.ask, ack: "", options: [], target: line.target };
  }
  const last = turns.at(-1);
  const clean = line.ack.replace(QUOTES_AND_DASH, "").trim();
  // 12/5：去掉引号和破折号。如果那是把引用硬接上另一句的唯一连接，就省掉这句。
  const detached = /[」』]\s*——+\s*[\p{L}\p{N}]|(?:[：:，,]|^)[ \t]*——+\s*$/u;
  const assumptions = /坐不住|够累|被安排/gu;
  let ack = sentencesOf(line.ack).map((raw) => {
    const part = raw.replace(QUOTES_AND_DASH, "").trim();
    if (!bare(part) || detached.test(raw.trim()) || (/^[，、：:；;]|[，、：:；;]$/u.test(part) && raw !== part)) return "";
    if (/[？?]/.test(part) && !CONFIRMATION.test(part)) return "";
    if (COMMENT.test(part) || GUESSING_ACK.test(part) || SELF_EXPLAIN_ACK.test(part)) return "";
    if ([...part.matchAll(assumptions)].some(([word]) => !said.some((answer) => answer.includes(word)))) return "";
    return part;
  }).join("");
  if (recapWords.test(clean)) ack = "";
  if (last.fromOption) {
    const option = last.a.trim();
    ack = option && option === option.replace(QUOTES_AND_DASH, "") && bare(clean) === bare(option) ? option : "";
  }
  const echoed = echo(ack, last.a);
  const previousEcho = notes.lastAckRepeat ?? echo(notes.spoken.at(-1)?.ack, turns.at(-2)?.a);
  const repeated = ack && [...notes.asked, ...notes.spoken].some((item) => bare(item.ack || "") === bare(ack));
  if (copyWithI(line.ack, last.a) || repeated || (echoed && previousEcho)) ack = "";
  notes.lastAckRepeat = Boolean(ack && echoed);
  return { ...line, ack };
}

export async function talk({ question, turns, notes, heard, direction, remaining, tag, examples = [], lastMeta = [] }) {
  const last = turns.at(-1);
  const said = turns.filter((turn) => !turn.skipped && !turn.unclear && !turn.fromOption).map((turn) => turn.a);
  const allowOptions = !direction.summarize && !direction.closingQuestion && !last.skipped && !last.fromOption &&
    (["vague", "none"].includes(heard.answered) || length(last.a) < 6);
  const allowReference = direction.stage === "moment" && notes.shortStreak >= 2 && !direction.closingQuestion && !direction.summarize;
  const printable = (items) => items.filter(Boolean).map((item) => `- ${item}`).join("\n") || "（无）";
  const metaHint = lastMeta.length
    ? `\n- 用户刚才对你说了一句旁白或吐槽：「${lastMeta.join("；")}」。请在「接」里大方、轻松地接住这句（不要把它当成他的经历去追问），再自然过渡到问题。`
    : heard.annoyed
      ? "\n- 用户刚才有点不耐烦，请在「接」里轻松放缓节奏，再自然过渡到问题。"
      : "";
  const system = `${PERSONA}\n\n${EXAMPLES}

知乎问题：${question}
已知事实：\n${printable(notes.facts.slice(-18).map((f) => f.text))}
已问话题：\n${printable(notes.asked.slice(-10).map(({ topic, q }) => topic || q))}
本轮指令：${JSON.stringify({ stage: direction.stage, move: direction.move, anchor: direction.anchor })}
阶段目标：${direction.goal || direction.anchor}
说话要求：
- 严格围绕阶段目标和锚点提问，说成一句自然的口语，不超过 35 字，不带引号，不问无关的计划或去向。
- 每个问题都要对回答知乎原题「${question}」有用；不管是点外卖还是出去吃，只追问与原题选择、权衡、利弊有关的部分，绝不偏去问具体菜名、口味、配菜、怎么点菜或哪家店这类无关琐事。
- 绝不违背已知事实预设前提：如果他已经说「不会做」「从来没做过」「没试过」，绝不能再问「本来想做又没做」「不想做的时候」「为什么放弃」这类带错误前提的问题，要顺着他真实的生活方式去问。
- 大多数轮次请先写一句短「接」（6–18 字），自然接住他刚说的一个点或做话题过渡；不要评价、不要猜他没说过的因果或感受（不说「那应该是……」「看来你……」），也不要解释自己为什么问这个问题（不说「我就顺着这个问一下」）。${metaHint}
${direction.summarize ? "程序会展示小结，只输出一行：问：……" : `接：……
问：……${allowOptions ? "\n选项：A｜B｜C（两三个直接回答问句的短词，每项不超过 8 字；很短或没答上来时，可以给选项帮他开始说）" : ""}${allowReference ? `\n参考：编号（可省略，仅限相关的具体经历）\n${printable(examples.map((example, i) => `${i + 1}. ${example}`))}` : ""}`}`;
  const messages = [{ role: "system", content: system }, ...turns.flatMap((turn) => [
    ...(turn.q ? [{ role: "assistant", content: turn.q }] : []),
    { role: "user", content: turn.skipped ? "（跳过了这个问题）" : turn.a || "（没有提供经历内容）" },
  ])];

  const attempts = [];
  let talkTimeout = false;
  const run = async (model, phase, max, previous) => {
    const timeoutMs = Math.floor(Math.min(max, remaining() - 1000));
    if (timeoutMs <= 0) return null;
    const history = previous ? [...messages,
      ...(previous.raw.trim() ? [{ role: "assistant", content: previous.raw }] : []),
      { role: "user", content: `上一次失败：${previous.reason}。重新${direction.summarize ? "只输出一行问句" : "按「接／问／选项」输出"}。` },
    ] : messages;
    let raw = "", reason = "", line, error;
    try {
      raw = String(await boundedChat({ model, messages: history, temperature: 0.8, tag: `${tag}·说话·${phase}` }, timeoutMs) || "");
      line = parseTalk(raw, { allowOptions });
      reason = checkTalk(line, notes, direction, said);
    } catch (e) {
      error = e;
      const timeout = e.code === "UPSTREAM_TIMEOUT" || e.name === "AbortError";
      talkTimeout ||= timeout;
      reason = timeout ? "模型超时" : `模型请求失败（${e.code || "未知错误"}）`;
    }
    const attempt = { model, phase, raw, reason, line, error };
    attempts.push(attempt);
    return attempt;
  };

  const first = await run(config.talkModel, "初稿", 8000);
  let selected = first;
  let local = false;
  let talkError;
  let line = first?.line;
  if (!line) {
    // 12/5：只有模型超时或请求失败才走 Flash 和预写问句。
    if (remaining() >= 3000) selected = await run(FLASH, "Flash 回退", 4000, first) || first;
    local = !selected?.line || Boolean(selected.reason);
    if (local) talkError = first?.error || selected?.error || Errors.timeout();
    line = local ? localFallback(direction, notes) : selected.line;
  } else if (first.reason) {
    const rewritten = await run(config.talkModel, "重写", 8000, first);
    if (rewritten?.line && !rewritten.reason) {
      selected = rewritten;
      line = rewritten.line;
    } else {
      if (!line.ask && !rewritten?.line?.ask) talkError = rewritten?.error || Errors.llmFormat();
      line = localFallback(direction, notes);
      local = true;
    }
  }
  const { reference, ...finished } = finishTalk(line, notes, direction, turns, said);
  if (!finished.ask) talkError ||= attempts.find((attempt) => attempt.error)?.error || Errors.llmFormat();
  const isFinalAnswer = /(?:一句话|一两句话|两句话).{0,14}(?:回答|总结|概括)|对这道题的回答/u.test(finished.ask);
  const match = allowReference && finished.ask && !isFinalAnswer && !recapWords.test(line.ack.trim()) && examples[reference - 1];
  return {
    line: { ...finished, ...(match ? { reference } : {}) },
    talkModel: selected?.model || null,
    talkFallback: attempts.some((attempt) => attempt.phase === "Flash 回退"),
    talkError,
    talkTimeout,
    usedFallbackSentence: local,
    fallbackReason: attempts.filter((attempt) => attempt.reason).map((attempt) => `${attempt.phase}：${attempt.reason}`).join("；") || (local ? "剩余时间不足" : ""),
    ...(local && remaining() < 3000 ? { recoverySkipped: "剩余时间不足 3 秒" } : {}),
    rawAttempts: attempts.map(({ model, phase, raw, reason }) => ({ model, phase, raw, reason })),
  };
}
