/**
 * round.js — 👑 큐 콜러 라운드 상태 (순수 로직)
 *
 * 라운드 = ① 큐 콜러의 일 분배 → ② 맡은 AI들의 답 → ③ 큐 콜러의 정리.
 *
 * 방마다 라운드 하나를 room.round에 저장합니다. 단계가 끝났는지는 따로 적지 않고,
 * 그 라운드의 메시지(message.roundId)를 보고 판단합니다. 그래서 새로고침·다시 시도·여러 탭 합치기 뒤에도
 * 메시지만 맞으면 라운드 상태가 어긋나지 않습니다.
 *
 * room.round = {
 *   id, request, leadId,
 *   excludeIds,          // 요청 메시지처럼 [요청]으로 따로 들어가 대화 기록에서 뺄 메시지
 *   status,              // 'active' | 'done' | 'cancelled'
 *   assignees,           // 답할 AI id (분배문 순서). 분배를 받기 전에는 null
 *   notices,             // 분배를 읽으며 알릴 말(읽지 못함·방에 없는 이름·꺼진 AI)
 *   planless,            // '분배 없이 진행'을 골랐으면 true
 *   skipped,             // 사용자가 '이 답 없이' 넘긴 AI id
 *   startedAt, updatedAt,
 * }
 */

import { uid, nowIso } from "./id.js";
import { parsePlan, planNotices } from "./plan.js";

// models.js가 이 파일을 불러 저장본을 보정하므로, 여기서는 models.js를 불러오지 않습니다(순환 방지).
const findParticipant = (room, id) => room.participants.find((p) => p.id === id) || null;
const activeAis = (room) => room.participants.filter((p) => p.kind === "ai" && p.enabled);

export const ROUND_STATUSES = ["active", "done", "cancelled"];

export function createRound({ request = "", leadId, excludeIds = [] } = {}) {
  const now = nowIso();
  return {
    id: uid("round"),
    request: String(request || ""),
    leadId: leadId || null,
    excludeIds: [...excludeIds],
    status: "active",
    assignees: null,
    notices: [],
    planless: false,
    skipped: [],
    startedAt: now,
    updatedAt: now,
  };
}

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

/** 저장본의 라운드를 보정합니다. 쓸 수 없으면 null. */
export function normalizeRound(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string") return null;
  return {
    id: raw.id,
    request: typeof raw.request === "string" ? raw.request : "",
    leadId: typeof raw.leadId === "string" ? raw.leadId : null,
    excludeIds: strings(raw.excludeIds),
    status: ROUND_STATUSES.includes(raw.status) ? raw.status : "active",
    assignees: Array.isArray(raw.assignees) ? strings(raw.assignees) : null,
    notices: strings(raw.notices),
    planless: raw.planless === true,
    skipped: strings(raw.skipped),
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : nowIso(),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : raw.startedAt || nowIso(),
  };
}

export const isActiveRound = (round) => Boolean(round && round.status === "active");

export function touchRound(round) {
  round.updatedAt = nowIso();
  return round;
}

/** 이 라운드에서 mode(·작성자)로 만든 가장 최근 메시지 */
export function roundMessage(room, round, mode, authorId = null) {
  if (!room || !round) return null;
  for (let i = room.messages.length - 1; i >= 0; i -= 1) {
    const m = room.messages[i];
    if (m.roundId !== round.id || m.mode !== mode) continue;
    if (authorId && m.authorId !== authorId) continue;
    return m;
  }
  return null;
}

export const roundPlan = (room, round) => roundMessage(room, round, "plan", round?.leadId);
export const roundSummary = (room, round) => roundMessage(room, round, "summary", round?.leadId);

/** 분배를 받은(또는 분배 없이 가기로 한) 뒤 답할 AI를 정합니다. */
export function defaultAssignees(room, round) {
  return activeAis(room)
    .filter((p) => p.id !== round.leadId)
    .map((p) => p.id);
}

/**
 * 분배가 도착했으면 답할 AI를 정해 둡니다. 바뀌었으면 true.
 *  - 분배문에서 맡긴 AI만, 분배문 순서대로 부릅니다(plan.js).
 *  - 읽지 못하면 방의 AI 모두(방 순서)에게 맡기고 round.notices로 알립니다. 꺼진 AI·방에 없는 이름도 알립니다.
 *  - '분배 없이 진행'이면 방의 AI 모두.
 * (한 번 정한 뒤에는 바꾸지 않습니다. 새로고침·다른 탭에서도 같은 사람에게 맡기게.)
 */
export function settleRound(room, round) {
  if (!isActiveRound(round) || round.assignees) return false;
  const plan = roundPlan(room, round);
  const planReady = plan && plan.status === "sent" && plan.text;
  if (!planReady && !round.planless) return false;
  if (round.planless) {
    round.assignees = defaultAssignees(room, round);
    round.notices = [];
  } else {
    const parsed = parsePlan(plan.text, room.participants, { leadId: round.leadId });
    round.assignees = parsed.ok ? parsed.assignees : defaultAssignees(room, round);
    round.notices = planNotices(parsed, { fallback: !parsed.ok });
  }
  touchRound(round);
  return true;
}

/** 메시지 상태 → 단계 상태 */
function stepState(message) {
  if (!message) return "todo";
  if (message.status === "sent" && message.text) return "done";
  if (message.status === "pending") return "running";
  return "waiting"; // bridge(콜 카드 대기) · error(오류·멈춤)
}

/**
 * 답할 AI별 진행 상황.
 * state: 'todo'(아직 안 부름) | 'running' | 'waiting'(콜 카드·오류) | 'done' | 'skipped' | 'gone'(지웠거나 꺼짐)
 */
export function roundSteps(room, round) {
  if (!round?.assignees) return [];
  return round.assignees.map((id) => {
    const p = findParticipant(room, id);
    const message = roundMessage(room, round, "answer", id);
    let state = stepState(message);
    if (state !== "done") {
      if (round.skipped.includes(id)) state = "skipped";
      else if (!p || !p.enabled) state = "gone";
    }
    return { participantId: id, name: p?.name || message?.authorName || "(나간 AI)", participant: p, message, state };
  });
}

/** 정리에 들어가지 못한 답(건너뜀·나감)의 이름 */
export function missingNames(room, round) {
  return roundSteps(room, round)
    .filter((s) => s.state === "skipped" || s.state === "gone")
    .map((s) => s.name);
}

/**
 * 지금 라운드에서 할 일.
 *  { type: 'none' }                         — 진행 중인 라운드 없음
 *  { type: 'blocked', reason }              — 큐 콜러가 없어 이어 갈 수 없음
 *  { type: 'plan' }                         — 큐 콜러에게 일 분배를 받을 차례
 *  { type: 'settle' }                       — 분배가 왔으니 settleRound()로 답할 AI를 정할 차례
 *  { type: 'answer', participant }          — 이 AI가 답할 차례
 *  { type: 'summary', missing }             — 큐 콜러가 정리할 차례
 *  { type: 'wait', phase, messages }        — 콜 카드·오류·답 받는 중인 메시지를 기다림
 *  { type: 'done' }                         — 정리까지 받음
 *
 * 맡긴 답이 다 모이기 전(콜 카드 대기·오류 포함)에는 정리로 가지 않습니다.
 */
export function nextRoundAction(room, round) {
  if (!isActiveRound(round)) return { type: "none" };
  const lead = findParticipant(room, round.leadId);
  if (!lead || lead.kind !== "ai") return { type: "blocked", reason: "이 라운드의 👑 큐 콜러가 방에 없습니다." };
  if (!lead.enabled) return { type: "blocked", reason: `👑 큐 콜러(${lead.name})가 꺼져 있습니다.` };

  if (!round.assignees) {
    const plan = roundPlan(room, round);
    // 'settle': settleRound()로 답할 AI를 정하면 다음 단계로 갑니다.
    if (round.planless) return { type: "settle" };
    if (!plan) return { type: "plan" };
    if (stepState(plan) === "done") return { type: "settle" };
    return { type: "wait", phase: "plan", messages: [plan] };
  }

  const steps = roundSteps(room, round);
  const todo = steps.find((s) => s.state === "todo");
  if (todo) return { type: "answer", participant: todo.participant };
  const waiting = steps.filter((s) => s.state === "waiting" || s.state === "running").map((s) => s.message);
  if (waiting.length) return { type: "wait", phase: "answer", messages: waiting };

  const summary = roundSummary(room, round);
  if (!summary) return { type: "summary", missing: missingNames(room, round) };
  if (stepState(summary) === "done") return { type: "done" };
  return { type: "wait", phase: "summary", messages: [summary] };
}

/**
 * 콜 카드 창에서 요청을 고쳐 답을 올렸을 때: 고친 요청을 메시지에 남기고,
 * 진행 중인 라운드의 일 분배였으면 라운드 요청도 바꿔 다음 AI들·정리에 고친 요청이 가게 합니다.
 * @returns {boolean} 라운드 요청을 바꿨으면 true
 */
export function applyEditedRequest(room, message, request) {
  const next = String(request || "").trim();
  if (!message || !next || next === message.request) return false;
  message.request = next;
  const round = room?.round;
  if (isActiveRound(round) && message.roundId === round.id && message.mode === "plan") {
    round.request = next;
    touchRound(round);
    return true;
  }
  return false;
}

/** '이 답 없이' — 기다리던 AI의 답을 빼고 진행합니다. */
export function skipRoundStep(round, participantId) {
  if (!round || !participantId) return false;
  if (!round.skipped.includes(participantId)) round.skipped.push(participantId);
  touchRound(round);
  return true;
}

/** '분배 없이 진행' — 일 분배를 기다리지 않고 방의 AI 모두에게 같은 요청으로 답을 받습니다. */
export function skipRoundPlan(round) {
  if (!round || round.assignees) return false;
  round.planless = true;
  touchRound(round);
  return true;
}

/** 한 줄 진행 요약: '클로드 ✓ · 챗GPT 콜 카드 대기 · 제미나이 …' */
export function roundProgress(room, round) {
  const mark = { todo: "…", running: "답 받는 중", waiting: "대기", done: "✓", skipped: "건너뜀", gone: "빠짐" };
  return roundSteps(room, round).map((s) => {
    let label = mark[s.state];
    if (s.state === "waiting") label = s.message?.status === "bridge" ? "콜 카드 대기" : "오류·멈춤";
    return { name: s.name, state: s.state, label };
  });
}

/**
 * 라운드를 할 수 있는 데까지 진행합니다.
 *  - 콜 카드·오류로 기다리는 답이 있어도, 아직 안 부른 AI가 남았으면 먼저 부릅니다.
 *  - 맡긴 답이 다 모이기 전에는 정리를 부르지 않습니다.
 *
 * @param {object} opts
 * @param {object} opts.room
 * @param {{runOne: Function}} opts.runner  engine.createRunner()의 실행기
 * @param {() => boolean} [opts.stopped]    ■ 멈추기를 눌렀는지
 * @param {() => void} [opts.onChange]      라운드 상태를 바꿨을 때(저장용)
 * @param {(notes: string[]) => void} [opts.onNotice]  분배를 읽으며 알릴 말이 생겼을 때
 * @returns {Promise<object>} 마지막으로 본 nextRoundAction() 결과 (wait면 기다리는 메시지 포함)
 */
export async function driveRound({ room, runner, stopped = () => false, onChange = () => {}, onNotice = () => {} }) {
  let last = { type: "none" };
  for (let guard = 0; guard < 64; guard += 1) {
    if (stopped()) break;
    const round = room.round;
    if (!isActiveRound(round)) break;
    const act = nextRoundAction(room, round);
    last = act;
    const lead = findParticipant(room, round.leadId);
    const base = round.excludeIds || [];

    if (act.type === "settle") {
      settleRound(room, round);
      onChange();
      if (round.notices.length) onNotice(round.notices);
      continue;
    }
    if (act.type === "plan") {
      const targets = activeAis(room)
        .filter((p) => p.id !== lead.id)
        .map((p) => p.name);
      await runner.runOne(lead, { request: round.request, mode: "plan", targets, excludeIds: base, roundId: round.id });
      continue;
    }
    if (act.type === "answer") {
      const plan = roundPlan(room, round);
      const planText = plan?.status === "sent" ? plan.text : "";
      // 분배문은 [큐 콜러의 분배]로 따로 들어가므로 답변 프롬프트의 대화 기록에서는 뺍니다.
      const excludeIds = planText ? [...base, plan.id] : base;
      await runner.runOne(act.participant, {
        request: round.request,
        mode: "answer",
        planText,
        excludeIds,
        roundId: round.id,
      });
      continue;
    }
    if (act.type === "summary") {
      await runner.runOne(lead, {
        request: round.request,
        mode: "summary",
        excludeIds: base,
        roundId: round.id,
        missing: act.missing,
      });
      continue;
    }
    if (act.type === "done") {
      round.status = "done";
      touchRound(round);
      onChange();
    }
    break; // done · wait · blocked
  }
  return last;
}

/**
 * 옛 저장본(v3 이하): 일 분배 메시지의 roundStatus='waiting'만 있던 라운드를 room.round로 옮깁니다.
 * 분배 메시지에 roundId를 붙여 같은 라운드로 묶습니다.
 */
export function migrateLegacyRound(room) {
  if (room.round) return room.round;
  for (let i = room.messages.length - 1; i >= 0; i -= 1) {
    const m = room.messages[i];
    if (m.role === "plan" && m.roundStatus === "waiting") {
      const round = createRound({ request: m.request, leadId: m.authorId, excludeIds: m.contextExcludeIds || [] });
      m.roundId = round.id;
      round.startedAt = m.createdAt || round.startedAt;
      return round;
    }
  }
  return null;
}
