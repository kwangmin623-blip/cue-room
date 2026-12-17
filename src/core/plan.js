/**
 * plan.js — 👑 큐 콜러의 일 분배문 읽기 (순수 로직)
 *
 * 큐 콜러에게는 아래 형식으로 분배하라고 합니다(prompt.js의 OUTPUT_PLAN).
 *
 *   맡길 일:
 *   1. 클로드: 목차 잡기
 *   2. 챗GPT: 도입부 초안
 *   내 정리: 둘을 묶어 결론 정리
 *
 * parsePlan()은 이 줄들에서 맡긴 AI와 순서를 읽습니다. 옛 형식(① 맡길 일 … ③ 답할 순서 — 이름 → 이름)도 읽습니다.
 * 읽지 못하면 ok=false를 돌려주고, 화면은 방의 AI 모두에게 맡기면서 그 사실을 알립니다.
 */

const MARKER = /^\s*(?:[-*•·]|\d{1,2}\s*[.)]|\(\d{1,2}\)|[①-⑳])\s*/;
const SECTION_START = /맡길\s*일|분배\s*[:：]|^\s*\[?분배\]?\s*$/;
const SECTION_END = /^\s*(?:②|③|내\s*정리|내가|답할\s*순서|정리\s*[:：]|\[?출력)/;
const ORDER_LINE = /순서/;

const norm = (s) =>
  String(s || "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^@/, "")
    .replace(/\(.*?\)|（.*?）/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();

/** 방의 AI를 이름·영문 별칭으로 찾는 함수 */
function nameResolver(participants) {
  const map = new Map();
  for (const p of participants) {
    if (p.kind !== "ai") continue;
    map.set(norm(p.name), p);
    if (p.libraryKey) map.set(norm(p.libraryKey), p);
  }
  return (raw) => map.get(norm(raw)) || null;
}

const looksLikeName = (s) => s.length <= 12 && !/\s/.test(s) && !/이름|맡길|할\s*일|목표|요청|정리/.test(s);

/** "1. 클로드: 목차" → { name: "클로드", task: "목차" } */
function splitTaskLine(line) {
  const body = line.replace(MARKER, "").trim();
  const m = /^(.{1,24}?)\s*(?:[:：]|\s[—–-]\s)\s*(.*)$/.exec(body);
  if (!m) return null;
  const name = m[1].replace(/\*\*|__|`/g, "").trim();
  if (!name || /\s{2,}/.test(name)) return null;
  return { name, task: m[2].trim() };
}

/**
 * @param {string} text  큐 콜러의 분배문
 * @param {Array} participants  방 참가자
 * @param {{leadId?: string}} [opts]
 * @returns {{
 *   ok: boolean,               // 맡긴 AI를 한 명 이상 읽었는지
 *   assignees: string[],       // 부를 AI id (분배문 순서, 꺼진 AI·큐 콜러 제외)
 *   tasks: Record<string,string>, // id → 맡긴 일
 *   unknown: string[],         // 방에 없는 이름
 *   disabled: string[],        // 방에 있지만 꺼진 AI 이름
 * }}
 */
export function parsePlan(text, participants = [], { leadId = null } = {}) {
  const resolve = nameResolver(participants);
  const lines = String(text || "").split(/\r?\n/);
  const out = { ok: false, assignees: [], tasks: {}, unknown: [], disabled: [] };
  const seen = new Set();

  const add = (p, task = "") => {
    if (!p || p.id === leadId || seen.has(p.id)) return;
    seen.add(p.id);
    if (!p.enabled) {
      out.disabled.push(p.name);
      return;
    }
    out.assignees.push(p.id);
    if (task) out.tasks[p.id] = task;
  };

  // 1) '맡길 일' 칸이 있으면 그 칸만 읽고, 모르는 이름도 알려 줍니다.
  const start = lines.findIndex((l) => SECTION_START.test(l));
  if (start >= 0) {
    // 머리줄에 바로 이어 쓴 경우: "맡길 일: 클로드: 목차"
    const headRest = lines[start].replace(/^.*?(?:맡길\s*일|분배)\s*(?:—\s*)?[:：]?\s*/, "");
    const section = [headRest];
    for (let i = start + 1; i < lines.length; i += 1) {
      if (SECTION_END.test(lines[i])) break;
      section.push(lines[i]);
    }
    for (const line of section) {
      if (!line.trim()) continue;
      const t = splitTaskLine(line);
      if (!t) continue;
      const p = resolve(t.name);
      if (p) add(p, t.task);
      // 이름처럼 생긴 것(짧고 띄어쓰기 없음)만 '방에 없는 이름'으로 알립니다.
      else if (looksLikeName(t.name) && !out.unknown.includes(t.name)) out.unknown.push(t.name);
    }
  }

  // 2) 칸이 없으면 '이름: 할 일' 줄 중 방의 AI 이름인 것만 읽습니다(모르는 이름은 보통 글의 일부).
  if (start < 0) {
    for (const line of lines) {
      if (ORDER_LINE.test(line)) continue;
      const t = splitTaskLine(line);
      if (t) add(resolve(t.name), t.task);
    }
  }

  // 3) '답할 순서 — 클로드 → 챗GPT' 줄이 있으면 그 순서를 따릅니다.
  const orderLine = lines.find((l) => ORDER_LINE.test(l) && /→|->|>|,|·/.test(l));
  if (orderLine) {
    const names = orderLine
      .replace(/^.*?순서\s*(?:—|[:：-])?\s*/, "")
      .split(/→|->|>|,|·/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ordered = [];
    for (const n of names) {
      const p = resolve(n);
      if (!p || p.id === leadId) continue;
      if (!seen.has(p.id)) add(p);
      if (p.enabled && !ordered.includes(p.id)) ordered.push(p.id);
    }
    if (ordered.length) {
      out.assignees = [...ordered, ...out.assignees.filter((id) => !ordered.includes(id))];
    }
  }

  out.ok = out.assignees.length > 0;
  return out;
}

/** 화면에 알릴 말 (분배를 읽은 결과) */
export function planNotices(parsed, { fallback = false } = {}) {
  const notes = [];
  if (fallback) notes.push("일 분배에서 맡긴 AI를 읽지 못해, 방의 AI 모두에게 순서대로 맡깁니다.");
  if (parsed.unknown.length) notes.push(`방에 없는 이름은 건너뜁니다: ${parsed.unknown.join(", ")}`);
  if (parsed.disabled.length) notes.push(`꺼져 있어 건너뜁니다: ${parsed.disabled.join(", ")}`);
  return notes;
}
