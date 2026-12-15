/**
 * mentions.js — "@이름" 호출 해석
 * "@all", "@전체", "@모두" 는 이 방의 모든 AI를 부릅니다.
 *
 * 규칙
 *  - '@' 앞이 영문·숫자·점 등이면(예: me@gemini.kr) 호출로 보지 않습니다.
 *  - 한 '@' 자리에서는 가장 긴 이름 하나만 잡습니다. ("클로"와 "클로드"가 함께 있어도 "@클로드"는 클로드만)
 *  - 이름 뒤에 한글 조사가 붙어도(@클로드한테) 잡지만, 영문·숫자가 이어지거나(@클로드2)
 *    ".영문"이 이어지면(@gemini.kr) 다른 말로 봅니다.
 */

export const ALL_ALIASES = ["all", "전체", "모두"];

/** 참가자 이름으로 쓸 수 없는 말(전체 호출어와 기본 AI의 영문 별칭) */
export function reservedNameReason(name, participants = [], selfId = null) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return "이름을 입력해 주세요.";
  if (ALL_ALIASES.includes(n)) return `'${name}'은(는) 전체 호출(@${name})과 겹쳐 쓸 수 없습니다.`;
  if (n.includes("@")) return "이름에 @는 쓸 수 없습니다.";
  for (const p of participants) {
    if (p.id === selfId) continue;
    if (p.libraryKey && p.libraryKey.toLowerCase() === n) {
      return `'${name}'은(는) ${p.name}의 영문 별칭(@${p.libraryKey})과 겹칩니다.`;
    }
  }
  return null;
}

const BEFORE_OK = (ch) => !ch || !/[A-Za-z0-9._%+\-]/.test(ch);
const AFTER_BLOCKS = (rest) => /^[A-Za-z0-9_]/.test(rest) || /^\.[A-Za-z0-9]/.test(rest);

function aliasList(participants) {
  const list = ALL_ALIASES.map((alias) => ({ alias, all: true }));
  for (const p of participants) {
    if (p.kind !== "ai") continue;
    if (p.name) list.push({ alias: p.name, id: p.id, name: p.name });
    if (p.libraryKey) list.push({ alias: p.libraryKey, id: p.id, name: p.name });
  }
  // 긴 이름부터 검사해 "@챗GPT"가 "@챗"으로, "@클로드"가 "@클로"로 잘못 잡히지 않게 합니다.
  return list.filter((a) => a.alias).sort((a, b) => b.alias.length - a.alias.length);
}

/** 문장 안의 호출 토큰들: [{start, end, all, id, name}] */
export function findMentions(text, participants = []) {
  const out = [];
  if (!text || typeof text !== "string") return out;
  const aliases = aliasList(participants);
  const lower = text.toLowerCase();
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (!BEFORE_OK(text[i - 1])) continue;
    for (const a of aliases) {
      const start = i + 1;
      const end = start + a.alias.length;
      if (lower.slice(start, end) !== a.alias.toLowerCase()) continue;
      if (AFTER_BLOCKS(text.slice(end))) continue;
      out.push({ start: i, end, all: Boolean(a.all), id: a.id || null, name: a.name || null });
      break;
    }
  }
  return out;
}

/**
 * @param {string} text
 * @param {Array} participants 방 참가자
 * @returns {{all:boolean, ids:string[], names:string[]}}
 */
export function parseMentions(text, participants = []) {
  const result = { all: false, ids: [], names: [] };
  const found = new Map();
  for (const m of findMentions(text, participants)) {
    if (m.all) result.all = true;
    else if (!found.has(m.id)) found.set(m.id, m.name);
  }
  const order = new Map(participants.map((p, i) => [p.id, i]));
  result.ids = [...found.keys()].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  result.names = result.ids.map((id) => found.get(id));
  return result;
}

/** "@이름"·"@all"·"@영문별칭" 토큰을 문장에서 제거합니다(프롬프트에 호출문이 그대로 남지 않게). */
export function stripMentions(text, participants = []) {
  let out = text || "";
  const spans = findMentions(out, participants);
  for (let k = spans.length - 1; k >= 0; k -= 1) {
    out = out.slice(0, spans[k].start) + out.slice(spans[k].end);
  }
  return out
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .replace(/^[\s,]+/, "");
}
