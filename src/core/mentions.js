/**
 * mentions.js — "@이름" 호출 해석
 * "@all", "@전체", "@모두" 는 이 방의 모든 AI를 부릅니다.
 */

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * @param {string} text
 * @param {Array} participants 방 참가자
 * @returns {{all:boolean, ids:string[], names:string[]}}
 */
export function parseMentions(text, participants = []) {
  const result = { all: false, ids: [], names: [] };
  if (!text || typeof text !== "string") return result;

  if (/@(all|전체|모두)(?![A-Za-z0-9_])/i.test(text)) result.all = true;

  const aliases = [];
  for (const p of participants) {
    if (p.kind !== "ai") continue;
    if (p.name) aliases.push({ alias: p.name, id: p.id, name: p.name });
    if (p.libraryKey) aliases.push({ alias: p.libraryKey, id: p.id, name: p.name });
  }
  // 긴 이름부터 검사해 "@챗GPT"가 "@챗"으로 잘못 잡히지 않게 합니다.
  aliases.sort((a, b) => b.alias.length - a.alias.length);

  const found = new Map();
  for (const { alias, id, name } of aliases) {
    if (!alias) continue;
    // 한글 조사를 붙여 써도(@클로드한테) 잡히되, 이름 뒤에 영문·숫자가 이어지면(@클로드2) 다른 이름으로 봅니다.
    const re = new RegExp(`@${escapeRegExp(alias)}(?![A-Za-z0-9_])`, "i");
    if (re.test(text) && !found.has(id)) found.set(id, name);
  }

  const order = new Map(participants.map((p, i) => [p.id, i]));
  result.ids = [...found.keys()].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  result.names = result.ids.map((id) => found.get(id));
  return result;
}

/** "@이름 " 토큰을 문장에서 제거합니다(프롬프트에 이름 호출문이 그대로 남지 않게). */
export function stripMentions(text, participants = []) {
  let out = text || "";
  const names = participants.filter((p) => p.kind === "ai").map((p) => p.name).filter(Boolean);
  for (const name of names.sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`@${escapeRegExp(name)}(?![A-Za-z0-9_])`, "gi"), "").trim();
  }
  return out.replace(/^[\s,]+/, "");
}
