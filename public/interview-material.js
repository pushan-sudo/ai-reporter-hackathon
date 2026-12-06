// 保留原话位置，只遮去经核对的对话旁白，避免把两段话拼成一条新引文。
export function experienceText(answer, meta = []) {
  let text = answer;
  for (const quote of meta) {
    if (typeof quote === "string" && quote.trim()) text = text.split(quote).join("\n");
  }
  return text.trim();
}

export const isEmptyExperience = (text) => !text || /^(?:记不清(?:具体(?:的|内容)?)?|不记得|想不起来|不知道|没什么(?:特别的)?|说不上来|就这样|嗯+|就这些|说完了)(?:了|吧)?$/u.test(text);

export function materialStatus(turns, cards, metaByTurn = {}, offset = 0) {
  const charCount = turns.reduce((total, turn, index) => {
    if (turn.skipped || turn.fromOption || turn.unclear || turn.fromCheck) return total;
    const text = experienceText(turn.a || "", metaByTurn[offset + index + 1]);
    const chars = text.replace(/[\s\p{P}]/gu, "");
    return total + (isEmptyExperience(chars) ? 0 : [...chars].length);
  }, 0);
  const hasConcreteCard = cards.some((card) => card.concrete === true && ["场景", "经过"].includes(card.type));
  return { charCount, hasConcreteCard, enough: charCount >= 120 && hasConcreteCard };
}
