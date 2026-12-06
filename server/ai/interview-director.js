export const MOVES = {
  invite: "开放邀请",
  detail: "追细节",
  shift: "往前倒或往后推",
  expand: "请他用自己的话展开",
  answer: "问一句话答案",
  close: "收尾",
};

const LIMIT = { context: 2, moment: 3, arc: 2 };
const NEXT = { context: "moment", moment: "arc", arc: "answer" };
const FINAL_ASK = "如果用一两句话回答这道题，你会怎么说？";
const MIN_TURNS_BEFORE_ANSWER = 5;
const MAX_TURNS_BEFORE_ANSWER = 7;

const STANCE_RE = /愿不愿意|愿意.*吗|会自己.*吗|值不值|要不要|该不该|后不后悔|喜不喜欢|还是.*呢|更多是.*还是|还应该坚持.*吗|自己.*还是.*|能让你快乐吗/u;
const GUIDE_RE = /注意什么|避坑|前期准备|如何(?:选|找|判断|提高|调整)|哪些.*(?:准备|细节|费用|建议|坑|物品|小调整)|怎么(?:找|选|避|调整)|陷阱|骗局|经验可以分享|敲开.*的门|遇到「坑」怎么办/u;
const HABIT_RE = /熬夜|习惯|每天|坚持|总是|经常搬家|体制内上班/u;

export function questionMode(profile, question = "") {
  const text = `${question || ""} ${profile?.core || ""}`;
  if (profile?.stance || STANCE_RE.test(question || "")) return "stance";
  if (GUIDE_RE.test(text)) return "guide";
  if (profile?.habit || HABIT_RE.test(question || "")) return "habit";
  return "event";
}

const questions = {
  context: ["这件事最初是怎么开始的？", "这件事为什么对你这么重要？"],
  moment: [
    "哪一次最让你记得清楚，当时发生了什么？",
    "那一刻你心里先冒出来的想法是什么？",
    "那次你当时做了什么，身边还有谁在？",
  ],
  before: [
    "在这之前，哪次经历让你印象最深？",
    "回头看，最开始是什么让你决定这么做的？",
    "那之前有没有哪件事，让你觉得非这样不可？",
  ],
  after: [
    "后来再遇到类似的事，你的做法和以前有什么不一样？",
    "这件事之后，生活里哪件具体的小事让你觉得变了？",
    "现在回头看当时那个自己，你最想说的一句是什么？",
  ],
  stance: [
    "什么情况下，你会考虑换另一种选择？",
    "你觉得自己和做出相反选择的人，最主要的差别在哪？",
    "这么选了这么久，你觉得最省心和最不方便的地方分别是哪一点？",
  ],
  guide: [
    "回头看，最容易踩坑、你后来调整过做法的是哪一步？",
    "最后是在哪几个选项里权衡，怎么拍板定下来的？",
    "后来再遇到类似情况，你现在最先看的是什么？",
  ],
};

export function directInterview({ question = "", profile, notes, heard, last, answeredCount, material, recapDue, t }) {
  const mode = questionMode(profile, question);
  let stage = notes.stage;
  const continuing = Boolean(notes.lastWrapAt && t > notes.lastWrapAt && !heard.done && !heard.annoyed);
  // 答满 7 轮（即使回答偏短导致字数未满 120）也顺滑进入收尾问，避免在 arc 原地打转。
  const bypass = heard.done || heard.annoyed || answeredCount >= MAX_TURNS_BEFORE_ANSWER;
  const instruction = (move, anchor, fallback, extra) => ({
    stage,
    move,
    anchor,
    fallback,
    target: {
      context: "core",
      moment: notes.momentThought.length ? "moment" : material.hasConcreteCard ? "thoughts" : "moment",
      arc: "after",
      answer: "answer",
    }[stage],
    ...extra,
  });
  const close = () => instruction(MOVES.close, "展示小本本收尾", [], { wrapUp: true, target: null });

  if (continuing) {
    stage = "arc";
  } else if (bypass) {
    notes.closingExempt = true;
    stage = "answer";
    if (notes.stage === "answer" || ((heard.done || heard.annoyed) && answeredCount < 12 && notes.skeleton.answer)) return close();
  } else if (notes.closingExempt || stage === "answer") {
    if (notes.closingExempt || material.enough) return close();
    notes.extra = true;
    stage = material.hasConcreteCard ? "arc" : "moment";
  } else if (!notes.extra) {
    const complete = {
      context: notes.context.length > 0,
      moment: material.hasConcreteCard && notes.momentThought.length > 0,
      arc: notes.arc.length > 0,
    };
    while (stage !== "answer" && (complete[stage] || (stage === notes.stage && notes.stageAsked >= LIMIT[stage]))) {
      stage = NEXT[stage];
    }
    // 聊得太快（不足 5 轮）且用户没有不耐烦时，不急着收尾，优先补挖想法细节或前后具体对比。
    if (stage === "answer" && answeredCount < MIN_TURNS_BEFORE_ANSWER) {
      if (!notes.momentThought.length || (notes.stage === "context" && !material.hasConcreteCard)) {
        stage = "moment";
      } else if (notes.arc.length === 0) {
        stage = "arc";
      } else {
        stage = notes.stage === "arc" ? "moment" : "arc";
      }
    }
  }

  if (stage === "answer") {
    if ((material.enough && answeredCount >= MIN_TURNS_BEFORE_ANSWER) || notes.closingExempt) {
      return instruction(MOVES.answer, "请他用一两句话回答知乎原题", [FINAL_ASK], { closingQuestion: true });
    }
    notes.extra = true;
    stage = material.hasConcreteCard && notes.momentThought.length ? "arc" : "moment";
  }
  if (notes.extra && !continuing) {
    if (material.enough && answeredCount >= MIN_TURNS_BEFORE_ANSWER && notes.extraAsked === 0) {
      stage = "answer";
      return instruction(MOVES.answer, "请他用一两句话回答知乎原题", [FINAL_ASK], { closingQuestion: true });
    }
    if (notes.extraAsked === 0) {
      stage = material.hasConcreteCard && notes.momentThought.length ? "arc" : "moment";
    }
  }

  const supplement = !continuing && notes.extra && !material.enough && !notes.promptMoreShown;
  const summarize = recapDue && !supplement && !last.fromOption && !heard.unclear;
  const common = { supplement, summarize };
  const arcDirection = profile.arcDirection === "before" ? "before" : "after";
  const concreteAnchor = material.concreteQuote || notes.context.at(-1) || "";
  const negatedPremise = /不会做|不会|没做过|从没|从来没|没试过|从不/u.test(
    [last?.a || "", ...notes.facts.slice(-6).map((f) => f.text)].join(" "),
  );

  let fallback;
  let goal;
  if (stage === "context") {
    fallback = [profile.contextAsk, ...questions.context].filter(Boolean);
    goal = profile.stance
      ? "问他自己的立场和理由"
      : `交代这是什么事、他为什么在乎，贴近题目核心：${profile.core}`;
  } else if (stage === "moment") {
    const needThought = material.hasConcreteCard && !notes.momentThought.length;
    fallback = needThought
      ? [questions.moment[1], "那一下你心里先冒出的是什么？", questions.moment[2]]
      : [profile.momentAsk, questions.moment[0], questions.moment[2], questions.moment[1]].filter(Boolean);
    goal = needThought
      ? "紧扣他刚讲的具体那一刻，问他当时心里怎么想、为什么会有那个反应"
      : material.hasConcreteCard
        ? "继续往这个具体时刻里挖一层：当时还有谁在、说了什么，或者他为什么这么做"
        : mode === "stance" && negatedPremise
          ? `他已明确说不会或从没做过这件事，严禁预设他「本来想做」「犹豫过」或「不想做」。紧扣题目核心「${profile.core}」，问一次让他更坚定了这个选择、或觉得不这么做有点不便的具体经历，不要偏去聊具体菜品、配菜、商家等与原题无关的细节`
          : profile.habit || profile.stance
            ? `紧扣题目核心「${profile.core}」，问最近一次或印象最深的一次具体发生了什么`
            : "问与原题最有关的那个具体时刻发生了什么、他做了什么";
  } else {
    fallback = mode === "stance" ? questions.stance : mode === "guide" ? questions.guide : questions[arcDirection];
    if (mode === "stance") {
      goal = negatedPremise
        ? `他一直没做过或不会做这件事，不要问「什么时候不想做」。紧扣题目核心「${profile.core}」，问他怎么权衡利弊、什么情况下会考虑改变，或怎么看做出相反选择的人，不要聊无关的消费细节`
        : `紧扣题目核心「${profile.core}」，问他怎么权衡这个选择的利弊、什么情况下会改变想法，或怎么看做出相反选择的人`;
    } else if (mode === "guide") {
      goal = `紧扣题目核心「${profile.core}」，问他踩过什么弯路、最后怎么权衡拍板，或后来怎么调整做法（不要问「如果重来一次」这类假设题，也不要重复问他已经列过的筛选条件）`;
    } else if (mode === "habit") {
      goal = arcDirection === "before"
        ? "往前倒一点，问这种状态或习惯最早是怎么形成的，跟以前有什么不同"
        : "紧扣前面讲的具体经历，问坚持或保持这种状态前后，他在具体做法或体感上的变化";
    } else {
      goal = arcDirection === "before"
        ? "往前倒一点，问这件事之前哪段具体经历或念头促成了后来的一切，不要问空泛的大问题"
        : "紧扣前面讲的具体经历，问这件事前后他在具体做法、念头或看待某件小事上的差别，不要问「这件事后来对你有什么影响」这种空泛问题";
    }
  }

  if (supplement && stage === "moment" && material.hasConcreteCard) {
    fallback = [...questions.moment].reverse();
    goal = "请他再讲一个与题目有关的具体时刻，或者补讲那一刻心里的想法";
  }
  if (supplement && stage === "arc") {
    fallback = [...fallback, "后来有没有哪件具体的小事，让你觉得自己和以前不一样了？"];
  }

  // 首次从 context 进入 moment 时，使用预设的核心关键一刻问（即使 context 里已有场景卡，也不跳过核心事件）；
  // 后续从 arc 折返 moment 时不再重复触发。
  if (stage === "moment" && notes.stage === "context" && profile.momentAsk && !last.fromOption && !notes.extra && !(mode === "stance" && negatedPremise)) {
    return instruction(MOVES.invite, profile.momentAsk, fallback, { ...common, goal, opening: profile.momentAsk });
  }
  if (last.fromOption) {
    return instruction(MOVES.expand, last.a, [
      "能用你自己的话说说刚选的这项吗？",
      "刚才选的这一项，能讲讲实际发生了什么？",
    ], { ...common, goal });
  }

  const thread = stage === "moment" && !notes.momentThought.length && !material.hasConcreteCard
    ? notes.threads.findLast((item) => item.relevant && item.t === t && item.status === "open" && item.asks < 3)
    : null;
  const detail = Boolean(thread || (material.hasConcreteCard && stage === "moment"));
  const anchor = thread?.text || (stage === "arc" ? concreteAnchor || goal : (detail && concreteAnchor) || goal);

  return instruction(
    detail ? MOVES.detail : stage === "arc" ? MOVES.shift : MOVES.invite,
    anchor,
    fallback,
    { ...common, goal, askThought: stage === "moment" && material.hasConcreteCard && !notes.momentThought.length },
  );
}
