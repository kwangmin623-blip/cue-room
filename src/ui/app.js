/**
 * app.js — 큐룸 화면과 흐름
 *
 *  방 목록 · 대화 · 참가자 · 모달을 그리고,
 *  "누구를 어떤 순서로 부를지"만 정합니다. AI 호출은 core/engine.js가 합니다.
 */

import {
  AI_LIBRARY,
  ANSWER_LENGTHS,
  DEFAULT_ANSWER_LENGTH,
  DEFAULT_SETTINGS,
  MAX_PARTICIPANTS,
  PRESETS,
  PROVIDERS,
  activeAis,
  ais,
  createHuman,
  createMessage,
  createParticipant,
  createRoom,
  findParticipant,
  leadAi,
  libraryRolePrompt,
  participantFromLibrary,
} from "../core/models.js";
import {
  KEYS_KEY,
  RUNNING_KEY,
  MAX_IMPORT_BYTES,
  STORAGE_KEY,
  createLocalRepository,
  emptyState,
  mergeStates,
  otherTabRunning,
  parseImport,
  serializeState,
} from "../core/repository.js";
import { parseMentions, reservedNameReason, stripMentions } from "../core/mentions.js";
import {
  applyEditedRequest,
  createRound,
  driveRound as driveRoundSteps,
  isActiveRound,
  nextRoundAction,
  roundPlan,
  roundSteps,
  roundSummary,
  skipRoundPlan,
  skipRoundStep,
  touchRound,
} from "../core/round.js";
import { cardForMessage, createRunner, preparePrompts, resolveRoute } from "../core/engine.js";
import { roomToMarkdown, providerSummary } from "../core/export.js";
import { dateLabel, fullLabel, relativeLabel, timeLabel } from "../core/time.js";
import { mdToHtml } from "./markdown.js";
import { autoGrow, clear, copyText, downloadText, h, qs, safeFilename } from "./dom.js";

/* ── 상태 ───────────────────────────────────────────── */
const repo = createLocalRepository();
let state = repo.load();

const ui = {
  busy: false,
  abort: null,
  menuOpen: false,
  // 모달을 닫으면 포커스를 돌려줄 요소
  modalReturnFocus: null,
  saveFailed: false,
  // 여러 탭: 다른 탭이 저장한 변경을 아직 합치지 않았으면 true
  externalPending: false,
  // 마지막으로 다른 탭과 맞춘 뒤 이 탭에서 바꾼 방·설정
  dirtyRoomIds: new Set(),
  settingsDirty: false,
  deletedMessageIds: new Set(),
  deletedRoomIds: new Set(),
  syncNoticeShown: false,
  heartbeat: null,
  runningRoomId: null,
};

const $ = (sel) => qs(sel);
const room = () => state.rooms.find((r) => r.id === state.currentRoomId) || null;

/* ── 저장 ───────────────────────────────────────────── */
function save() {
  if (ui.externalPending) mergeFromOtherTab();
  const ok = repo.save(state);
  if (ok) {
    ui.dirtyRoomIds.clear();
    ui.settingsDirty = false;
  }
  if (ok !== !ui.saveFailed) {
    ui.saveFailed = !ok;
    renderMe();
    if (!ok && repo.saveBlocked) {
      toast("읽지 못한 원본을 지키려고 저장을 멈췄습니다. 설정 → 데이터에서 원본을 내려받은 뒤 '원본 지우기'를 누르면 다시 저장합니다.", 9000);
    } else if (!ok) {
      toast("저장하지 못했습니다(저장 공간 부족 등). 새로고침하면 최근 대화가 사라질 수 있으니 .md나 JSON으로 내보내 두세요.", 8000);
    } else {
      toast("다시 저장되고 있습니다.");
    }
  }
  return ok;
}
function touchRoom(r) {
  if (r) {
    r.updatedAt = new Date().toISOString();
    ui.dirtyRoomIds.add(r.id);
  }
  save();
}
/** 가져오기·초기화처럼 상태를 통째로 바꿀 때: 다른 탭과 합치지 않고 이 상태로 저장합니다. */
function replaceState(next) {
  state = next;
  ui.externalPending = false;
  ui.deletedMessageIds.clear();
  ui.deletedRoomIds.clear();
  ui.dirtyRoomIds.clear();
  ui.settingsDirty = false;
  return save();
}
function touchSettings() {
  ui.settingsDirty = true;
  save();
}

/* ── 여러 탭 ────────────────────────────────────────── */
/** 다른 탭이 저장한 상태를 읽어 이 탭의 변경과 합칩니다. */
function mergeFromOtherTab() {
  ui.externalPending = false;
  const theirs = repo.load();
  // 다른 탭이 남긴 저장본을 읽지 못했으면(원본은 repo가 따로 옮겨 둠) 이 탭의 상태를 그대로 둡니다.
  if (repo.lastLoadOk === false) return;
  // 답을 받는 중인 방은 실행기가 붙잡고 있으므로 항상 이 탭의 객체를 유지합니다.
  const dirty = new Set(ui.dirtyRoomIds);
  if (ui.runningRoomId) dirty.add(ui.runningRoomId);
  state = mergeStates(state, theirs, {
    dirtyRoomIds: [...dirty],
    settingsDirty: ui.settingsDirty,
    deletedMessageIds: [...ui.deletedMessageIds],
    deletedRoomIds: [...ui.deletedRoomIds],
  });
}

function onStorageEvent(e) {
  if (e.storageArea && e.storageArea !== repo.storage) return;
  if (e.key !== null && e.key !== STORAGE_KEY && e.key !== KEYS_KEY) return;
  ui.externalPending = true;
  // 모달이 열려 있으면 모달이 붙잡은 객체가 바뀌지 않게, 닫힐 때(또는 저장할 때) 합칩니다.
  if (!$("#modal-root").hidden) return;
  syncFromOtherTab();
}

function syncFromOtherTab() {
  if (!ui.externalPending) return;
  mergeFromOtherTab();
  applyTheme();
  renderAll();
  if (!ui.syncNoticeShown) {
    ui.syncNoticeShown = true;
    toast("다른 탭에서 바뀐 내용을 합쳤습니다. 큐룸은 한 탭에서 쓰는 것이 가장 안전합니다.");
  }
}

/** 답을 받는 동안 '이 탭이 살아 있다'는 신호. 다른 탭이 열릴 때 준비 중 메시지를 오류로 바꾸지 않게 합니다. */
function startHeartbeat() {
  const beat = () => {
    try {
      repo.storage.setItem(RUNNING_KEY, JSON.stringify({ ts: Date.now() }));
    } catch {
      /* 무시 */
    }
  };
  beat();
  clearInterval(ui.heartbeat);
  ui.heartbeat = setInterval(beat, 5000);
}
function stopHeartbeat() {
  clearInterval(ui.heartbeat);
  ui.heartbeat = null;
  try {
    repo.storage.removeItem(RUNNING_KEY);
  } catch {
    /* 무시 */
  }
}

/* ── 시작 ───────────────────────────────────────────── */
function boot() {
  applyTheme();

  if (!state.rooms.length) {
    const first = createRoom({ presetKey: "blog", humanName: state.settings.humanName });
    state.rooms.push(first);
    state.currentRoomId = first.id;
    ui.dirtyRoomIds.add(first.id);
    save();
  }

  // 지난번에 앱을 닫아 '답변 준비 중'으로 남은 메시지는 다시 시도할 수 있게 돌려 놓습니다.
  // 단, 다른 탭이 지금 답을 받는 중이면 그 탭의 메시지이므로 건드리지 않습니다.
  let stale = 0;
  const rooms = otherTabRunning(repo.storage) ? [] : state.rooms;
  for (const r of rooms) {
    for (const m of r.messages) {
      if (m.status === "pending") {
        m.status = "error";
        m.error = "앱이 닫혀 답변을 받지 못했습니다. '다시 시도'를 누르면 다시 부릅니다.";
        stale += 1;
        ui.dirtyRoomIds.add(r.id);
      }
    }
  }
  if (stale) save();

  const fromHash = readHashRoom();
  if (fromHash && state.rooms.some((r) => r.id === fromHash)) state.currentRoomId = fromHash;
  if (!room()) state.currentRoomId = state.rooms[0]?.id || null;

  bindEvents();
  renderAll();
  if (repo.kind === "memory") {
    toast("이 브라우저는 저장이 막혀 있어 새로고침하면 대화가 사라집니다.");
  } else if (repo.unreadable) {
    toast(
      repo.unreadable.kept
        ? `저장된 데이터를 읽지 못해(${repo.unreadable.reason}) 원본을 따로 남겼습니다. 설정 → 데이터에서 내려받을 수 있습니다.`
        : `저장된 데이터를 읽지 못했고(${repo.unreadable.reason}) 원본을 옮길 공간도 없어, 원본을 지키려고 저장을 멈췄습니다. 설정 → 데이터에서 내려받아 주세요.`,
      10000
    );
  } else if (repo.migratedKeys) {
    // 옛 저장본의 키를 새 칸으로 옮기며 본문에서는 뺍니다.
    ui.settingsDirty = true;
    save();
    toast("API 키를 '이 기기에 기억하기'로 옮겼습니다. 공용 기기라면 설정에서 끄세요.", 7000);
  }
}

function readHashRoom() {
  const m = /[#&]room=([A-Za-z0-9_-]+)/.exec(location.hash || "");
  return m ? m[1] : null;
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme === "light" ? "light" : "dark";
}

/* ── 렌더 ───────────────────────────────────────────── */
function renderAll() {
  renderRoomList();
  renderHeader();
  renderCrew();
  renderTranscript();
  renderRoundBar();
  renderMentionBar();
  renderMe();
}

function renderMe() {
  const name = state.settings.humanName || "나";
  $("#me-name").textContent = name;
  $("#me-avatar").textContent = name.slice(0, 1) || "나";
  const sub = $("#me-sub");
  sub.textContent =
    repo.kind === "memory" ? "저장 안 됨(임시)" : ui.saveFailed ? "⚠️ 저장 안 됨 · 내보내기 권장" : "이 브라우저에 저장 중";
  sub.classList.toggle("is-warn", repo.kind === "memory" || ui.saveFailed);
}

function renderRoomList() {
  const list = clear($("#room-list"));
  for (const r of state.rooms) {
    const aiCount = activeAis(r).length;
    const isActive = r.id === state.currentRoomId;
    const item = h(
      "li",
      {},
      h(
        "button",
        {
          class: `room-item${isActive ? " is-active" : ""}`,
          type: "button",
          title: `${r.title} · AI ${aiCount}명`,
          onclick: () => switchRoom(r.id),
        },
        h("span", { class: "r-emoji", text: r.emoji || "🎛️" }),
        h(
          "span",
          { class: "r-text" },
          h("span", { class: "r-name", text: r.title }),
          h("span", { class: "r-meta", text: `AI ${aiCount} · ${relativeLabel(r.updatedAt)}` })
        )
      )
    );
    list.append(item);
  }
}

function renderHeader() {
  const r = room();
  if (!r) return;
  $("#room-title").textContent = `${r.emoji || "🎛️"} ${r.title}`;
  const active = activeAis(r).length;
  const lead = leadAi(r);
  const bits = [`AI ${active}명`, `참가자 ${r.participants.length}명`];
  if (lead) bits.push(`👑 ${lead.name}`);
  const summary = providerSummary(r);
  if (summary) bits.push(summary);
  $("#room-sub").textContent = bits.join(" · ");
  $("#crew-count").textContent = String(r.participants.length);
  $("#crew-limit").textContent = `· ${r.participants.length}/${MAX_PARTICIPANTS}`;
}

function renderCrew() {
  const r = room();
  const list = clear($("#crew-list"));
  if (!r) return;

  for (const p of r.participants) {
    if (p.kind === "human") {
      list.append(
        h(
          "li",
          {},
          h(
            "button",
            {
              class: "crew-item",
              type: "button",
              onclick: () => openSettings(),
              title: "내 이름 바꾸기",
            },
            h("span", { class: "avatar avatar-me", text: p.emoji || p.name.slice(0, 1) }),
            h(
              "span",
              { class: "c-text" },
              h("span", { class: "c-name" }, p.name, h("span", { class: "badge", text: "나" })),
              h("span", { class: "c-role", text: "방 주인 · 시키는 사람" })
            )
          )
        )
      );
      continue;
    }

    const route = resolveRoute(p, state.settings);
    const dot = route.mode === "api" ? "on" : "warn";
    const providerLabel = PROVIDERS[p.provider]?.label || "복붙 브리지";
    const own = route.modelSource === "participant";
    const shortStatus =
      route.mode === "api"
        ? own
          ? "지정 모델" // 참가자에게 넣은 모델이 우선(자세한 건 마우스를 올리면)
          : "자동 답변"
        : route.mode === "demo"
        ? "데모"
        : "콜 카드";
    const dotTitle =
      route.mode === "api"
        ? `${providerLabel} · ${route.model}${own ? " — 이 참가자에게 넣은 모델이 설정의 기본 모델보다 우선합니다" : " — 설정의 기본 모델"}`
        : route.reason || providerLabel;
    const roleLine = (p.rolePrompt || "").replace(/\s+/g, " ").slice(0, 46) || "역할 없음";

    list.append(
      h(
        "li",
        {},
        h(
          "button",
          {
            class: `crew-item${p.enabled ? "" : " is-off"}`,
            type: "button",
            title: `${p.name} 편집`,
            onclick: () => openParticipantEditor(p.id),
          },
          h("span", { class: "avatar avatar-ai", text: p.emoji || "🤖" }),
          h(
            "span",
            { class: "c-text" },
            h(
              "span",
              { class: "c-name" },
              p.name,
              p.isLead ? h("span", { class: "crown", title: "큐 콜러" }, "👑") : null,
              !p.enabled ? h("span", { class: "badge", text: "꺼짐" }) : null
            ),
            h("span", { class: "c-role", text: roleLine })
          ),
          h(
            "span",
            { class: "c-side", title: dotTitle },
            h("span", { class: "status-dot " + dot }),
            h("span", { class: "c-role", text: shortStatus })
          )
        )
      )
    );
  }
}

function renderTranscript() {
  const r = room();
  const box = $("#transcript");
  if (!r) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;

  const inner = h("div", { class: "transcript-inner" });
  if (!r.messages.length) inner.append(renderEmptyRoom());
  for (const m of r.messages) inner.append(renderMessage(m, r));

  clear(box).append(inner);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

/* 답을 받는 동안에는 대화 전체를 다시 그리지 않고 그 메시지 하나만 바꿉니다(긴 대화에서 버벅임 방지). */
const isNearBottom = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 140;

function appendMessageEl(m, r) {
  const inner = $("#transcript .transcript-inner");
  if (r !== room() || !inner || inner.querySelector(".empty-room")) return renderTranscript();
  const box = $("#transcript");
  const near = isNearBottom(box);
  inner.append(renderMessage(m, r));
  if (near) box.scrollTop = box.scrollHeight;
  renderRoundBar();
}

function updateMessageEl(m, r) {
  if (r !== room()) return;
  const box = $("#transcript");
  const old = box.querySelector(`[data-msg-id="${CSS.escape(m.id)}"]`);
  if (!old) return renderTranscript();
  const near = isNearBottom(box);
  old.replaceWith(renderMessage(m, r));
  if (near) box.scrollTop = box.scrollHeight;
  renderRoundBar();
}

function renderEmptyRoom() {
  const tips = [
    ["@피크리 이번 주 블로그 주제 5개 뽑아 줘", "한 명만 부르기"],
    ["@all 이 글 도입부 같이 봐 줘", "방의 AI 전부 부르기"],
    ["👑 큐 콜러", "팀장 AI가 일을 나누고 마지막에 정리"],
  ];
  return h(
    "div",
    { class: "empty-room" },
    h("div", { class: "big", text: "🎛️" }),
    h("h2", { text: "무대가 비어 있어요" }),
    h("p", { text: "시키고 싶은 일을 그냥 적어 보세요. AI를 부르지 않아도 대화는 이 방에 남습니다." }),
    h(
      "div",
      { class: "empty-tips" },
      ...tips.map(([text, desc]) =>
        h(
          "button",
          {
            class: "empty-tip",
            type: "button",
            onclick: () => {
              const input = $("#composer-input");
              input.value = text.startsWith("👑") ? "" : text;
              autoGrow(input);
              input.focus();
              if (text.startsWith("👑")) toast("입력창 위 👑 큐 콜러 버튼을 누르면 정리가 시작됩니다.");
            },
          },
          h("span", { text: "›" }),
          h("span", {}, h("b", { text: text }), ` — ${desc}`)
        )
      )
    )
  );
}

function messageBadges(m) {
  const badges = [];
  if (m.role === "plan") badges.push(h("span", { class: "badge badge-plan", text: "👑 일 분배" }));
  if (m.role === "summary") badges.push(h("span", { class: "badge badge-summary", text: "👑 정리" }));
  if (m.kind === "ai" && !m.role) {
    const p = room()?.participants.find((x) => x.id === m.authorId);
    if (p?.isLead) badges.push(h("span", { class: "badge badge-lead", text: "👑 큐 콜러" }));
  }
  if (m.via === "bridge") badges.push(h("span", { class: "badge badge-bridge", text: "🔗 복붙" }));
  if (m.via === "demo") badges.push(h("span", { class: "badge badge-demo", text: "🧪 데모" }));
  return badges;
}

function renderMessage(m, r) {
  if (m.kind === "system") {
    return h("div", { class: "msg-system", dataset: { msgId: m.id } }, h("span", { text: m.text }));
  }

  const isMe = m.kind === "text";
  const el = h("article", {
    class: `msg${isMe ? " me" : ""}`,
    dataset: { msgId: m.id },
  });

  el.append(
    h("div", { class: `avatar ${isMe ? "avatar-me" : "avatar-ai"}` }, m.authorEmoji || (isMe ? "나" : "🤖"))
  );

  const head = h(
    "div",
    { class: "msg-head" },
    h("span", { class: "msg-author", text: m.authorName }),
    ...messageBadges(m),
    h("span", { class: "msg-time", text: timeLabel(m.createdAt) })
  );

  if (m.text) {
    head.append(
      h(
        "span",
        { class: "msg-actions" },
        h("button", {
          class: "btn btn-ghost btn-xs",
          type: "button",
          dataset: { act: "copy-msg", id: m.id },
          title: "이 답 복사",
          text: "복사",
        })
      )
    );
  }
  el.append(h("div", { class: "msg-body" }, head));

  const body = el.querySelector(".msg-body");

  if (m.status === "pending") {
    body.append(
      h(
        "div",
        { class: "msg-status" },
        h("span", { class: "dots" }, h("i"), h("i"), h("i")),
        m.role === "plan" ? "일을 나누는 중…" : m.role === "summary" ? "정리하는 중…" : "답변 준비 중…"
      )
    );
    return el;
  }

  if (m.status === "bridge") {
    body.append(
      h(
        "div",
        { class: "msg-card" },
        h("p", { text: m.error || "이 AI는 아직 자동 연결이 없어 복붙으로 부릅니다." }),
        h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn btn-primary btn-sm",
            type: "button",
            dataset: { act: "open-bridge", id: m.id },
            text: "🔗 콜 카드 열기",
          }),
          h("button", {
            class: "btn btn-outline btn-sm",
            type: "button",
            dataset: { act: "copy-card", id: m.id },
            text: "프롬프트만 복사",
          })
        ),
        roundActions(m)
      )
    );
    return el;
  }

  if (m.status === "error") {
    body.append(
      h(
        "div",
        { class: "msg-card" },
        h("p", { class: "msg-error", text: m.error || "답변을 받지 못했습니다." }),
        h(
          "div",
          { class: "row" },
          m.card || m.canBridge
            ? h("button", {
                class: "btn btn-outline btn-sm",
                type: "button",
                dataset: { act: "open-bridge", id: m.id },
                text: "🔗 복붙으로 받기",
              })
            : null,
          h("button", {
            class: "btn btn-ghost btn-sm",
            type: "button",
            dataset: { act: "retry", id: m.id },
            text: "다시 시도",
          })
        ),
        roundActions(m)
      )
    );
    return el;
  }

  const textEl = h("div", { class: "msg-text", html: mdToHtml(m.text) });
  body.append(textEl);
  const round = roundActions(m);
  if (round) body.append(round);

  if (m.via === "bridge") {
    body.append(h("div", { class: "msg-note", text: "외부 AI 앱에서 받은 답을 붙여넣은 글입니다." }));
  }
  if (m.via === "demo") {
    body.append(h("div", { class: "msg-note", text: "연습용 데모 응답입니다. 실제 AI를 부르지 않았습니다." }));
  }
  if (m.mode === "summary" && m.missing?.length) {
    body.append(
      h("div", { class: "msg-note msg-missing", text: `⚠ 빠진 답: ${m.missing.join(", ")} — 이 답 없이 정리했습니다.` })
    );
  }
  return el;
}

/** 진행 중인 👑 라운드에서 기다리는 메시지(분배·답)에 '없이 진행' 버튼을 붙입니다. */
function roundActions(m) {
  const r = state.rooms.find((x) => x.id === m.roomId);
  const round = r?.round;
  // 이미 받은 답·받는 중인 답에는 붙이지 않습니다.
  if (!isActiveRound(round) || m.roundId !== round.id || m.status === "pending" || m.status === "sent") return null;
  if (m.mode === "plan" && !round.assignees) {
    return h(
      "div",
      { class: "row msg-round" },
      h("button", {
        class: "btn btn-ghost btn-sm",
        type: "button",
        dataset: { act: "round-skip-plan", id: m.id },
        text: "분배 없이 진행",
      })
    );
  }
  if (m.mode === "answer" && !round.skipped.includes(m.authorId)) {
    return h(
      "div",
      { class: "row msg-round" },
      h("button", {
        class: "btn btn-ghost btn-sm",
        type: "button",
        dataset: { act: "round-skip", id: m.authorId },
        text: "이 답 없이 진행",
      })
    );
  }
  return null;
}

/** 진행 중인 👑 라운드: 누가 답했고 누구를 기다리는지, 다음에 누를 버튼 */
function renderRoundBar() {
  const box = $("#round-bar");
  if (!box) return;
  const r = room();
  const round = r?.round;
  clear(box);
  if (!r || !isActiveRound(round)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const act = nextRoundAction(r, round);
  const busyHere = ui.busy && ui.runningRoomId === r.id;
  const lead = findParticipant(r, round.leadId);

  const chip = (label, stateName, title = "") =>
    h("span", { class: "round-step", dataset: { state: stateName }, title, text: label });
  const msgState = (m) =>
    !m ? "todo" : m.status === "sent" && m.text ? "done" : m.status === "pending" ? "running" : "waiting";
  const word = { todo: "", running: " …", waiting: " ⏸", done: " ✓", skipped: " (건너뜀)", gone: " (빠짐)" };

  const plan = roundPlan(r, round);
  const planState = round.planless ? "skipped" : msgState(plan);
  const steps = [chip(`👑 분배${word[planState]}`, planState)];
  for (const s of roundSteps(r, round)) {
    const waitWord = s.state === "waiting" ? (s.message?.status === "bridge" ? " 🔗 콜 카드 대기" : " ⚠ 오류·멈춤") : word[s.state];
    steps.push(chip(`${s.name}${waitWord}`, s.state));
  }
  if (!round.assignees) steps.push(chip("답 …", "todo"));
  const summaryState = msgState(roundSummary(r, round));
  steps.push(chip(`👑 정리${word[summaryState]}`, summaryState));

  const buttons = [];
  const btn = (text, act2, id = "", cls = "btn-outline") =>
    h("button", { class: `btn ${cls} btn-xs`, type: "button", dataset: { act: act2, id }, text });
  let note = "";
  if (busyHere) {
    note = "답을 받는 중입니다.";
  } else if (ui.busy) {
    note = "다른 방에서 답을 받는 중입니다. 끝나면 이어서 진행할 수 있습니다.";
  } else if (act.type === "blocked") {
    note = `${act.reason} 참가자에서 켜거나 라운드를 끝내 주세요.`;
  } else if (act.type === "wait") {
    const open = act.messages.filter((m) => m.status !== "pending");
    const w = open[0];
    if (!w) {
      note = "다른 탭에서 답을 받는 중입니다.";
    } else {
      const who = w.authorName;
      // 기다리는 답마다 받을 방법을 하나씩: 콜 카드 대기면 카드, 오류·멈춤이면 다시 시도
      for (const m of open) {
        if (m.status === "bridge") buttons.push(btn(`🔗 ${m.authorName} 콜 카드 열기`, "open-bridge", m.id, "btn-primary"));
        else buttons.push(btn(`다시 시도 (${m.authorName})`, "retry", m.id));
      }
      if (act.phase === "plan") {
        buttons.push(btn("분배 없이 진행", "round-skip-plan", w.id, "btn-ghost"));
        note = `${who}의 일 분배를 기다립니다.`;
      } else if (act.phase === "answer") {
        const others = act.messages.length - 1; // 이 답을 빼도 기다릴 답이 남는지
        buttons.push(btn(others ? `${who} 답 건너뛰기` : `${who} 답 없이 정리`, "round-skip", w.authorId, "btn-ghost"));
        note = `맡긴 답이 다 모이면 👑 ${lead?.name || "큐 콜러"}가 정리합니다.`;
      } else {
        note = "마지막 정리를 기다립니다.";
      }
    }
  } else if (["plan", "settle", "answer", "summary"].includes(act.type)) {
    buttons.push(btn("▶ 이어서 진행", "round-resume", "", "btn-primary"));
    note = "멈춘 라운드입니다. 이어서 진행하면 남은 차례부터 부릅니다.";
  }
  if (!busyHere) buttons.push(btn("라운드 끝내기", "round-end", "", "btn-ghost"));

  const req = round.request.length > 28 ? `${round.request.slice(0, 28)}…` : round.request;
  box.append(
    h(
      "div",
      { class: "round-head" },
      h("strong", { text: "👑 라운드" }),
      h("span", { class: "muted", text: req ? ` · ${req}` : "" })
    ),
    h("div", { class: "round-steps" }, ...steps),
    ...(round.notices || []).map((t) => h("p", { class: "round-note round-notice", text: `⚠ ${t}` })),
    note ? h("p", { class: "round-note", text: note }) : null,
    buttons.length ? h("div", { class: "row round-actions" }, ...buttons) : null
  );
}

function renderMentionBar() {
  const r = room();
  const bar = clear($("#mention-bar"));
  if (!r) return;
  const list = ais(r);
  if (!list.length) {
    bar.append(h("span", { class: "chip", text: "AI가 없습니다 · ＋ AI 부르기" }));
    return;
  }
  for (const p of list) {
    const chip = h(
      "button",
      {
        class: "chip",
        type: "button",
        title: `${p.name} 부르기${p.isLead ? " (큐 콜러)" : ""}${p.enabled ? "" : " · 꺼짐"}`,
        onclick: () => insertMention(p.name),
      },
      h("span", { text: `@${p.name}` }),
      p.isLead ? h("span", { class: "c-lead", text: "👑" }) : null,
      !p.enabled ? h("span", { class: "muted", text: "꺼짐" }) : null
    );
    bar.append(chip);
  }
  bar.append(
    h(
      "button",
      { class: "chip", type: "button", title: "모든 AI 부르기", onclick: () => insertMention("all") },
      h("span", { text: "@all" })
    )
  );
}

function insertMention(name) {
  const input = $("#composer-input");
  const token = `@${name} `;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  const before = input.value.slice(0, start);
  const after = input.value.slice(end);
  const glue = before && !/\s$/.test(before) ? " " : "";
  input.value = `${before}${glue}${token}${after}`;
  const pos = before.length + glue.length + token.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  autoGrow(input);
}

/* ── 이벤트 ─────────────────────────────────────────── */
function bindEvents() {
  $("#btn-send").addEventListener("click", handleSend);
  $("#btn-lead").addEventListener("click", handleLead);
  $("#btn-stop").addEventListener("click", () => {
    ui.abort?.abort();
    toast("멈췄습니다.");
  });

  const input = $("#composer-input");
  input.addEventListener("input", () => autoGrow(input));
  const fitPlaceholder = () => {
    const narrow =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(max-width: 560px)").matches
        : window.innerWidth <= 560;
    input.placeholder = narrow ? "@이름으로 부르기" : "무엇을 시킬까요? @이름으로 부르기";
  };
  fitPlaceholder();
  window.addEventListener("resize", fitPlaceholder);
  input.addEventListener("keydown", (e) => {
    // 한글 조합 중 Enter(사파리는 isComposing 대신 keyCode 229로 알려 줌)는 전송하지 않습니다.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      handleSend();
    }
  });

  $("#btn-new-room").addEventListener("click", openNewRoom);
  $("#btn-settings").addEventListener("click", openSettings);
  $("#btn-crew").addEventListener("click", toggleCrew);
  $("#btn-crew-close").addEventListener("click", closePanels);
  $("#btn-add-ai").addEventListener("click", openAddAi);
  $("#btn-add-human").addEventListener("click", openAddHuman);
  $("#btn-sidebar-open").addEventListener("click", openSidebar);
  $("#btn-sidebar-close").addEventListener("click", closePanels);
  $("#scrim").addEventListener("click", closePanels);

  $("#btn-room-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleRoomMenu();
  });
  $("#room-menu").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    hideRoomMenu();
    handleRoomMenu(btn.dataset.action);
  });
  document.addEventListener("click", (e) => {
    if (ui.menuOpen && !e.target.closest("#room-menu") && !e.target.closest("#btn-room-menu")) hideRoomMenu();
  });

  $("#transcript").addEventListener("click", handleTranscriptClick);
  $("#round-bar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (btn) handleRoundAction(btn.dataset.act, btn.dataset.id);
  });

  $("#modal-root").addEventListener("click", (e) => {
    if (e.target.matches("[data-close]")) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("#modal-root").hidden) closeModal();
      else if (ui.menuOpen) hideRoomMenu();
      else closePanels();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      if ($("#modal-root").hidden) handleSend();
    }
    if (e.key === "Tab" && !$("#modal-root").hidden) trapModalFocus(e);
  });

  window.addEventListener("storage", onStorageEvent);

  window.addEventListener("hashchange", () => {
    const id = readHashRoom();
    if (id && id !== state.currentRoomId && state.rooms.some((r) => r.id === id)) switchRoom(id, false);
  });
}

async function handleTranscriptClick(e) {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const id = btn.dataset.id;
  const r = room();
  const msg = r?.messages.find((m) => m.id === id);

  if (act === "copy-msg" && msg) {
    const ok = await copyText(msg.text);
    toast(ok ? "복사했습니다." : "복사하지 못했습니다. 길게 눌러 복사해 주세요.");
    return;
  }
  if (act === "copy-card" && msg) {
    const author = r.participants.find((p) => p.id === msg.authorId);
    const ok = await copyText(cardForMessage(r, msg, author) || "");
    toast(ok ? "프롬프트를 복사했습니다. AI 앱에 붙여 넣으세요." : "복사하지 못했습니다.");
    return;
  }
  if (act === "open-bridge" && msg) {
    openBridge({ participantId: msg.authorId, msgId: msg.id, request: msg.request || "", mode: msg.mode || "answer" });
    return;
  }
  if (act === "retry" && msg) {
    retryMessage(msg);
    return;
  }
  if (act === "round-skip-plan" || act === "round-skip") handleRoundAction(act, id);
}

/** 라운드 막대·메시지의 라운드 버튼 */
function handleRoundAction(act, id) {
  const r = room();
  const round = r?.round;
  if (!r) return;
  if (act === "open-bridge" || act === "retry") {
    const msg = r.messages.find((m) => m.id === id);
    if (!msg) return;
    if (act === "retry") return retryMessage(msg);
    return openBridge({ participantId: msg.authorId, msgId: msg.id, request: msg.request || "", mode: msg.mode || "answer" });
  }
  if (!isActiveRound(round)) return;
  if (ui.busy) return toast("아직 답변을 받는 중입니다. ■ 멈추기를 누르거나 끝난 뒤 눌러 주세요.");
  if (act === "round-resume") return resumeRound(r);
  if (act === "round-skip-plan") {
    skipRoundPlan(round);
    touchRoom(r);
    renderTranscript();
    toast("분배 없이 방의 AI들에게 같은 요청으로 답을 받습니다.");
    return resumeRound(r);
  }
  if (act === "round-skip") {
    const p = findParticipant(r, id);
    skipRoundStep(round, id);
    touchRoom(r);
    renderTranscript();
    toast(`${p?.name || "그 AI"}의 답 없이 진행합니다. 정리에 빠진 답으로 표시됩니다.`);
    return resumeRound(r);
  }
  if (act === "round-end") {
    round.status = "cancelled";
    touchRound(round);
    touchRoom(r);
    renderTranscript();
    renderRoundBar();
    toast("라운드를 끝냈습니다. 받은 답은 방에 그대로 있습니다.");
  }
}

/* ── 메시지 보내기 ──────────────────────────────────── */
function addUserMessage(text) {
  const r = room();
  if (!r) return null;
  const human = r.participants.find((p) => p.kind === "human") || createHuman(state.settings.humanName);
  const msg = createMessage({
    roomId: r.id,
    authorId: human.id,
    authorName: human.name,
    authorEmoji: human.emoji || human.name.slice(0, 1),
    kind: "text",
    text,
  });
  r.messages.push(msg);
  touchRoom(r);
  renderTranscript();
  return msg;
}

function handleSend() {
  const r = room();
  if (!r) return;
  const input = $("#composer-input");
  const text = input.value.trim();
  if (!text) {
    input.focus();
    return;
  }
  if (ui.busy) {
    toast("아직 답변을 받는 중입니다. ■ 멈추기를 누르고 보내 주세요.");
    return;
  }

  const userMsg = addUserMessage(text);
  input.value = "";
  autoGrow(input);

  const mentions = parseMentions(text, r.participants);
  const targets = mentions.all
    ? activeAis(r)
    : mentions.ids.map((id) => findParticipant(r, id)).filter((p) => p && p.enabled);

  if (!targets.length) {
    if (mentions.ids.length) toast("부른 AI가 꺼져 있습니다. 참가자에서 켜 주세요.");
    return;
  }
  const request = stripMentions(text, r.participants) || text;
  // 내 글은 [요청]으로 따로 들어가므로 대화 기록에서는 뺍니다.
  runAnswers({ request, targets, excludeIds: userMsg ? [userMsg.id] : [] });
}

function handleLead() {
  const r = room();
  if (!r) return;
  if (ui.busy) {
    toast("아직 답변을 받는 중입니다.");
    return;
  }
  if (!leadAi(r)) {
    const off = ais(r).find((p) => p.isLead && !p.enabled);
    toast(
      off
        ? `👑 큐 콜러(${off.name})가 꺼져 있습니다. 참가자에서 켜 주세요.`
        : "이 방에 👑 큐 콜러로 지정된 AI가 없습니다. 참가자를 눌러 지정해 주세요."
    );
    return;
  }
  const input = $("#composer-input");
  const text = input.value.trim();

  // 입력이 비어 있고 진행 중인 라운드가 있으면, 새 라운드 대신 그 라운드를 이어 갑니다.
  if (!text && isActiveRound(r.round)) {
    const act = nextRoundAction(r, r.round);
    if (act.type === "wait") {
      const w = act.messages.find((m) => m.status === "bridge") || act.messages.find((m) => m.status === "error");
      if (!w) return toast("다른 탭에서 답을 받는 중입니다.");
      if (w.status === "bridge" || w.canBridge) {
        openBridge({ participantId: w.authorId, msgId: w.id, request: w.request, mode: w.mode || "answer" });
        toast("콜 카드로 답을 받아 올리면 라운드를 이어 갑니다.");
        return;
      }
      return retryMessage(w);
    }
    if (act.type === "blocked") return toast(act.reason);
    return resumeRound(r);
  }

  const userMsg = text ? addUserMessage(text) : null;
  input.value = "";
  autoGrow(input);
  runLeadRound(text || "지금까지 대화를 하나의 결론으로 정리해 주세요.", userMsg ? [userMsg.id] : []);
}

function setBusy(busy) {
  ui.busy = busy;
  $("#btn-send").disabled = busy;
  $("#btn-lead").disabled = busy;
  $("#progress").hidden = !busy;
  $("#btn-stop").hidden = !busy;
  $("#composer-hint-text").textContent = busy
    ? "AI가 답하는 중입니다. 멈추려면 오른쪽 ■ 멈추기를 누르세요."
    : "Enter 전송 · Shift+Enter 줄바꿈 · @이름 호출 · 👑 큐 콜러 정리";
  renderRoundBar();
}

function makeRunner(r, { insertAt = null } = {}) {
  let at = insertAt;
  return createRunner({
    room: r,
    settings: state.settings,
    signal: ui.abort.signal,
    onAdd: (m) => {
      // '다시 시도'는 원래 자리에 다시 받습니다(첫 메시지만).
      let appended = true;
      if (at !== null && at >= 0 && at <= r.messages.length) {
        r.messages.splice(at, 0, m);
        appended = at === r.messages.length - 1;
        at = null;
      } else {
        r.messages.push(m);
      }
      touchRoom(r);
      if (appended) appendMessageEl(m, r);
      else renderTranscript();
    },
    onUpdate: (m) => {
      touchRoom(r);
      updateMessageEl(m, r);
    },
  });
}

const aborted = () => Boolean(ui.abort?.signal.aborted);

/** 한 번의 실행(답 받기)을 감쌉니다: 바쁨 표시 · 멈추기 · 다른 탭 신호 · 끝난 뒤 저장 */
async function withRun(r, fn, runnerOpts = {}) {
  ui.abort = new AbortController();
  ui.runningRoomId = r.id;
  setBusy(true);
  startHeartbeat();
  try {
    await fn(makeRunner(r, runnerOpts));
  } finally {
    setBusy(false);
    ui.abort = null;
    stopHeartbeat();
    ui.dirtyRoomIds.add(r.id);
    save();
    ui.runningRoomId = null;
    renderHeader();
    renderCrew();
    $("#composer-input").focus();
  }
}

async function runAnswers({ request, targets, planText = "", excludeIds = [] }) {
  const r = room();
  if (!r) return;
  if (ui.busy || targets.length === 0) return;

  await withRun(r, async (runner) => {
    const finished = [];
    for (const target of targets) {
      if (aborted()) break;
      finished.push(await runner.runOne(target, { request, mode: "answer", planText, excludeIds }));
    }
    if (!aborted()) maybeOpenBridge(finished);
  });
}

/**
 * 👑 큐 콜러 라운드: ① 일 분배 → ② 맡은 AI들이 각자 답 → ③ 정리.
 * 라운드 상태는 room.round에 저장합니다(새로고침·여러 탭에서도 이어 가게). 진행 판단은 core/round.js.
 * 분배나 답을 바로 받지 못하면(콜 카드·오류·멈춤) 그 자리에서 멈추고, 맡긴 답이 다 모이기 전에는 정리하지 않습니다.
 */
async function runLeadRound(request, excludeIds = []) {
  const r = room();
  const lead = r ? leadAi(r) : null;
  if (!r || !lead || ui.busy) return;

  // 새 라운드를 시작하면 앞서 진행하던 라운드는 내려놓습니다(받은 답은 방에 남음).
  if (isActiveRound(r.round)) {
    r.round.status = "cancelled";
    touchRound(r.round);
  }
  r.round = createRound({ request, leadId: lead.id, excludeIds });
  touchRoom(r);
  await withRun(r, (runner) => driveRound(runner, r));
}

/** 라운드를 할 수 있는 데까지 진행하고, 콜 카드를 기다리면 그 카드를 엽니다. */
async function driveRound(runner, r) {
  const last = await driveRoundSteps({
    room: r,
    runner,
    stopped: aborted,
    onChange: () => touchRoom(r),
    // 분배를 읽지 못했거나 방에 없는 이름·꺼진 AI가 있으면 알립니다(막대에도 남음).
    onNotice: (notes) => toast(`👑 ${notes.join(" ")}`, 7000),
  });
  if (last.type === "wait" && !aborted()) maybeOpenBridge(last.messages);
  renderRoundBar();
}

/** 멈춘(기다리던) 라운드를 이어 갑니다: 콜 카드 답을 올린 뒤, '이어서 진행', '이 답 없이'. */
function resumeRound(roomRef) {
  // 다른 탭과 합치는 사이 객체가 바뀌었을 수 있어 id로 다시 찾습니다.
  const r = state.rooms.find((x) => x.id === roomRef?.id);
  if (!r || !isActiveRound(r.round)) return;
  if (ui.busy) return toast("아직 답변을 받는 중입니다. 끝난 뒤 라운드 막대의 '이어서 진행'을 눌러 주세요.");
  if (otherTabRunning(repo.storage)) return toast("다른 탭에서 답을 받는 중입니다. 그 탭이 끝난 뒤 이어서 진행해 주세요.");
  const act = nextRoundAction(r, r.round);
  if (act.type === "blocked") return toast(act.reason);
  if (act.type === "wait") {
    renderRoundBar();
    return maybeOpenBridge(act.messages);
  }
  withRun(r, (runner) => driveRound(runner, r));
}

function maybeOpenBridge(messages) {
  if (state.settings.autoOpenBridge === false) return;
  const first = (messages || []).find((m) => m.status === "bridge");
  if (!first) return;
  // 답을 받는 사이 다른 방으로 옮겼으면, 엉뚱한 방에서 카드를 열지 않고 알려만 줍니다.
  if (first.roomId && first.roomId !== state.currentRoomId) {
    const where = state.rooms.find((x) => x.id === first.roomId);
    toast(`'${where?.title || "다른 방"}'에서 콜 카드가 기다리고 있습니다.`);
    return;
  }
  openBridge({
    participantId: first.authorId,
    msgId: first.id,
    request: first.request || "",
    mode: first.mode || "answer",
  });
}

function retryMessage(msg) {
  const r = room();
  const p = r?.participants.find((x) => x.id === msg.authorId);
  if (!r || !p) return;
  if (ui.busy) return toast("아직 답변을 받는 중입니다.");

  const at = r.messages.findIndex((m) => m.id === msg.id);
  r.messages = r.messages.filter((m) => m.id !== msg.id);
  ui.deletedMessageIds.add(msg.id);
  touchRoom(r);
  renderTranscript();

  const inRound = Boolean(msg.roundId) && isActiveRound(r.round) && r.round.id === msg.roundId;
  withRun(
    r,
    async (runner) => {
      const retried = await runner.runOne(p, {
        request: msg.request || "",
        mode: msg.mode || "answer",
        planText: msg.planText || "",
        targets: msg.targets || [],
        excludeIds: msg.contextExcludeIds || [],
        roundId: msg.roundId || null,
        missing: msg.missing || [],
      });
      if (aborted()) return;
      // 라운드의 분배·답·정리를 다시 받았으면 라운드를 이어 갑니다.
      if (inRound) return driveRound(runner, r);
      maybeOpenBridge([retried]);
    },
    { insertAt: at }
  );
}

/* ── 방 전환 ────────────────────────────────────────── */
function switchRoom(id, updateHash = true) {
  if (id === state.currentRoomId) {
    closePanels();
    renderAll();
    return;
  }
  state.currentRoomId = id;
  save();
  if (updateHash) {
    try {
      history.replaceState(null, "", `#room=${id}`);
    } catch {
      /* file:// 등에서 무시 */
    }
  }
  closePanels();
  renderAll();
  const box = $("#transcript");
  box.scrollTop = box.scrollHeight;
}

/* ── 패널 ───────────────────────────────────────────── */
function openSidebar() {
  $("#sidebar").classList.add("is-open");
  $("#scrim").hidden = false;
}
function toggleCrew() {
  const crew = $("#crew");
  if (crew.classList.contains("is-open")) return closePanels();
  crew.classList.add("is-open");
  $("#scrim").hidden = false;
  $("#btn-crew").setAttribute("aria-expanded", "true");
  renderCrew();
}
function closePanels() {
  $("#sidebar").classList.remove("is-open");
  $("#crew").classList.remove("is-open");
  $("#scrim").hidden = true;
  $("#btn-crew").setAttribute("aria-expanded", "false");
}

/* ── 방 메뉴 ────────────────────────────────────────── */
function toggleRoomMenu() {
  if (ui.menuOpen) return hideRoomMenu();
  const menu = $("#room-menu");
  const cur = ANSWER_LENGTHS[room()?.settings?.answerLength] || ANSWER_LENGTHS[DEFAULT_ANSWER_LENGTH];
  $("#menu-length").textContent = `답 길이 · ${cur.label}`;
  const rect = $("#btn-room-menu").getBoundingClientRect();
  menu.hidden = false;
  const width = menu.offsetWidth || 210;
  menu.style.top = `${rect.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
  ui.menuOpen = true;
  $("#btn-room-menu").setAttribute("aria-expanded", "true");
}
function hideRoomMenu() {
  $("#room-menu").hidden = true;
  ui.menuOpen = false;
  $("#btn-room-menu").setAttribute("aria-expanded", "false");
}

async function handleRoomMenu(action) {
  const r = room();
  if (!r) return;
  if (action === "rename") return renameRoom(r);
  if (action === "length") return editAnswerLength(r);
  if (action === "export-md") {
    downloadText(`${safeFilename(r.title)}-${dateLabel(new Date().toISOString())}.md`, roomToMarkdown(r));
    return toast("대화를 .md 파일로 내보냈습니다.");
  }
  if (action === "copy-all") {
    const ok = await copyText(roomToMarkdown(r));
    return toast(ok ? "대화 전체를 마크다운으로 복사했습니다." : "복사하지 못했습니다.");
  }
  if (action === "copy-link") {
    const url = `${location.origin}${location.pathname}#room=${r.id}`;
    const ok = await copyText(url);
    return toast(
      ok
        ? "이 방 링크를 복사했습니다. (지금은 같은 브라우저에서만 열립니다)"
        : "복사하지 못했습니다."
    );
  }
  if (action === "delete") {
    confirmDialog({
      title: "이 방을 삭제할까요?",
      message: `"${r.title}" 의 대화 ${r.messages.length}개가 이 브라우저에서 지워집니다. 되돌릴 수 없습니다.`,
      confirmText: "삭제",
      danger: true,
      onConfirm: () => {
        state.rooms = state.rooms.filter((x) => x.id !== r.id);
        ui.deletedRoomIds.add(r.id);
        ui.dirtyRoomIds.delete(r.id);
        if (!state.rooms.length) {
          const fresh = createRoom({ presetKey: "blog", humanName: state.settings.humanName });
          state.rooms.push(fresh);
          ui.dirtyRoomIds.add(fresh.id);
        }
        state.currentRoomId = state.rooms[0].id;
        save();
        closeModal();
        renderAll();
        try {
          history.replaceState(null, "", `#room=${state.currentRoomId}`);
        } catch {
          /* 무시 */
        }
        toast("방을 삭제했습니다.");
      },
    });
  }
}

/** 방 메뉴 → 답 길이. 요청 한 번만 바꾸려면 요청에 #길게 같은 꼬리표를 적습니다. */
function editAnswerLength(r) {
  const current = ANSWER_LENGTHS[r.settings?.answerLength] ? r.settings.answerLength : DEFAULT_ANSWER_LENGTH;
  const name = `len-${r.id}`;
  const options = Object.entries(ANSWER_LENGTHS).map(([key, v]) =>
    h(
      "label",
      { class: "choice" },
      h("input", { type: "radio", name, value: key, checked: key === current }),
      h("span", { class: "choice-label", text: v.label }),
      h("span", { class: "help", text: `${v.hint} · 요청 한 번만: ${v.tag}` })
    )
  );
  openModal({
    title: "이 방의 답 길이",
    body: [
      h("div", { class: "field choice-list", role: "radiogroup", "aria-label": "답 길이" }, ...options),
      h("p", {
        class: "notice",
        text: "요청 한 번만 바꾸려면 요청 끝에 #길게·#짧게·#보통·#제한없음을 적으세요. 예: '@챗GPT 이 목차로 초안 써 줘 #길게'. 일 분배(큐 콜러의 첫 답)는 늘 짧게 둡니다.",
      }),
    ],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const picked = qs(`input[name="${name}"]:checked`)?.value || DEFAULT_ANSWER_LENGTH;
          r.settings = { ...(r.settings || {}), answerLength: picked };
          touchRoom(r);
          renderAll();
          closeModal();
          toast(`이 방의 답 길이: ${ANSWER_LENGTHS[picked].label} (${ANSWER_LENGTHS[picked].hint})`);
        },
        text: "저장",
      }),
    ],
  });
}

function renameRoom(r) {
  const input = h("input", { class: "input", value: r.title, maxlength: "40" });
  openModal({
    title: "방 이름 바꾸기",
    body: [h("div", { class: "field" }, h("label", { text: "이름" }), input)],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const value = input.value.trim();
          if (!value) return toast("이름을 입력해 주세요.");
          r.title = value;
          touchRoom(r);
          renderAll();
          closeModal();
        },
        text: "저장",
      }),
    ],
  });
}

/* ── 모달 ───────────────────────────────────────────── */
function openModal({ title, body = [], foot = [], wide = false }) {
  // 모달 위에 모달을 열 때(확인 창 등)는 처음 연 쪽의 포커스를 유지합니다.
  if ($("#modal-root").hidden) {
    const active = document.activeElement;
    ui.modalReturnFocus = active && active !== document.body ? active : null;
  }
  $("#modal-title").textContent = title;
  const bodyEl = clear($("#modal-body"));
  bodyEl.append(...body.filter(Boolean));
  const footEl = clear($("#modal-foot"));
  footEl.append(...foot.filter(Boolean));
  $("#modal-root").querySelector(".modal").classList.toggle("is-wide", Boolean(wide));
  $("#modal-root").hidden = false;
  document.body.style.overflow = "hidden";
  setTimeout(() => {
    const focusable = bodyEl.querySelector("input:not([readonly]), textarea:not([readonly]), select, button");
    focusable?.focus();
  }, 40);
}

/** 모달이 열려 있는 동안 Tab 포커스가 뒤쪽 화면으로 빠져나가지 않게 합니다. */
function trapModalFocus(e) {
  const modal = $("#modal-root .modal");
  const items = [
    ...modal.querySelectorAll(
      'button:not([disabled]), input:not([type="hidden"]):not([hidden]), textarea, select, [tabindex]:not([tabindex="-1"])'
    ),
  ].filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = modal.contains(document.activeElement);
  if (e.shiftKey && (document.activeElement === first || !inside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
    e.preventDefault();
    first.focus();
  }
}

function closeModal() {
  $("#modal-root").hidden = true;
  document.body.style.overflow = "";
  const back = ui.modalReturnFocus;
  ui.modalReturnFocus = null;
  if (back && document.contains(back) && typeof back.focus === "function") back.focus();
  syncFromOtherTab();
}

function confirmDialog({ title, message, confirmText = "확인", danger = false, onConfirm }) {
  openModal({
    title,
    body: [h("p", { class: "notice" + (danger ? " warn" : ""), text: message })],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: `btn ${danger ? "btn-danger" : "btn-primary"}`,
        type: "button",
        onclick: onConfirm,
        text: confirmText,
      }),
    ],
  });
}

/* ── 새 방 ──────────────────────────────────────────── */
function openNewRoom() {
  let presetKey = "blog";
  let emoji = "✍️";

  const titleInput = h("input", { class: "input", placeholder: "예: 다음 주 블로그 회의", maxlength: "40" });
  const emojiInput = h("input", { class: "input", value: emoji, maxlength: "4", style: "width:74px;text-align:center" });
  const emojiRow = h("div", { class: "emoji-picker" });

  const emojiOptions = ["✍️", "🎬", "🪄", "💬", "🎛️", "📸", "🎧", "🧠", "🗂️", "💡"];
  const paintEmoji = () => {
    clear(emojiRow);
    for (const e of emojiOptions) {
      emojiRow.append(
        h("button", {
          class: `emoji-opt${e === emoji ? " is-on" : ""}`,
          type: "button",
          onclick: () => {
            emoji = e;
            emojiInput.value = e;
            paintEmoji();
          },
          text: e,
        })
      );
    }
  };
  emojiInput.addEventListener("input", () => {
    emoji = emojiInput.value || "🎛️";
    paintEmoji();
  });
  paintEmoji();

  const presetList = h("div", { class: "preset-grid" });
  const paintPresets = () => {
    clear(presetList);
    for (const p of PRESETS) {
      presetList.append(
        h(
          "button",
          {
            class: `preset-card${presetKey === p.key ? " is-on" : ""}`,
            type: "button",
            onclick: () => {
              presetKey = p.key;
              emoji = p.emoji;
              emojiInput.value = p.emoji;
              if (!titleInput.value.trim()) titleInput.placeholder = `예: ${p.title}`;
              paintEmoji();
              paintPresets();
            },
          },
          h("span", { class: "p-emoji", text: p.emoji }),
          h(
            "span",
            { class: "p-text" },
            h("strong", { text: p.title }),
            h("span", { text: `${p.desc} · AI ${p.aiKeys.length}명` })
          )
        )
      );
    }
    presetList.append(
      h(
        "button",
        {
          class: `preset-card${presetKey === null ? " is-on" : ""}`,
          type: "button",
          onclick: () => {
            presetKey = null;
            paintPresets();
          },
        },
        h("span", { class: "p-emoji", text: "⬜" }),
        h("span", { class: "p-text" }, h("strong", { text: "빈 방" }), h("span", { text: "AI 없이 시작하고 직접 부르기" }))
      )
    );
  };
  paintPresets();

  openModal({
    title: "새 방 만들기",
    body: [
      h("div", { class: "field" }, h("label", { text: "방 이름" }), titleInput),
      h(
        "div",
        { class: "field" },
        h("label", { text: "아이콘" }),
        h("div", { class: "inline" }, emojiInput, emojiRow)
      ),
      h("div", { class: "field" }, h("label", { text: "무엇을 하는 방인가요?" }), presetList),
      h("p", { class: "help", text: "나중에 참가자를 바꾸고 AI 역할도 고칠 수 있습니다." }),
    ],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const preset = PRESETS.find((p) => p.key === presetKey);
          const title = titleInput.value.trim() || preset?.title || "새 작업실";
          const r = createRoom({ title, emoji, presetKey, humanName: state.settings.humanName });
          state.rooms.push(r);
          ui.dirtyRoomIds.add(r.id);
          closeModal();
          switchRoom(r.id);
          toast(`"${r.title}" 방을 만들었습니다.`);
        },
        text: "만들기",
      }),
    ],
  });
}

/* ── 참가자 ─────────────────────────────────────────── */
function openAddAi() {
  const r = room();
  if (!r) return;
  if (r.participants.length >= MAX_PARTICIPANTS) {
    return toast(`한 방에는 ${MAX_PARTICIPANTS}명까지 들어옵니다.`);
  }
  const list = h("div", { class: "preset-grid" });

  for (const item of AI_LIBRARY) {
    const exists = r.participants.some((p) => p.kind === "ai" && p.name === item.name);
    list.append(
      h(
        "button",
        {
          class: "preset-card",
          type: "button",
          disabled: exists,
          style: exists ? "opacity:.55" : "",
          onclick: () => {
            const p = participantFromLibrary(item.key);
            r.participants.push(p);
            touchRoom(r);
            closeModal();
            renderAll();
            toast(`${p.emoji} ${p.name}을(를) 불렀습니다. @${p.name} 또는 콜 카드로 부르세요.`);
          },
        },
        h("span", { class: "p-emoji", text: item.emoji }),
        h(
          "span",
          { class: "p-text" },
          h("strong", { text: exists ? `${item.name} · 이미 이 방에 있음` : item.name }),
          h("span", { text: item.blurb })
        )
      )
    );
  }

  list.append(
    h(
      "button",
      {
        class: "preset-card",
        type: "button",
        onclick: () => {
          const p = createParticipant({ kind: "ai", name: uniqueName(r, "새 AI"), emoji: "🤖", provider: "bridge" });
          r.participants.push(p);
          touchRoom(r);
          closeModal();
          renderAll();
          openParticipantEditor(p.id);
        },
      },
      h("span", { class: "p-emoji", text: "➕" }),
      h("span", { class: "p-text" }, h("strong", { text: "직접 설정" }), h("span", { text: "이름·역할·연결 방식을 내가 정하기" }))
    )
  );

  openModal({
    title: "AI 부르기",
    body: [
      h("p", { class: "help", text: "부른 AI는 이 방에 남습니다. 역할과 연결 방식은 언제든 고칠 수 있어요." }),
      list,
    ],
    foot: [h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "닫기" })],
  });
}

function uniqueName(r, base) {
  let name = base;
  let n = 2;
  while (r.participants.some((p) => p.name === name)) {
    name = `${base}${n}`;
    n += 1;
  }
  return name;
}

function openAddHuman() {
  const r = room();
  if (!r) return;
  if (r.participants.length >= MAX_PARTICIPANTS) return toast(`한 방에는 ${MAX_PARTICIPANTS}명까지 들어옵니다.`);
  const input = h("input", { class: "input", placeholder: "예: 서민지", maxlength: "20" });
  openModal({
    title: "사람 부르기",
    body: [
      h("div", { class: "field" }, h("label", { text: "이름" }), input),
      h("p", {
        class: "help",
        text: "1차 프로토타입은 이 브라우저 안에서만 쓰는 자리입니다. 초대 링크로 실제 사람을 부르는 기능은 2차 정식 서비스에서 붙입니다.",
      }),
    ],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const name = input.value.trim();
          if (!name) return toast("이름을 입력해 주세요.");
          if (r.participants.some((p) => p.name === name)) return toast("같은 이름이 이미 있습니다.");
          r.participants.push(createParticipant({ kind: "human", name, emoji: name.slice(0, 1) }));
          touchRoom(r);
          closeModal();
          renderAll();
          toast(`${name} 자리를 만들었습니다.`);
        },
        text: "추가",
      }),
    ],
  });
}

function openParticipantEditor(participantId) {
  const r = room();
  const p = r?.participants.find((x) => x.id === participantId);
  if (!p || p.kind !== "ai") return;

  const nameInput = h("input", { class: "input", value: p.name, maxlength: "16" });
  const emojiInput = h("input", { class: "input", value: p.emoji, maxlength: "4", style: "width:74px;text-align:center" });
  const roleInput = h("textarea", { class: "textarea", rows: "6", value: p.rolePrompt });
  const providerSelect = h(
    "select",
    { class: "select" },
    ...Object.values(PROVIDERS).map((prov) =>
      h("option", { value: prov.id, selected: prov.id === p.provider, text: `${prov.emoji} ${prov.label}` })
    )
  );
  const modelInput = h("input", { class: "input", value: p.model || "" });
  const modelHelp = h("span", { class: "help" });
  const modelField = h("div", { class: "field" }, h("label", { text: "모델" }), modelInput, modelHelp);
  const refreshModelHelp = () => {
    const prov = providerSelect.value;
    const base = state.settings.models?.[prov] || PROVIDERS[prov]?.defaultModel || "";
    modelInput.placeholder = base ? `설정의 기본 모델 따름 (${base})` : "기본 모델";
    modelHelp.textContent = modelInput.value.trim()
      ? `이 참가자에게는 이 모델이 우선합니다. 설정에서 기본 모델을 바꿔도 따라가지 않으니, 따라가게 하려면 비워 두세요.`
      : `비워 두면 설정의 기본 모델(${base || "제공자 기본값"})을 따릅니다. 설정에서 바꾸면 같이 바뀝니다.`;
  };

  const status = h("p", { class: "notice" });
  const refreshStatus = () => {
    const test = { ...p, provider: providerSelect.value, model: modelInput.value.trim() };
    const route = resolveRoute(test, state.settings);
    refreshModelHelp();
    if (route.mode === "api") {
      const src = route.modelSource === "participant" ? "참가자 지정" : "설정의 기본 모델";
      status.textContent = `✅ ${PROVIDERS[route.providerId].label}로 바로 답합니다. (${route.model} · ${src})`;
    } else if (route.mode === "demo") {
      status.textContent = "🧪 데모: 실제 AI를 부르지 않고 흐름만 연습합니다.";
    } else {
      status.textContent = `🔗 ${route.reason}`;
    }
    modelField.hidden = !PROVIDERS[providerSelect.value]?.needsKey;
  };
  providerSelect.addEventListener("change", refreshStatus);
  modelInput.addEventListener("input", refreshStatus);
  refreshStatus();

  const leadSwitch = switchRow({
    title: "👑 큐 콜러로 지정",
    desc: "이 방의 순서를 잡고 마지막에 정리합니다. 한 명만 가능합니다.",
    checked: p.isLead,
  });
  const onSwitch = switchRow({
    title: "이 방에서 쓰기",
    desc: "꺼 두면 @로 불러도 답하지 않습니다.",
    checked: p.enabled,
  });

  openModal({
    title: `${p.emoji} ${p.name} 편집`,
    body: [
      h(
        "div",
        { class: "row-2" },
        h("div", { class: "field" }, h("label", { text: "이름" }), nameInput),
        h("div", { class: "field" }, h("label", { text: "아이콘" }), emojiInput)
      ),
      h(
        "div",
        { class: "field" },
        h("label", { text: "역할 프롬프트" }),
        roleInput,
        roleResetRow(p, roleInput),
        h("span", {
          class: "help",
          text: "이 AI가 어떤 관점으로 답할지 정합니다. AI 앱에 붙여 넣는 콜 카드에 그대로 들어갑니다.",
        })
      ),
      h(
        "div",
        { class: "row-2" },
        h("div", { class: "field" }, h("label", { text: "연결 방식" }), providerSelect),
        modelField
      ),
      status,
      leadSwitch.el,
      onSwitch.el,
    ],
    foot: [
      h("button", {
        class: "btn btn-danger",
        type: "button",
        onclick: () =>
          confirmDialog({
            title: `${p.name}을(를) 뺄까요?`,
            message: "이 참가자가 남긴 대화는 그대로 남습니다.",
            confirmText: "빼기",
            danger: true,
            onConfirm: () => {
              r.participants = r.participants.filter((x) => x.id !== p.id);
              touchRoom(r);
              closeModal();
              renderAll();
              toast(`${p.name}을(를) 뺐습니다.`);
            },
          }),
        text: "참가자 빼기",
      }),
      h("span", { class: "spacer" }),
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const name = nameInput.value.trim();
          if (!name) return toast("이름을 입력해 주세요.");
          if (r.participants.some((x) => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) {
            return toast("같은 이름이 이미 있습니다.");
          }
          const reserved = reservedNameReason(name, r.participants, p.id);
          if (reserved) return toast(reserved);
          Object.assign(p, {
            name,
            emoji: emojiInput.value.trim() || "🤖",
            rolePrompt: roleInput.value.trim(),
            provider: providerSelect.value,
            model: modelInput.value.trim(),
            enabled: onSwitch.get(),
            isLead: leadSwitch.get(),
          });
          if (p.isLead) {
            for (const other of r.participants) if (other.id !== p.id) other.isLead = false;
          }
          touchRoom(r);
          closeModal();
          renderAll();
          toast("저장했습니다.");
        },
        text: "저장",
      }),
    ],
  });
}

/**
 * 기본 목록에서 온 AI의 역할이 지금 기본 역할과 다르면 안내와 '기본 역할로 되돌리기'를 보여 줍니다.
 * (옛 방의 역할은 직접 고친 것일 수 있어 자동으로 덮지 않습니다. 누르면 입력칸만 바뀌고 [저장]해야 반영됩니다.)
 */
function roleResetRow(p, roleInput) {
  const base = libraryRolePrompt(p.libraryKey);
  if (!base || (p.rolePrompt || "").trim() === base) return null;
  const note = h("span", {
    class: "help",
    text: "기본 역할 문구가 바뀌었거나 직접 고친 문구입니다. 지금 기본 역할로 바꾸려면 되돌리기를 누른 뒤 저장하세요.",
  });
  const btn = h("button", {
    class: "btn btn-outline btn-xs",
    type: "button",
    text: "기본 역할로 되돌리기",
    onclick: () => {
      roleInput.value = base;
      roleInput.focus();
      toast("기본 역할을 넣었습니다. [저장]을 눌러야 바뀝니다.");
    },
  });
  return h("div", { class: "row role-reset" }, btn, note);
}

function switchRow({ title, desc, checked }) {
  let value = Boolean(checked);
  const sw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(value),
    "aria-label": title,
    onclick: () => {
      value = !value;
      sw.setAttribute("aria-checked", String(value));
    },
  });
  const el = h(
    "div",
    { class: "toggle-row" },
    h("div", { class: "t-text" }, h("strong", { text: title }), h("span", { text: desc })),
    sw
  );
  return { el, get: () => value };
}

/* ── 설정 ───────────────────────────────────────────── */
function openSettings() {
  const s = state.settings;
  const nameInput = h("input", { class: "input", value: s.humanName, maxlength: "16" });
  const themeSelect = h(
    "select",
    { class: "select" },
    h("option", { value: "dark", selected: s.theme !== "light", text: "다크 (작업실)" }),
    h("option", { value: "light", selected: s.theme === "light", text: "라이트 (낮에 보기 좋음)" })
  );

  const blocks = [];
  const keyInputs = {};
  const modelInputs = {};
  for (const prov of [PROVIDERS.gemini, PROVIDERS.openai, PROVIDERS.anthropic]) {
    const hasKey = Boolean(s.keys[prov.id]);
    const keyInput = h("input", {
      class: "input",
      type: "password",
      value: s.keys[prov.id] || "",
      placeholder: prov.id === "gemini" ? "AIza... (무료 키)" : prov.id === "openai" ? "sk-..." : "sk-ant-...",
      autocomplete: "off",
      spellcheck: "false",
    });
    const modelInput = h("input", { class: "input", value: s.models[prov.id] || prov.defaultModel });
    keyInputs[prov.id] = keyInput;
    modelInputs[prov.id] = modelInput;

    const badge = h("span", { class: `badge${hasKey ? " badge-summary" : ""}`, text: hasKey ? "키 있음" : "키 없음" });
    keyInput.addEventListener("input", () => {
      const on = Boolean(keyInput.value.trim());
      badge.textContent = on ? "키 있음(저장 전)" : "키 없음";
      badge.className = `badge${on ? " badge-summary" : ""}`;
    });

    blocks.push(
      h(
        "div",
        { class: "provider-block" },
        h("div", { class: "p-head" }, h("span", { text: `${prov.emoji} ${prov.label}` }), badge),
        h(
          "div",
          { class: "secret-field" },
          keyInput,
          h("button", {
            class: "btn btn-ghost btn-sm",
            type: "button",
            onclick: () => {
              keyInput.value = "";
              keyInput.dispatchEvent(new Event("input"));
              toast("저장하면 이 키가 지워집니다.");
            },
            text: "지우기",
          })
        ),
        h("div", { class: "field" }, h("label", { text: "기본 모델" }), modelInput, pinnedModelNote(prov.id))
      )
    );
  }

  const rememberKeys = switchRow({
    title: "이 기기에 키 기억하기",
    desc:
      "끄면(기본) 키는 이 탭에만 있고 탭을 닫으면 지워집니다. 켜면 브라우저에 계속 남아, " +
      "같은 github.io 주소의 다른 페이지 스크립트도 읽을 수 있습니다. 내 기기에서만 켜세요.",
    checked: s.rememberKeys === true,
  });

  const geminiSearch = switchRow({
    title: "제미나이에게 구글 검색 쓰게 하기",
    desc:
      "켜면 제미나이 API 답에 구글 검색 결과를 쓰고, 실제 출처 링크를 답 끝에 붙입니다. " +
      "검색은 무료 키에서 막히거나 요청마다 사용료가 따로 들 수 있습니다(Google AI Studio 요금 확인). 끄면(기본) 검색 없이 주어진 자료 안에서만 점검합니다.",
    checked: s.geminiSearch === true,
  });

  const autoBridge = switchRow({
    title: "키 없는 AI를 부르면 콜 카드를 바로 열기",
    desc: "끄면 대화에 '콜 카드 열기' 버튼만 남깁니다.",
    checked: s.autoOpenBridge !== false,
  });

  const exportKeys = switchRow({
    title: "JSON 내보내기에 API 키 포함",
    desc: "끄면(기본) 키를 빼고 내보냅니다. 켜면 파일을 가진 사람 누구나 그 키로 사용료를 쓸 수 있습니다.",
    checked: false,
  });

  const backup = repo.readImportBackup();
  const undoImport = backup
    ? h("button", {
        class: "btn btn-outline btn-sm",
        type: "button",
        onclick: () =>
          confirmDialog({
            title: "가져오기 전으로 되돌릴까요?",
            message:
              `${backup.savedAt ? fullLabel(backup.savedAt) + "에 " : ""}JSON을 가져오기 직전 상태(방 ${backup.state.rooms.length}개)로 돌아갑니다. ` +
              "지금의 방과 대화는 그 상태로 바뀝니다. API 키는 지금 것을 그대로 둡니다.",
            confirmText: "되돌리기",
            danger: true,
            onConfirm: () => {
              const next = backup.state;
              next.settings.keys = { ...state.settings.keys };
              next.settings.rememberKeys = state.settings.rememberKeys;
              replaceState(next);
              repo.clearImportBackup();
              applyTheme();
              closeModal();
              renderAll();
              toast("가져오기 전 상태로 되돌렸습니다.");
            },
          }),
        text: "가져오기 전으로 되돌리기",
      })
    : null;

  openModal({
    title: "설정",
    wide: true,
    body: [
      h(
        "div",
        { class: "row-2" },
        h("div", { class: "field" }, h("label", { text: "내 이름 (방에 보이는 이름)" }), nameInput),
        h("div", { class: "field" }, h("label", { text: "테마" }), themeSelect)
      ),
      h("h3", { style: "font-size:13.5px;margin-top:4px", text: "AI 연결 (API 키)" }),
      h("p", {
        class: "notice",
        html:
          "키는 <strong>이 브라우저 안에만</strong> 있고 서버(저장소·Pages)로 가지 않습니다. " +
          "기본값은 <strong>이 탭을 닫으면 지워짐</strong>입니다. 공용 컴퓨터에서는 쓰지 마세요. 넣은 키의 사용료는 그 키의 계정에서 나갑니다.",
      }),
      ...blocks,
      rememberKeys.el,
      geminiSearch.el,
      h("p", {
        class: "help",
        text: "키 발급: 제미나이는 aistudio.google.com/apikey (무료), OpenAI는 platform.openai.com/api-keys, Anthropic은 console.anthropic.com/settings/keys",
      }),
      autoBridge.el,
      h("h3", { style: "font-size:13.5px;margin-top:4px", text: "데이터" }),
      exportKeys.el,
      h(
        "div",
        { class: "row-3" },
        h("button", {
          class: "btn btn-outline btn-sm",
          type: "button",
          onclick: () => {
            const withKeys = exportKeys.get();
            downloadText(
              `cue-room-backup-${dateLabel(new Date().toISOString()).replace(/\./g, "")}.json`,
              JSON.stringify(serializeState(state, { includeKeys: withKeys }), null, 2),
              "application/json"
            );
            toast(withKeys ? "API 키를 포함해 내보냈습니다. 파일을 남에게 주지 마세요." : "API 키를 빼고 내보냈습니다.");
          },
          text: "JSON 내보내기",
        }),
        h("button", {
          class: "btn btn-outline btn-sm",
          type: "button",
          onclick: () => importInput.click(),
          text: "JSON 가져오기",
        }),
        h("button", {
          class: "btn btn-danger btn-sm",
          type: "button",
          onclick: () =>
            confirmDialog({
              title: "모든 방과 대화를 지울까요?",
              message: "이 브라우저의 큐룸 데이터가 전부 지워집니다. 되돌릴 수 없습니다. 먼저 JSON으로 내보내 두세요.",
              confirmText: "전부 지우기",
              danger: true,
              onConfirm: () => {
                repo.clear();
                const next = emptyState();
                const fresh = createRoom({ presetKey: "blog", humanName: "나" });
                next.rooms.push(fresh);
                next.currentRoomId = fresh.id;
                replaceState(next);
                applyTheme();
                closeModal();
                renderAll();
                toast("모든 데이터를 지웠습니다.");
              },
            }),
          text: "전체 초기화",
        })
      ),
      undoImport ? h("div", { class: "row" }, undoImport) : null,
      unreadableRow(),
      h("p", {
        class: "help",
        text: "큐룸 1차 프로토타입 · 저장 위치: 이 브라우저 localStorage (cue-room:v1) · 키: 이 탭(sessionStorage) 또는 '기억하기'를 켜면 localStorage",
      }),
    ],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "취소" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const name = nameInput.value.trim() || "나";
          const wasRemembered = state.settings.rememberKeys === true;
          state.settings.humanName = name;
          state.settings.theme = themeSelect.value;
          state.settings.autoOpenBridge = autoBridge.get();
          state.settings.geminiSearch = geminiSearch.get();
          state.settings.rememberKeys = rememberKeys.get();
          for (const id of Object.keys(keyInputs)) {
            const value = keyInputs[id].value.trim();
            if (value) state.settings.keys[id] = value;
            else if (state.settings.keys[id]) delete state.settings.keys[id];
            state.settings.models[id] = modelInputs[id].value.trim() || DEFAULT_SETTINGS.models[id];
          }
          for (const r of state.rooms) {
            for (const p of r.participants) {
              if (p.kind === "human" && p.name !== name && r.participants.filter((x) => x.kind === "human").length === 1) {
                p.name = name;
                p.emoji = name.slice(0, 1);
                ui.dirtyRoomIds.add(r.id);
              }
            }
          }
          applyTheme();
          touchSettings();
          closeModal();
          renderAll();
          if (state.settings.rememberKeys && !wasRemembered) {
            toast("키를 이 기기에 기억합니다. 같은 github.io 주소의 다른 페이지도 읽을 수 있으니 내 기기에서만 쓰세요.", 7000);
          } else if (!state.settings.rememberKeys && wasRemembered) {
            toast("키를 이 탭에만 둡니다. 탭을 닫으면 지워집니다.");
          } else {
            toast("설정을 저장했습니다.");
          }
        },
        text: "저장",
      }),
    ],
  });

  const importInput = h("input", { type: "file", accept: "application/json,.json", hidden: true });
  $("#modal-body").append(importInput);
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    // 크기부터 봅니다(큰 파일을 통째로 읽지 않게).
    if (file.size > MAX_IMPORT_BYTES) {
      toast(`파일이 너무 큽니다(${(file.size / 1048576).toFixed(1)}MB). ${MAX_IMPORT_BYTES / 1048576}MB까지 가져올 수 있습니다.`, 6000);
      return;
    }
    let parsed;
    try {
      parsed = parseImport(await file.text());
    } catch (err) {
      parsed = { ok: false, error: err?.message || String(err) };
    }
    if (!parsed.ok) {
      toast(`불러오지 못했습니다: ${parsed.error}`, 7000);
      return;
    }
    const next = parsed.state;
    const fixes = parsed.warnings.length
      ? ` 파일에서 고친 것 ${parsed.warnings.length}가지: ${parsed.warnings.slice(0, 4).join(" / ")}${
          parsed.warnings.length > 4 ? " …" : ""
        }`
      : "";
    const fileKeys = Object.keys(next.settings.keys).filter((id) => next.settings.keys[id]);
    const msgCount = next.rooms.reduce((n, r) => n + r.messages.length, 0);
    confirmDialog({
      title: "백업으로 덮어쓸까요?",
      message:
        `지금 방 ${state.rooms.length}개가 파일의 방 ${next.rooms.length}개(대화 ${msgCount}개)로 바뀝니다. ` +
        "바꾸기 직전 상태는 이 브라우저에 남겨 두고, 설정 → '가져오기 전으로 되돌리기'로 돌아갈 수 있습니다. " +
        (fileKeys.length
          ? "파일에 든 API 키는 지금 키가 없는 칸에만 넣습니다."
          : "API 키는 지금 것을 그대로 둡니다.") +
        fixes,
      confirmText: "덮어쓰기",
      danger: true,
      onConfirm: () => {
        if (!repo.saveImportBackup(state)) {
          // 저장 공간이 모자라 백업을 못 남기면 파일로라도 받아 둡니다.
          downloadText(
            `cue-room-before-import-${Date.now()}.json`,
            JSON.stringify(serializeState(state), null, 2),
            "application/json"
          );
          toast("되돌리기용 백업을 브라우저에 남기지 못해 파일로 내려받았습니다.", 6000);
        }
        const keys = { ...state.settings.keys };
        for (const id of fileKeys) if (!keys[id]) keys[id] = next.settings.keys[id];
        next.settings.keys = keys;
        next.settings.rememberKeys = state.settings.rememberKeys;
        replaceState(next);
        applyTheme();
        closeModal();
        renderAll();
        toast("백업을 불러왔습니다. 설정에서 가져오기 전으로 되돌릴 수 있습니다.", 5000);
      },
    });
  });
}

/** 설정: 이 제공자에 모델을 따로 넣은 참가자가 있으면 '그 참가자는 참가자 모델이 우선'이라고 알려 줍니다. */
function pinnedModelNote(providerId) {
  const pinned = [];
  for (const r of state.rooms) {
    for (const p of r.participants) {
      if (p.kind === "ai" && p.provider === providerId && (p.model || "").trim()) pinned.push(`${p.name}(${p.model.trim()})`);
    }
  }
  if (!pinned.length) {
    return h("span", { class: "help", text: "모든 참가자가 이 기본 모델을 따릅니다." });
  }
  const list = pinned.slice(0, 4).join(", ") + (pinned.length > 4 ? ` 외 ${pinned.length - 4}명` : "");
  return h("span", {
    class: "help",
    text: `모델을 따로 넣은 참가자는 그 모델이 우선합니다: ${list}. 기본 모델을 따르게 하려면 참가자 편집에서 모델 칸을 비우세요.`,
  });
}

/** 설정 → 데이터: 읽지 못해 따로 남긴 원본이 있으면 내려받기·지우기 */
function unreadableRow() {
  const kept = repo.readUnreadable();
  if (!kept) return null;
  return h(
    "div",
    { class: "field" },
    h("p", {
      class: "notice",
      text: `읽지 못한 저장본 원본이 남아 있습니다${kept.reason ? ` (${kept.reason})` : ""}. 내려받아 두면 나중에 고쳐 가져올 수 있습니다.`,
    }),
    h(
      "div",
      { class: "row" },
      h("button", {
        class: "btn btn-outline btn-sm",
        type: "button",
        text: "읽지 못한 원본 내려받기",
        onclick: () => {
          downloadText(`cue-room-unreadable-${Date.now()}.json`, kept.text || "", "application/json");
        },
      }),
      h("button", {
        class: "btn btn-ghost btn-sm",
        type: "button",
        text: "원본 지우기",
        onclick: () =>
          confirmDialog({
            title: "읽지 못한 원본을 지울까요?",
            message: "내려받지 않았다면 되찾을 수 없습니다.",
            confirmText: "지우기",
            danger: true,
            onConfirm: () => {
              const wasBlocked = repo.saveBlocked;
              repo.clearUnreadable();
              closeModal();
              if (wasBlocked) save();
              toast(wasBlocked ? "원본을 지우고 다시 저장합니다." : "원본을 지웠습니다.");
            },
          }),
      })
    )
  );
}

/* ── 콜 카드(복붙 브리지) ───────────────────────────── */
function openBridge({ participantId, msgId = null, request = "", mode = "answer" }) {
  const r = room();
  const p = r?.participants.find((x) => x.id === participantId);
  if (!r || !p) return;

  const msg = msgId ? r.messages.find((m) => m.id === msgId) : null;
  const state0 = {
    request: request || lastHumanText(r) || "",
    mode,
    prompt: "",
  };

  const promptArea = h("textarea", { class: "textarea mono", rows: "10", readonly: true });
  const answerArea = h("textarea", {
    class: "textarea",
    rows: "6",
    placeholder: `${p.name}에게 받은 답변을 여기에 붙여 넣으세요.`,
  });
  const requestInput = h("input", { class: "input", value: state0.request, placeholder: "무엇을 물어볼까요?" });

  const rebuild = () => {
    const req = requestInput.value.trim() || "(요청 없음)";
    // 저장된 메시지의 카드면 처음 카드와 같은 재료(대화 제외·분배·빠진 답)로 요청만 바꿔 다시 만듭니다.
    const card = msg
      ? cardForMessage(r, msg, p, { request: req })
      : preparePrompts({ room: r, participant: p, request: req, mode: state0.mode }).card;
    state0.prompt = card;
    promptArea.value = card;
  };

  if (msg) {
    // 카드 글은 저장하지 않으므로, 그 메시지 앞까지의 대화로 다시 만듭니다.
    // (콜 카드로 먼저 올린 다른 AI 답도 여기서 함께 들어갑니다.)
    state0.prompt = cardForMessage(r, msg, p);
    promptArea.value = state0.prompt;
  } else {
    rebuild();
  }

  openModal({
    title: `🔗 ${p.name}에게 직접 물어보기${
      state0.mode === "plan" ? " · 👑 일 분배" : state0.mode === "summary" ? " · 👑 마지막 정리" : ""
    }`,
    wide: true,
    body: [
      h("p", {
        class: "notice",
        text:
          "① 왼쪽 프롬프트를 복사해 " +
          `${p.name} 앱(웹·모바일)에 붙여 넣으세요. ② 받은 답변을 복사해 아래에 붙여 넣고 [방에 올리기]를 누르면 ` +
          `${p.name} 이름으로 이 방에 남습니다.`,
      }),
      h("div", { class: "field" }, h("label", { text: "요청" }), requestInput),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn btn-outline btn-sm", type: "button", onclick: rebuild, text: "프롬프트 다시 만들기" }),
        h("button", {
          class: "btn btn-outline btn-sm",
          type: "button",
          onclick: async () => {
            const ok = await copyText(promptArea.value);
            toast(ok ? "프롬프트를 복사했습니다." : "복사하지 못했습니다. 직접 선택해 복사해 주세요.");
          },
          text: "프롬프트 복사",
        })
      ),
      h("div", { class: "field" }, h("label", { text: "보낼 프롬프트" }), promptArea),
      h("div", { class: "field" }, h("label", { text: "받은 답변 붙여넣기" }), answerArea),
    ],
    foot: [
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => closeModal(), text: "닫기" }),
      h("button", {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          const answer = answerArea.value.trim();
          if (!answer) return toast("답변을 붙여 넣어 주세요.");
          const continueRound = Boolean(msg?.roundId) && isActiveRound(r.round) && r.round.id === msg.roundId;
          if (msg) {
            // 요청을 고쳐 받았으면 메시지에 남기고, 라운드의 일 분배였으면 라운드 요청도 바꿉니다.
            if (applyEditedRequest(r, msg, requestInput.value)) {
              toast("고친 요청으로 라운드를 이어 갑니다.");
            }
            Object.assign(msg, { text: answer, status: "sent", via: "bridge", error: null, card: null });
          } else {
            r.messages.push(
              createMessage({
                roomId: r.id,
                authorId: p.id,
                authorName: p.name,
                authorEmoji: p.emoji,
                kind: "ai",
                text: answer,
                via: "bridge",
                provider: p.provider,
              })
            );
          }
          touchRoom(r);
          renderTranscript();
          closeModal();
          if (continueRound) {
            if (ui.busy) {
              toast(`${p.name} 답을 올렸습니다. 지금 답을 받는 중이라, 끝난 뒤 라운드 막대의 '이어서 진행'을 눌러 주세요.`);
              renderRoundBar();
            } else {
              const next = nextRoundAction(r, r.round);
              toast(
                next.type === "summary"
                  ? `${p.name} 답을 올렸습니다. 맡긴 답이 다 모여 👑 정리로 갑니다.`
                  : `${p.name} 답을 올렸습니다. 라운드를 이어 갑니다.`
              );
              resumeRound(r);
            }
            return;
          }
          toast(`${p.name} 답변을 방에 올렸습니다.`);
        },
        text: "방에 올리기",
      }),
    ],
  });
}

function lastHumanText(r) {
  for (let i = r.messages.length - 1; i >= 0; i -= 1) {
    const m = r.messages[i];
    if (m.kind === "text" && m.text) return stripMentions(m.text, r.participants);
  }
  return "";
}

/* ── 토스트 ─────────────────────────────────────────── */
let toastTimer = null;
function toast(message, ms = 3200) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

/* ── 시작 ───────────────────────────────────────────── */
boot();
