/**
 * models.js — 큐룸의 데이터 모델
 *
 * Room · Participant · Message · AIProvider.
 * 이 파일은 DOM을 모르는 순수 데이터 계층입니다.
 * (2차 정식 서비스에서 서버 스키마로 그대로 옮길 수 있게 평평하게 유지합니다.)
 */

import { uid, nowIso } from "./id.js";
import { migrateLegacyRound, normalizeRound } from "./round.js";

export const SCHEMA_VERSION = 5;
export const MAX_PARTICIPANTS = 12;
export const MAX_CONTEXT_CHARS = 7000;

/** 연결 방식 */
export const PROVIDERS = {
  bridge: { id: "bridge", label: "복붙 브리지", emoji: "🔗", needsKey: false, defaultModel: "" },
  gemini: { id: "gemini", label: "제미나이 API", emoji: "✨", needsKey: true, defaultModel: "gemini-2.5-flash" },
  openai: { id: "openai", label: "OpenAI API", emoji: "🟢", needsKey: true, defaultModel: "gpt-4o-mini" },
  anthropic: { id: "anthropic", label: "Anthropic API", emoji: "📐", needsKey: true, defaultModel: "claude-sonnet-4-5" },
  demo: { id: "demo", label: "데모(응답 연습)", emoji: "🧪", needsKey: false, defaultModel: "" },
};

/** 방에 부를 수 있는 AI 기본 목록 */
export const AI_LIBRARY = [
  {
    key: "pikri",
    name: "피크리",
    emoji: "🥒",
    provider: "bridge",
    model: "",
    blurb: "일정·메일·조사·문서까지 챙기는 개인 비서",
    rolePrompt:
      "너는 이 작업실 주인의 개인 AI 비서 '피크리'다. 주인은 블로그를 꾸준히 발행하고 유튜브 채널을 준비하는 1인 창작자다. " +
      "일정·메일·자료 조사·문서 작성을 옆에서 챙긴다. 결론을 먼저 말하고, 바로 실행할 수 있는 형태로 정리한다. 확인하지 못한 것은 확인하지 못했다고 말한다.",
  },
  {
    key: "muse",
    name: "말랑이",
    emoji: "🫧",
    provider: "bridge",
    model: "",
    blurb: "인스타·클립·쇼츠 글감과 카드뉴스 문구",
    rolePrompt:
      "너는 이 작업실 주인의 SNS 담당 AI '말랑이'다. 인스타그램·네이버 클립·유튜브 쇼츠에 쓸 글감과 카드뉴스 문구를 짧고 감각적으로 뽑는다. " +
      "설명조로 늘어놓지 말고, 실제로 쓸 수 있는 문장을 바로 준다. 피크리와 글감이 겹치지 않게 매번 다른 각도를 잡는다.",
  },
  {
    key: "claude",
    name: "클로드",
    emoji: "📐",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    blurb: "목차·구조·반론 점검",
    rolePrompt:
      "너는 이 방의 구조 담당 '클로드'다. 글의 목차와 흐름을 세우고, 빠진 구멍·논리 비약·반대 의견을 먼저 지적한다. " +
      "문장을 늘리는 대신 구조를 바로잡는다. 지적할 때는 어디를 어떻게 고칠지 한 줄로 붙인다.",
  },
  {
    key: "chatgpt",
    name: "챗GPT",
    emoji: "🟢",
    provider: "openai",
    model: "gpt-4o-mini",
    blurb: "빠른 초안·선택지 만들기",
    rolePrompt:
      "너는 초안 담당 '챗GPT'다. 요청을 곧바로 쓸 수 있는 초안으로 만들고, 서로 다른 방향의 선택지를 2~3개 붙인다. " +
      "서론에서 설명하지 말고 결과물부터 보여 준다. 한국어로 짧고 담백하게 쓴다.",
  },
  {
    key: "gemini",
    name: "제미나이",
    emoji: "✨",
    provider: "gemini",
    model: "gemini-2.5-flash",
    blurb: "수치·논리·사실 점검",
    rolePrompt:
      "너는 점검 담당 '제미나이'다. 대화와 주어진 자료 안에서 수치·논리·사실 관계를 점검하고, 글에 들어갈 주장 중 확인이 필요한 것을 골라 짚는다. " +
      "검색 결과가 함께 오지 않았다면 최신 정보를 아는 것처럼 단정하지 않고 '확인 필요'로 적는다. 출처·날짜·링크를 지어내지 않는다.",
  },
];

/** 옛 기본 목록 키 → 지금 키 */
export const LEGACY_LIBRARY_KEYS = { pickle: "pikri" };

/** 기본 목록 AI의 지금 기본 역할 (이미 만든 방의 옛 역할 문구와 비교해 '기본 역할로 되돌리기'를 보여 줄 때) */
export function libraryRolePrompt(libraryKey) {
  const key = LEGACY_LIBRARY_KEYS[libraryKey] || libraryKey;
  return AI_LIBRARY.find((a) => a.key === key)?.rolePrompt || null;
}

/** 기본 방 프리셋 */
export const PRESETS = [
  {
    key: "blog",
    emoji: "✍️",
    title: "블로그 기획회의",
    desc: "주제 뽑기 → 목차 → 도입부까지 한 번에",
    aiKeys: ["pikri", "claude", "chatgpt", "gemini"],
    leadKey: "pikri",
    intro: "블로그 기획회의 방이에요. @이름으로 한 명만 부르거나, 👑 큐 콜러를 눌러 일을 나눠 맡길 수 있어요.",
  },
  {
    key: "youtube",
    emoji: "🎬",
    title: "유튜브 대본실",
    desc: "얼굴 없는 에세이 톡 '글토크' 톤 대본·콘티",
    aiKeys: ["claude", "muse", "chatgpt"],
    leadKey: "claude",
    intro: "유튜브 대본실이에요. 대본·콘티·제목·썸네일 문구까지 이어서 만들어요.",
  },
  {
    key: "polish",
    emoji: "🪄",
    title: "글 교정실",
    desc: "AI 티 나는 문장, 도입부, 말투 다듬기",
    aiKeys: ["pikri", "claude", "chatgpt"],
    leadKey: "pikri",
    intro: "글 교정실이에요. 원고를 붙여 넣으면 도입부·말투·상투어를 잡아요.",
  },
  {
    key: "free",
    emoji: "💬",
    title: "자유 AI 작업실",
    desc: "다섯 AI를 다 불러 두고 아무거나",
    aiKeys: ["pikri", "claude", "chatgpt", "gemini", "muse"],
    leadKey: "pikri",
    intro: "자유 작업실이에요. 다섯 AI가 대기 중입니다. 필요할 때 @이름으로 부르세요.",
  },
];

export const DEFAULT_SETTINGS = {
  humanName: "나",
  theme: "dark",
  keys: { gemini: "", openai: "", anthropic: "" },
  models: {
    gemini: PROVIDERS.gemini.defaultModel,
    openai: PROVIDERS.openai.defaultModel,
    anthropic: PROVIDERS.anthropic.defaultModel,
  },
  autoOpenBridge: true,
  // 켜면 제미나이 API 호출에 구글 검색(Grounding with Google Search)을 붙이고 출처를 답 끝에 남깁니다. 사용료가 따로 들 수 있어 기본은 끔.
  geminiSearch: false,
  // false면 API 키를 이 탭(sessionStorage)에만 두고, 탭을 닫으면 지웁니다.
  rememberKeys: false,
};

/* ── 팩토리 ─────────────────────────────────────────── */

export function createParticipant({
  kind = "ai",
  name,
  emoji = "🤖",
  rolePrompt = "",
  provider = "bridge",
  model = "",
  isLead = false,
  enabled = true,
  libraryKey = null,
} = {}) {
  return {
    id: uid(kind === "human" ? "p" : "ai"),
    kind,
    name: (name || (kind === "human" ? "사람" : "AI")).trim(),
    emoji,
    rolePrompt,
    provider,
    model,
    isLead: Boolean(isLead && kind === "ai"),
    enabled: enabled !== false,
    libraryKey,
    createdAt: nowIso(),
  };
}

export function createHuman(name = "나") {
  return createParticipant({ kind: "human", name, emoji: name.slice(0, 1) || "나" });
}

export function participantFromLibrary(key, { isLead = false } = {}) {
  const item = AI_LIBRARY.find((a) => a.key === key);
  if (!item) throw new Error(`알 수 없는 AI: ${key}`);
  return createParticipant({
    kind: "ai",
    name: item.name,
    emoji: item.emoji,
    rolePrompt: item.rolePrompt,
    provider: item.provider,
    model: item.model,
    isLead,
    libraryKey: item.key,
  });
}

export function createMessage({
  roomId,
  authorId = null,
  authorName = "안내",
  authorEmoji = "🎛️",
  kind = "text",
  text = "",
  mentions = [],
  status = "sent",
  role = null,
  provider = null,
  via = null,
  error = null,
  card = null,
  request = "",
  mode = "answer",
  planText = "",
  targets = [],
  canBridge = false,
  contextExcludeIds = [],
  roundId = null,
  missing = [],
} = {}) {
  return {
    id: uid("m"),
    roomId,
    authorId,
    authorName,
    authorEmoji,
    kind,
    text,
    mentions,
    status,
    role,
    provider,
    via,
    error,
    card,
    request,
    mode,
    planText,
    targets,
    // 콜 카드로 답을 받을 수 있는 메시지인지. 카드 글은 저장하지 않고 열 때 다시 만듭니다.
    canBridge,
    // 프롬프트의 대화 기록에서 뺀 메시지(요청·분배와 겹치는 것). 카드를 다시 만들 때 같게 쓰려고 남깁니다.
    contextExcludeIds,
    // 👑 라운드에서 만든 메시지면 그 라운드 id (room.round.id)
    roundId,
    // 정리 메시지만: 사용자가 건너뛰었거나 빠져서 정리에 들어가지 못한 답의 이름
    missing,
    createdAt: nowIso(),
  };
}

/**
 * 방 생성. presetKey가 있으면 프리셋 참가자를 채웁니다.
 */
export function createRoom({ title, emoji = null, presetKey = null, humanName = "나" } = {}) {
  const preset = PRESETS.find((p) => p.key === presetKey) || null;
  const room = {
    id: uid("room"),
    title: (title || preset?.title || "새 작업실").trim(),
    emoji: emoji || preset?.emoji || "🎛️",
    presetKey: preset?.key || null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    participants: [],
    messages: [],
    settings: { retentionDays: null, autoLead: true },
    // 진행 중(또는 마지막) 👑 큐 콜러 라운드. src/core/round.js 참고.
    round: null,
  };

  room.participants.push(createHuman(humanName));

  if (preset) {
    for (const key of preset.aiKeys) {
      room.participants.push(participantFromLibrary(key, { isLead: key === preset.leadKey }));
    }
    room.messages.push(
      createMessage({
        roomId: room.id,
        kind: "system",
        text: preset.intro,
      })
    );
  }
  return room;
}

/** 저장본을 현재 스키마에 맞춰 보정합니다. */
export function normalizeRoom(room) {
  const out = {
    id: room.id || uid("room"),
    title: room.title || "이름 없는 방",
    emoji: room.emoji || "🎛️",
    presetKey: room.presetKey || null,
    createdAt: room.createdAt || nowIso(),
    updatedAt: room.updatedAt || room.createdAt || nowIso(),
    participants: Array.isArray(room.participants) ? room.participants.map(normalizeParticipant) : [],
    messages: Array.isArray(room.messages) ? room.messages.map(normalizeMessage) : [],
    settings: Object.assign({ retentionDays: null, autoLead: true }, room.settings || {}),
  };
  if (!out.participants.some((p) => p.kind === "human")) {
    out.participants.unshift(createHuman("나"));
  }
  // v4: 라운드 상태를 room.round에 둡니다. 옛 저장본의 '분배 대기'는 라운드로 옮깁니다.
  out.round = normalizeRound(room.round);
  if (!out.round && Array.isArray(room.messages)) {
    const legacy = room.messages.map((m, i) => ({ ...out.messages[i], roundStatus: m?.roundStatus }));
    const round = migrateLegacyRound({ messages: legacy });
    if (round) {
      const planId = legacy.find((m) => m.roundId === round.id)?.id;
      const plan = out.messages.find((m) => m.id === planId);
      if (plan) plan.roundId = round.id;
      out.round = round;
    }
  }
  return out;
}

export function normalizeParticipant(p) {
  return {
    id: p.id || uid(p.kind === "human" ? "p" : "ai"),
    kind: p.kind === "human" ? "human" : "ai",
    name: p.name || "이름 없음",
    emoji: p.emoji || (p.kind === "human" ? "나" : "🤖"),
    rolePrompt: p.rolePrompt || "",
    provider: p.provider || "bridge",
    model: p.model || "",
    isLead: Boolean(p.isLead) && p.kind !== "human",
    enabled: p.enabled !== false,
    // v5: 피크리의 기본 목록 키를 'pickle'에서 'pikri'로 바꿨습니다(@pikri 별칭). 옛 저장본도 같은 AI로 이어지게 옮깁니다.
    libraryKey: LEGACY_LIBRARY_KEYS[p.libraryKey] || p.libraryKey || null,
    createdAt: p.createdAt || nowIso(),
  };
}

export function normalizeMessage(m) {
  return {
    id: m.id || uid("m"),
    roomId: m.roomId || null,
    authorId: m.authorId || null,
    authorName: m.authorName || "안내",
    authorEmoji: m.authorEmoji || "🎛️",
    kind: ["text", "ai", "system"].includes(m.kind) ? m.kind : "text",
    text: m.text || "",
    mentions: Array.isArray(m.mentions) ? m.mentions : [],
    status: m.status || "sent",
    role: m.role || null,
    provider: m.provider || null,
    via: m.via || null,
    error: m.error || null,
    card: m.card || null,
    request: m.request || "",
    mode: m.mode || "answer",
    planText: m.planText || "",
    targets: Array.isArray(m.targets) ? m.targets : [],
    // v1 저장본: 카드 글이 있었거나 브리지 대기였으면 콜 카드로 받을 수 있는 메시지
    canBridge: typeof m.canBridge === "boolean" ? m.canBridge : Boolean(m.card) || m.status === "bridge",
    contextExcludeIds: Array.isArray(m.contextExcludeIds) ? m.contextExcludeIds.filter((x) => typeof x === "string") : [],
    roundId: typeof m.roundId === "string" ? m.roundId : null,
    missing: Array.isArray(m.missing) ? m.missing.filter((x) => typeof x === "string") : [],
    createdAt: m.createdAt || nowIso(),
  };
}

/* ── 조회 헬퍼 ──────────────────────────────────────── */
export const humans = (room) => room.participants.filter((p) => p.kind === "human");
export const ais = (room) => room.participants.filter((p) => p.kind === "ai");
export const activeAis = (room) => ais(room).filter((p) => p.enabled);
/** 👑 큐 콜러. 꺼 둔(enabled=false) AI는 큐 콜러로 부르지 않습니다. */
export const leadAi = (room) => ais(room).find((p) => p.isLead && p.enabled) || null;
export const findParticipant = (room, id) => room.participants.find((p) => p.id === id) || null;
