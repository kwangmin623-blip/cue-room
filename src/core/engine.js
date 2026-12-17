/**
 * engine.js — 한 번의 "큐"가 어떻게 흘러가는지
 *
 *  · resolveRoute   : 이 AI를 지금 API로 부를 수 있는지, 복붙 브리지로 가야 하는지 판단
 *  · callAI         : 프롬프트를 만들고 어댑터를 부름 (실패 시에도 콜 카드를 붙여 준다)
 *  · createRunner   : 대화에 '답변 준비 중' 메시지를 만들고 결과로 채우는 실행기
 *
 * 화면(UI)은 이 파일을 부르기만 하고, 어떤 AI를 어떤 순서로 부를지는 UI가 정합니다.
 */

import { MAX_CONTEXT_CHARS, PROVIDERS, answerLengthFor, createMessage } from "./models.js";
import { buildSystemPrompt, buildUserPrompt, buildTranscript, buildCallCard } from "./prompt.js";
import { BridgeNeeded, ProviderError } from "../providers/http.js";
import { callAdapter } from "../providers/index.js";

/** 이 AI를 어떻게 부를 수 있는지 */
export function resolveRoute(participant, settings) {
  const providerId = participant.provider || "bridge";
  const meta = PROVIDERS[providerId] || PROVIDERS.bridge;
  // 참가자에 모델을 넣었으면 그것이 우선, 비었으면 설정의 기본 모델, 그것도 없으면 제공자 기본값.
  const own = (participant.model || "").trim();
  const fromSettings = (settings?.models?.[providerId] || "").trim();
  const model = own || fromSettings || meta.defaultModel || "";
  const modelSource = own ? "participant" : fromSettings ? "settings" : "default";

  if (providerId === "demo") return { mode: "demo", providerId, model: "", search: "none" };
  if (!meta.needsKey) {
    return {
      mode: "bridge",
      providerId,
      model: "",
      reason: `${meta.label}는 이 앱에서 자동으로 답하지 않습니다. 콜 카드를 복사해 그 AI 앱에 붙여 넣어 주세요.`,
    };
  }
  const key = (settings?.keys?.[providerId] || "").trim();
  if (!key) {
    return {
      mode: "bridge",
      providerId,
      model,
      reason: `${meta.label} 키가 없습니다. 설정에서 키를 넣거나 콜 카드로 부를 수 있습니다.`,
    };
  }
  // 검색 도구는 제미나이 + 설정의 '구글 검색'을 켰을 때만 붙습니다.
  const search = providerId === "gemini" && settings?.geminiSearch === true ? "grounded" : "none";
  return { mode: "api", providerId, key, model: model || meta.defaultModel, modelSource, search };
}

export function preparePrompts({
  room,
  participant,
  request,
  mode = "answer",
  planText = "",
  targets = [],
  beforeId = null,
  excludeIds = [],
  missing = [],
  search = "unknown",
}) {
  // 답 길이: 요청의 #길게 같은 꼬리표 > 방 설정. 분배(plan)는 짧은 목록이라 늘리지 않습니다.
  const length = mode === "plan" ? "normal" : answerLengthFor(room, request);
  const system = buildSystemPrompt(participant, room, { search, length });
  // excludeIds: [요청]·[큐 콜러의 분배]로 따로 들어가는 메시지는 대화 기록에서 빼 두 번 들어가지 않게 합니다.
  const transcript = buildTranscript(room, { maxChars: MAX_CONTEXT_CHARS, beforeId, excludeIds });
  const user = buildUserPrompt({ mode, request, transcript, planText, targets, missing });
  // 콜 카드는 다른 AI 앱에 붙여 넣으므로, 그 앱이 검색할 수 있을지 모르는 경우의 규칙으로 만듭니다.
  const cardSystem = search === "unknown" ? system : buildSystemPrompt(participant, room, { search: "unknown", length });
  const card = buildCallCard({ participant, system: cardSystem, user, mode });
  return { system, user, card };
}

/**
 * @returns {Promise<{text:string, via:'api'|'demo', provider:string}>}
 * @throws {BridgeNeeded|ProviderError}
 */
export async function callAI({
  room,
  participant,
  settings,
  request,
  mode = "answer",
  planText = "",
  targets = [],
  signal,
  beforeId = null,
  excludeIds = [],
  missing = [],
}) {
  const route = resolveRoute(participant, settings);
  const { system, user, card } = preparePrompts({
    room,
    participant,
    request,
    mode,
    planText,
    targets,
    beforeId,
    excludeIds,
    missing,
    search: route.search || "unknown",
  });

  if (route.mode === "bridge") throw new BridgeNeeded(route.reason, card);

  try {
    const text = await callAdapter(route.providerId, {
      apiKey: route.key,
      model: route.model,
      system,
      prompt: user,
      signal,
      participant,
      search: route.search === "grounded",
    });
    return { text: String(text || "").trim(), via: route.mode === "demo" ? "demo" : "api", provider: route.providerId };
  } catch (err) {
    if (err instanceof BridgeNeeded) throw err;
    if (err?.name === "AbortError") throw err;
    const wrapped =
      err instanceof ProviderError ? err : new ProviderError(err?.message || "알 수 없는 오류", { provider: route.providerId });
    wrapped.card = card; // API가 실패해도 복붙으로 답을 받을 수 있게
    throw wrapped;
  }
}

/**
 * 저장된 메시지의 콜 카드를 다시 만듭니다.
 * 카드 글은 저장하지 않으므로(용량), 그 메시지를 만들 때 쓴 요청·모드·분배와
 * 그 메시지 앞까지의 대화로 같은 카드를 재현합니다. 요청 정보가 없는 옛 메시지는 저장된 카드를 씁니다.
 */
export function cardForMessage(room, message, participant, { request = null } = {}) {
  if (!message) return "";
  if (request === null && !message.request && message.card) return message.card;
  if (!participant) return message.card || "";
  // request: 콜 카드 창에서 요청을 고쳐 '프롬프트 다시 만들기'를 누를 때. 나머지(대화 제외·분배·빠진 답)는 처음 카드와 같게.
  const req = request !== null ? request : message.request;
  return preparePrompts({
    room,
    participant,
    request: String(req || "").trim() || "(요청 없음)",
    mode: message.mode || "answer",
    planText: message.planText || "",
    targets: message.targets || [],
    beforeId: message.id,
    excludeIds: message.contextExcludeIds || [],
    missing: message.missing || [],
  }).card;
}

/**
 * 실행기. 대화에 메시지를 추가하고 상태를 바꿉니다.
 */
export function createRunner({ room, settings, signal, onAdd, onUpdate }) {
  const stopped = () => Boolean(signal?.aborted);

  async function runOne(
    participant,
    { request, mode = "answer", planText = "", targets = [], excludeIds = [], roundId = null, missing = [] }
  ) {
    const message = createMessage({
      roomId: room.id,
      authorId: participant.id,
      authorName: participant.name,
      authorEmoji: participant.emoji,
      kind: "ai",
      status: "pending",
      provider: participant.provider,
      role: mode === "plan" ? "plan" : mode === "summary" ? "summary" : null,
    });
    // '다시 시도'를 위해 이 답을 만들 때 쓴 요청을 남겨 둡니다.
    message.request = request;
    message.mode = mode;
    message.planText = planText;
    message.targets = targets;
    message.contextExcludeIds = excludeIds;
    message.roundId = roundId;
    message.missing = missing;
    onAdd(message);
    const patch = (fields) => {
      Object.assign(message, fields);
      onUpdate(message);
    };

    if (stopped()) {
      patch({ status: "error", error: "멈췄습니다." });
      return message;
    }

    try {
      // 이 메시지 앞까지의 대화만 씁니다(다시 시도로 제자리에 다시 받을 때도 그때의 맥락 그대로).
      const result = await callAI({
        room,
        participant,
        settings,
        request,
        mode,
        planText,
        targets,
        signal,
        beforeId: message.id,
        excludeIds,
        missing,
      });
      patch({
        text: result.text,
        status: "sent",
        via: result.via,
        provider: result.provider,
        error: null,
        card: null,
        canBridge: false,
      });
    } catch (err) {
      if (err instanceof BridgeNeeded) {
        patch({ status: "bridge", error: err.message, card: err.prompt, canBridge: true });
      } else if (err?.name === "AbortError") {
        patch({ status: "error", error: "멈췄습니다.", card: err.card || null, canBridge: Boolean(err.card) });
      } else {
        patch({
          status: "error",
          error: err?.message || "알 수 없는 오류",
          card: err?.card || null,
          canBridge: Boolean(err?.card),
        });
      }
    }
    return message;
  }

  return { runOne, stopped };
}
