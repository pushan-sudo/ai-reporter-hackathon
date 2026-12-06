// 「没有具体问题？」入口（我有一段经历想讲 / 我还不知道写什么）。归属：写代码的同学乙。
// 复用主线采访、知乎问题列表和提示，不改主流程文件。
import { el, ensureStyles } from "./material-ui.js";

const $ = (id) => document.getElementById(id);
const entry = $("more-entry");
const panel = $("more-panel");
let box = null;
let history = [];
let busy = false;
let flowId = 0;
let lastCandidates = [];
let foundStories = [];   // 中途已经找到的候选，不只最后一轮才算
let lastAnswer = "";     // 没发成功的回答，错误后填回输入框
let lastSuggestions = []; // 「可以这样答」的短句
let roundsLeft = 5;       // 还能聊几轮
// 候选 → 已查到的问题。写到 localStorage：刷新页面后不重复消耗知乎推荐额度（全站每天 60 次）
const QCACHE = "air.qcache";
const QCACHE_TTL = 12 * 3600 * 1000;

function readQCache() {
  try {
    const value = JSON.parse(localStorage.getItem(QCACHE) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}

function getQCache(key) {
  const entry = readQCache()[key];
  if (!entry || !Array.isArray(entry.list) || !entry.list.length) return null;
  if (Date.now() - Number(entry.at || 0) > QCACHE_TTL) return null;
  return entry.list;
}

function setQCache(key, list) {
  try {
    const all = readQCache();
    all[key] = { list, at: Date.now() };
    localStorage.setItem(QCACHE, JSON.stringify(all));
  } catch { /* 存储不可用时只是少了缓存，不影响找问题 */ }
}

const HOTLINE = "如果你正感到很难受，可以拨打全国心理援助热线 12356，或者联系身边信任的人；如果有紧急危险，请拨打 110 或 120。";

function prepareBox() {
  if (box) return box;
  // 复用 index.html 里界面同学写的面板容器，不要清空整块 #more-panel
  box = panel.querySelector(".panel-box");
  if (!box) {
    box = el("div", "panel-box");
    panel.appendChild(box);
  }
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", "material-heading");
  return box;
}

function showPanel() {
  ensureStyles();
  flowId++;
  panel.hidden = false;
  renderChoices();
}

function closePanel() {
  flowId++;
  panel.hidden = true;
  history = [];
  busy = false;
  lastCandidates = [];
  foundStories = [];
  lastAnswer = "";
  window.avatar?.setState("idle");
  entry?.focus();
}

function renderHeading(title, description) {
  const area = prepareBox();
  area.textContent = "";
  area.appendChild(el("h2", "", title));
  area.lastElementChild.id = "material-heading";
  area.appendChild(el("p", "note", description));
  return area;
}

function renderChoices() {
  const area = renderHeading("没有具体问题？", "可以直接讲一段经历，也可以和记者聊几句，一起找找值得写下来的事。你随时可以停下或跳过。" );
  const hasStory = el("button", "", "我有一段经历想讲");
  hasStory.type = "button";
  hasStory.addEventListener("click", renderOwnStoryForm);
  area.appendChild(hasStory);

  const discover = el("button", "secondary", "我还不知道写什么");
  discover.type = "button";
  discover.addEventListener("click", startDiscovery);
  area.appendChild(discover);

  const close = el("button", "link", "先不聊了");
  close.type = "button";
  close.addEventListener("click", closePanel);
  area.appendChild(close);
  hasStory.focus();
}

function renderOwnStoryForm() {
  const area = renderHeading("先用一句话说说经历", "采访时记者会继续追问细节；这里不需要先把故事写完整。" );
  const input = el("textarea");
  input.id = "material-own-story";
  input.maxLength = 200;
  input.rows = 3;
  input.placeholder = "写下你想讲的那件事";
  input.setAttribute("aria-label", "你想讲的经历");
  area.appendChild(input);

  const actions = el("div", "row");
  const begin = el("button", "", "开始聊这段经历");
  begin.type = "button";
  begin.addEventListener("click", () => {
    const title = input.value.trim();
    if (!title) { input.focus(); return window.app.toast("先用一句话写下你想讲的经历"); }
    closePanel();
    window.app.startInterview({ title, url: null }, { format: "article", noOthers: true });
  });
  const back = el("button", "link", "返回");
  back.type = "button";
  back.addEventListener("click", renderChoices);
  actions.append(begin, back);
  area.appendChild(actions);
  input.focus();
}

const FIRST_QUESTION = "最近有没有一件让你印象比较深的小事？不用急着总结，说说当时发生了什么。\n\n我先从一个具体场景开始问，之后再一起看看里面有没有值得写下来的经历。";

// 12/5 去掉了故事本（主力）：原来这里会读故事本，开场说「上次你讲过……」，现在每次都从头聊
function startDiscovery() {
  // 新开一轮找经历：清掉上一轮残留的候选，避免旧候选串到新对话里
  foundStories = [];
  lastCandidates = [];
  history = [{ role: "assistant", text: FIRST_QUESTION }];
  lastSuggestions = [];
  roundsLeft = 5;
  window.avatar?.setState("asking");
  renderChat();
}

function appendBubble(list, role, text, care = false) {
  const cls = role === "user" ? "msg msg-user" : `msg msg-reporter${care ? " msg-care" : ""}`;
  list.appendChild(el("div", cls, text));
}

function renderChat(status = "") {
  const area = renderHeading("我们从一件小事聊起", "每次只问一个问题，最多聊 5 轮。你可以跳过不想说的内容。" );
  const transcript = el("div", "material-messages");
  for (const message of history) appendBubble(transcript, message.role, message.text, message.care);
  area.appendChild(transcript);

  if (status) area.appendChild(el("p", "notice", status));
  if (busy) {
    const reply = el("p", "status", "记者正在整理刚才的话…");
    reply.setAttribute("role", "status");
    area.appendChild(reply);
  }

  const last = history.at(-1);

  // 对话已经收束（ready=true）：聊天页不能停在这，否则没有输入框、看起来像「没对话了」。
  // 交给候选页：有候选就展示，没有就给「换件事再聊两轮」。
  if (!busy && last?.role === "assistant" && last.ready) {
    renderCandidates(foundStories);
    return;
  }

  if (!busy && last?.role === "assistant" && !last.ready) {
    const input = el("textarea");
    input.id = "material-answer";
    input.rows = 3;
    input.maxLength = 1800;
    input.placeholder = "按你自己的经历回答，不必组织得很完整";
    input.setAttribute("aria-label", "回答记者的问题");
    if (lastAnswer) input.value = lastAnswer;   // 上次没发成功，填回来让用户直接改
    area.appendChild(input);
    input.addEventListener("input", () => {
      if (input.value.trim()) window.avatar?.setState("listening");
    });

    area.appendChild(el("p", "note", `还能聊 ${roundsLeft} 轮，随时可以结束；不想说这条就点「跳过这条」。`));

    const actions = el("div", "row");
    const send = el("button", "", "继续");
    send.type = "button";
    send.addEventListener("click", () => sendAnswer(input));
    input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") sendAnswer(input);
    });

    const skip = el("button", "secondary", "跳过这条");
    skip.type = "button";
    skip.addEventListener("click", askAgain);

    const again = el("button", "link", "换个问法");
    again.type = "button";
    again.addEventListener("click", askAgain);

    const stop = el("button", "link", "结束这次整理");
    stop.type = "button";
    stop.addEventListener("click", () => finishWithStories(foundStories));

    actions.append(send, skip, again, stop);
    area.appendChild(actions);

    // 已经找到候选时，不必等到第 5 轮，随时可以直接去写
    if (foundStories.length) {
      const pick = el("button", "link", "就聊这段经历");
      pick.type = "button";
      pick.addEventListener("click", () => finishWithStories(foundStories));
      area.appendChild(pick);
    }

    // 「可以这样答」：点一下填进输入框，用户仍然可以改成自己的话
    if (lastSuggestions.length) {
      const hints = el("div", "row material-suggestions");
      for (const text of lastSuggestions) {
        const chip = el("button", "secondary", text);
        chip.type = "button";
        chip.addEventListener("click", () => {
          input.value = text;
          input.focus();
          input.setSelectionRange(text.length, text.length);
          window.avatar?.setState("listening");
        });
        hints.appendChild(chip);
      }
      area.appendChild(hints);
    }

    input.focus();
    if (input.value) input.setSelectionRange(input.value.length, input.value.length);
  }
}

async function sendAnswer(input) {
  if (busy) return;
  const text = input.value.trim();
  if (!text) { input.focus(); return window.app.toast("写一句你真实记得的内容就可以"); }
  const nextHistory = [...history, { role: "user", text }];
  busy = true;
  lastAnswer = "";
  lastSuggestions = [];
  window.avatar?.setState("thinking");
  const requestFlow = flowId;
  renderChat();
  try {
    const result = await window.app.post("/api/material/next", {
      chat: nextHistory,
    });
    if (requestFlow !== flowId) return;
    // 危机：立刻停下，不追问细节，也不展示候选
    if (result.risk === "crisis") {
      busy = false;
      history = [...nextHistory, { role: "assistant", text: String(result.reply || ""), ready: true }];
      return renderCrisis(String(result.reply || ""));
    }
    const reply = String(result.reply || "").trim();
    if (!reply) throw new Error("记者暂时没有回复，请重试");
    // 中途找到的候选先记下来，避免最后一轮模型变卦时把前几轮的发现丢掉
    if (Array.isArray(result.stories) && result.stories.length) {
      foundStories = mergeCandidates(foundStories, result.stories);
    }
    history = [...nextHistory, { role: "assistant", text: reply, ready: Boolean(result.ready), care: result.risk === "unclear" }];
    lastSuggestions = Array.isArray(result.suggestions) ? result.suggestions : [];
    roundsLeft = Number.isFinite(result.roundsLeft) ? result.roundsLeft : roundsLeft;
    busy = false;
    window.avatar?.setState(result.ready ? "done" : "asking");
    if (result.ready) {
      const stories = Array.isArray(result.stories) && result.stories.length ? result.stories : foundStories;
      finishWithStories(stories);
    } else renderChat();
  } catch (error) {
    if (requestFlow !== flowId) return;
    busy = false;
    window.avatar?.setState("error");
    // 这一条没有发成功：不当成已发出的消息，填回输入框，保留输入框让用户改完再发
    lastAnswer = text;
    renderChat(error?.message || "暂时没能继续，请重试");
  }
}

/** 「换个问法」/「跳过这条」：同一段对话，让记者换一个角度问，不新增用户内容 */
async function askAgain() {
  if (busy) return;
  const cut = [...history];
  while (cut.length && cut.at(-1).role === "assistant") cut.pop();
  if (!cut.some((message) => message.role === "user")) {
    window.app.toast("先回答一句，才有得换");
    return;
  }

  busy = true;
  lastAnswer = "";
  lastSuggestions = [];
  window.avatar?.setState("thinking");
  const requestFlow = flowId;
  renderChat();

  try {
    const result = await window.app.post("/api/material/next", {
      chat: cut,
      nudge: true,
    });
    if (requestFlow !== flowId) return;

    const reply = String(result.reply || "").trim();
    if (!reply) throw new Error("记者暂时没有回复，请重试");
    if (Array.isArray(result.stories) && result.stories.length) {
      foundStories = mergeCandidates(foundStories, result.stories);
    }
    lastSuggestions = Array.isArray(result.suggestions) ? result.suggestions : [];
    roundsLeft = Number.isFinite(result.roundsLeft) ? result.roundsLeft : roundsLeft;
    busy = false;
    history = [...cut, { role: "assistant", text: reply, ready: Boolean(result.ready), care: result.risk === "unclear" }];
    window.avatar?.setState(result.ready ? "done" : "asking");
    if (result.risk === "crisis") {
      renderCrisis();
      return;
    }
    if (result.ready) finishWithStories(foundStories);
    else renderChat();
  } catch (error) {
    if (requestFlow !== flowId) return;
    busy = false;
    window.avatar?.setState("error");
    renderChat(error?.message || "暂时没能继续，请重试");
  }
}

function finishWithStories(stories) {
  renderCandidates(stories);
}

function mergeCandidates(list, incoming) {
  const merged = [...list];
  for (const item of incoming) {
    const title = String(item?.title || "").trim();
    if (!title || merged.some((story) => story.title === title)) continue;
    merged.push({
      title,
      keywords: Array.isArray(item?.keywords) ? item.keywords : [],
      quote: typeof item?.quote === "string" ? item.quote : "",
    });
  }
  return merged.slice(0, 3);
}

function renderCrisis(reply) {
  window.avatar?.setState("idle");
  const area = renderHeading("先停一停", "这次先不继续找经历了。你比一篇稿子重要，需要的话可以先找人聊聊。");
  area.appendChild(el("div", "msg msg-reporter msg-care", reply || HOTLINE));
  const close = el("button", "link", "先不聊了");
  close.type = "button";
  close.addEventListener("click", closePanel);
  area.appendChild(close);
  close.focus();
}

function renderCandidates(stories) {
  lastCandidates = stories;
  window.avatar?.setState(stories.length ? "done" : "idle");
  const area = stories.length
    ? renderHeading("找到一些可能的经历", "选一段经历，我会帮你找几个相关问题。候选只是线索，采访时会以你实际说过的内容为准。")
    : renderHeading("还没找到够具体的经历", "刚才聊的还不足一件具体的事。可以换一件事再聊两轮，或者直接从一个想法开始。");
  if (!stories.length) {
    const again = el("button", "", "换件事再聊两轮");
    again.type = "button";
    again.addEventListener("click", startDiscovery);
    area.appendChild(again);

    const opinion = el("button", "secondary", "从一个想法开始");
    opinion.type = "button";
    opinion.addEventListener("click", showOpinionFallback);
    area.appendChild(opinion);
  } else {
    stories.slice(0, 3).forEach((story) => {
      const item = el("div", "material-story");
      item.appendChild(el("p", "material-story-title", story.title));
      if (story.quote) item.appendChild(el("p", "note", `你当时说：${story.quote}`));
      if (Array.isArray(story.keywords) && story.keywords.length) {
        item.appendChild(el("p", "note", `原话关键词（也用于找问题）：${story.keywords.join("、")}`));
      }

      // 把候选经历转成有出处的回答准备卡；这些是回忆方向，不替用户补答案。
      const guide = el("details", "material-answer-guide");
      guide.appendChild(el("summary", "", "回答准备：按需挑一两个方向"));
      guide.appendChild(el("p", "note", "下面只是回忆提示；不记得或不适用的内容可以跳过。"));
      const prompts = el("ul", "material-answer-prompts");
      for (const prompt of [
        "场景：当时在哪里，发生了什么？",
        "过程：你具体做了什么？",
        "变化：哪一步让事情有了变化？",
        "结果：后来怎样？现在怎么看？",
      ]) prompts.appendChild(el("li", "", prompt));
      guide.appendChild(prompts);
      item.appendChild(guide);

      const find = el("button", "secondary", "找相关问题");
      find.type = "button";
      find.addEventListener("click", () => findQuestions(story, find));
      item.appendChild(find);

      const direct = el("button", "link", "直接聊这段经历");
      direct.type = "button";
      direct.addEventListener("click", () => startOwnInterview(story.title));
      item.appendChild(direct);
      area.appendChild(item);
    });
    const other = el("button", "link", "改聊一个想法");
    other.type = "button";
    other.addEventListener("click", showOpinionFallback);
    area.appendChild(other);
  }
  const close = el("button", "link", "先不聊了");
  close.type = "button";
  close.addEventListener("click", closePanel);
  area.appendChild(close);
}

function showOpinionFallback() {
  const hasCandidates = lastCandidates.length > 0;
  const area = renderHeading("也可以从一个想法开始", "不需要先找到完整故事。采访会从你自己的看法开始，不会替你补经历。" );
  const input = el("textarea");
  input.id = "material-opinion";
  input.rows = 3;
  input.maxLength = 200;
  input.placeholder = "写下你最近想聊的一个话题或看法";
  input.setAttribute("aria-label", "想聊的话题或看法");
  area.appendChild(input);
  const actions = el("div", "row");
  const begin = el("button", "", "从这个想法开始");
  begin.type = "button";
  begin.addEventListener("click", () => {
    const title = input.value.trim();
    if (!title) { input.focus(); return window.app.toast("先写下你想聊的话题或看法"); }
    closePanel();
    window.app.startInterview({ title, url: null }, { format: "idea", noOthers: true });
  });
  const back = el("button", "link", hasCandidates ? "返回经历候选" : "继续找经历");
  back.type = "button";
  // 没有候选时点「继续找经历」：直接开一轮新的闲聊（renderChat 会因 ready=true 卡死，不能用）
  back.addEventListener("click", () => (hasCandidates ? renderCandidates(lastCandidates) : startDiscovery()));
  actions.append(begin, back);
  area.appendChild(actions);
  input.focus();
}

function startOwnInterview(title) {
  closePanel();
  window.app.startInterview({ title, url: null }, { format: "article", noOthers: true });
}

async function findQuestions(story, button) {
  const topic = (story.keywords?.length ? story.keywords.join(" ") : story.title).slice(0, 30);

  // 同一段经历只查一次：知乎推荐额度全站每天 60 次，重复点击不重复消耗
  const cached = getQCache(story.title);
  if (cached) {
    closePanel();
    window.app.showQuestions(`和「${story.title}」相关的问题`, cached);
    return;
  }

  button.disabled = true;
  button.textContent = "正在找相关问题…";
  try {
    // 第一级：问题库。keywords 是给主题归一新用的；旧接口只读 topic，多传不影响
    let list = [];
    let notice = "";
    try {
      const result = await window.app.post("/api/questions", { topic, keywords: story.keywords || [] });
      notice = result?.notice || "";
      list = Array.isArray(result?.questions) ? result.questions.slice(0, 5) : [];
    } catch (error) {
      notice = error?.message || "";
    }

    // 第二级：问题库没给出结果，就照着这段经历生成几个，别让用户空手回去
    let generated = false;
    if (!list.length) {
      try {
        const made = await window.app.post("/api/material/question", {
          title: story.title,
          keywords: story.keywords || [],
          quote: story.quote || "",
        });
        list = Array.isArray(made?.questions) ? made.questions.slice(0, 3) : [];
        generated = list.length > 0;
      } catch { /* 生成也失败，走第三级兜底 */ }
    }

    // 第三级：都没有，就明确告诉用户可以直接聊这段经历
    if (!list.length) {
      window.app.toast(notice || "暂时没有找到相关问题，可以直接聊这段经历");
      button.textContent = "重试找相关问题";
      button.disabled = false;
      return;
    }

    setQCache(story.title, list);
    closePanel();
    window.app.showQuestions(
      generated ? `和「${story.title}」相关的问题（AI 生成）` : `和「${story.title}」相关的问题`,
      list,
    );
  } catch (error) {
    window.app.toast(error?.message || "暂时取不到相关问题，请重试");
    button.disabled = false;
    button.textContent = "重试找相关问题";
  }
}

function boot() {
  if (!entry || !panel) return;
  entry.hidden = false;
  entry.addEventListener("click", showPanel);
  panel.addEventListener("click", (event) => { if (event.target === panel) closePanel(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) closePanel();
  });
}
boot();
