/**
 * repository.js — 저장소 어댑터
 *
 * 1차 프로토타입은 브라우저 저장소만 씁니다.
 *   - localStorage  `cue-room:v1`       : 방·대화·설정 (API 키는 넣지 않음)
 *   - sessionStorage `cue-room:v1:keys` : API 키 (기본값. 탭을 닫으면 지워짐)
 *   - localStorage  `cue-room:v1:keys`  : API 키 ('이 기기에 키 기억하기'를 켰을 때만)
 * 2차 정식 서비스에서는 같은 인터페이스(load/save/clear)로 Supabase 등 서버 저장소를 끼웁니다.
 *   - load()  : 상태 전체 (키 포함)
 *   - save(s) : 상태 전체 저장 (성공 여부 반환)
 *   - clear() : 이 기기의 큐룸 데이터 삭제
 */

import { DEFAULT_SETTINGS, SCHEMA_VERSION, normalizeRoom } from "./models.js";

export const STORAGE_KEY = "cue-room:v1";
export const KEYS_KEY = "cue-room:v1:keys";
export const IMPORT_BACKUP_KEY = "cue-room:v1:before-import";
export const RUNNING_KEY = "cue-room:v1:running";
/** 답을 받는 탭이 이 시간 안에 신호를 남겼으면 아직 살아 있다고 봅니다. */
export const RUNNING_STALE_MS = 15000;

const PROVIDER_KEY_IDS = Object.keys(DEFAULT_SETTINGS.keys);

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    currentRoomId: null,
    rooms: [],
    settings: structuredCloneSafe(DEFAULT_SETTINGS),
  };
}

function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    __memory: true,
  };
}

function probe(store) {
  const key = "__cue_room_probe__";
  store.setItem(key, "1");
  store.removeItem(key);
  return store;
}

export function getStorage() {
  try {
    return probe(window.localStorage);
  } catch {
    return memoryStorage();
  }
}

export function getSessionStorage() {
  try {
    return probe(window.sessionStorage);
  } catch {
    return memoryStorage();
  }
}

function cleanKeys(keys) {
  const out = {};
  for (const id of PROVIDER_KEY_IDS) {
    const v = typeof keys?.[id] === "string" ? keys[id].trim() : "";
    if (v) out[id] = v;
  }
  return out;
}

const hasAnyKey = (keys) => Object.keys(cleanKeys(keys)).length > 0;

export function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== "object") return base;

  const settings = Object.assign({}, base.settings, raw.settings || {});
  settings.keys = Object.assign({}, base.settings.keys, cleanKeys(raw.settings?.keys));
  settings.models = Object.assign({}, base.settings.models, raw.settings?.models || {});
  if (!["dark", "light"].includes(settings.theme)) settings.theme = "dark";
  settings.rememberKeys = settings.rememberKeys === true;
  settings.geminiSearch = settings.geminiSearch === true;

  const rooms = Array.isArray(raw.rooms) ? raw.rooms.map(normalizeRoom) : [];
  const currentRoomId = rooms.some((r) => r.id === raw.currentRoomId)
    ? raw.currentRoomId
    : rooms[0]?.id || null;

  return { schemaVersion: SCHEMA_VERSION, currentRoomId, rooms, settings };
}

/**
 * 저장·내보내기용 사본.
 *  - includeKeys=false : API 키를 뺍니다 (기본값)
 *  - includeCards=false: 메시지의 콜 카드 글을 뺍니다. 카드는 열 때 request·mode·planText·targets로 다시 만듭니다.
 */
export function serializeState(state, { includeKeys = false, includeCards = false } = {}) {
  const settings = { ...state.settings, keys: includeKeys ? cleanKeys(state.settings?.keys) : {} };
  const rooms = (state.rooms || []).map((r) => ({
    ...r,
    messages: (r.messages || []).map((m) => (includeCards || !m.card ? m : { ...m, card: null })),
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    currentRoomId: state.currentRoomId ?? null,
    rooms,
    settings,
  };
}

function sortByTime(messages) {
  return messages
    .map((m, i) => ({ m, i }))
    .sort((a, b) => String(a.m.createdAt).localeCompare(String(b.m.createdAt)) || a.i - b.i)
    .map((x) => x.m);
}

/**
 * 같은 방의 라운드 상태를 합칩니다.
 *  - 다른 라운드면 나중에 시작한 것.
 *  - 같은 라운드면 건너뛴 답·분배 없이 진행·맡은 AI를 합치고, 한쪽이 끝냈거나(done) 내려놨으면(cancelled) 그것을 따릅니다.
 *  - 이 탭의 객체를 고쳐 쓰므로, 실행 중인 라운드가 붙잡은 객체도 같이 바뀝니다.
 */
export function mergeRound(mine, theirs) {
  if (!mine) return theirs || null;
  if (!theirs) return mine;
  if (mine.id !== theirs.id) return String(theirs.startedAt) > String(mine.startedAt) ? theirs : mine;
  const ended = [mine, theirs].find((x) => x.status !== "active");
  Object.assign(mine, {
    status: ended ? ended.status : "active",
    assignees: mine.assignees || theirs.assignees || null,
    planless: Boolean(mine.planless || theirs.planless),
    skipped: [...new Set([...(mine.skipped || []), ...(theirs.skipped || [])])],
    updatedAt: String(theirs.updatedAt) > String(mine.updatedAt) ? theirs.updatedAt : mine.updatedAt,
  });
  return mine;
}

/**
 * 다른 탭이 저장한 상태(theirs)와 이 탭의 상태(mine)를 합칩니다.
 *  - 이 탭에서 바꾼 방(dirtyRoomIds)은 이 탭의 방 객체를 그대로 쓰고(실행 중인 답변이 그 객체를 붙잡고 있음),
 *    다른 탭에만 있는 메시지를 시간순으로 끼워 넣습니다.
 *  - 바꾸지 않은 방은 다른 탭의 것을 씁니다.
 *  - 이 탭에서 지운 방(deletedRoomIds)·메시지(deletedMessageIds)는 다른 탭 저장본에 남아 있어도 되살리지 않습니다.
 *  - 설정은 이 탭에서 바꿨으면 이 탭 것, 아니면 다른 탭 것.
 *  - 현재 방은 탭마다 따로 유지합니다.
 */
export function mergeStates(
  mine,
  theirs,
  { dirtyRoomIds = [], settingsDirty = false, deletedMessageIds = [], deletedRoomIds = [] } = {}
) {
  const dirty = new Set(dirtyRoomIds);
  const deleted = new Set(deletedMessageIds);
  const deletedRooms = new Set(deletedRoomIds);
  const mineById = new Map(mine.rooms.map((r) => [r.id, r]));
  const rooms = [];
  const used = new Set();

  for (const t of theirs.rooms) {
    if (deletedRooms.has(t.id)) continue;
    const m = mineById.get(t.id);
    if (m && dirty.has(t.id)) {
      const known = new Set(m.messages.map((x) => x.id));
      const extra = t.messages.filter((x) => !known.has(x.id) && !deleted.has(x.id));
      // 다른 탭에서 받은 답(콜 카드 올리기·다시 시도)은 이 탭의 대기 메시지에 반영합니다.
      // 이 탭이 지금 받는 중(pending)인 메시지는 실행기가 붙잡고 있으므로 건드리지 않습니다.
      const theirsById = new Map(t.messages.map((x) => [x.id, x]));
      for (const x of m.messages) {
        const y = theirsById.get(x.id);
        if (y && y.status === "sent" && x.status !== "sent" && x.status !== "pending") Object.assign(x, y);
      }
      if (extra.length) m.messages = sortByTime([...m.messages, ...extra]);
      m.round = mergeRound(m.round, t.round);
      rooms.push(m);
    } else {
      rooms.push(t);
    }
    used.add(t.id);
  }
  // 이 탭에서 만든(또는 고친) 방이 다른 탭 저장본에 없으면 지우지 않고 남깁니다.
  for (const m of mine.rooms) {
    if (!used.has(m.id) && dirty.has(m.id)) rooms.push(m);
  }

  const settings = settingsDirty ? mine.settings : theirs.settings;
  const currentRoomId = rooms.some((r) => r.id === mine.currentRoomId)
    ? mine.currentRoomId
    : rooms[0]?.id || null;
  return { schemaVersion: SCHEMA_VERSION, currentRoomId, rooms, settings };
}

/** 다른 탭이 지금 답을 받는 중인지 */
export function otherTabRunning(storage, now = Date.now()) {
  try {
    const raw = storage.getItem(RUNNING_KEY);
    if (!raw) return false;
    const ts = Number(JSON.parse(raw)?.ts);
    return Number.isFinite(ts) && now - ts < RUNNING_STALE_MS;
  } catch {
    return false;
  }
}

export function createLocalRepository(storage = getStorage(), session = getSessionStorage()) {
  const readKeys = (store) => {
    try {
      return cleanKeys(JSON.parse(store.getItem(KEYS_KEY) || "{}"));
    } catch {
      return {};
    }
  };

  const repo = {
    kind: storage.__memory ? "memory" : "localStorage",
    storage,
    /** v1 저장본에서 키를 옮겨 왔으면 true (화면에서 한 번 알려 줍니다) */
    migratedKeys: false,

    load() {
      let raw = null;
      try {
        const text = storage.getItem(STORAGE_KEY);
        raw = text ? JSON.parse(text) : null;
      } catch (err) {
        console.warn("[cue-room] 저장된 데이터를 읽지 못했습니다.", err);
        raw = null;
      }
      const state = raw ? normalizeState(raw) : emptyState();

      // v1 저장본은 키를 본문(settings.keys)에 넣어 두었습니다.
      // 계속 동작하도록 '이 기기에 기억하기'를 켠 상태로 별도 칸에 옮깁니다(다음 저장 때 본문에서는 빠짐).
      const legacyKeys = cleanKeys(raw?.settings?.keys);
      if (hasAnyKey(legacyKeys) && raw?.settings?.rememberKeys === undefined) {
        state.settings.rememberKeys = true;
        const stored = readKeys(storage);
        state.settings.keys = Object.assign({}, DEFAULT_SETTINGS.keys, legacyKeys, stored);
        repo.migratedKeys = true;
        return state;
      }

      const keys = state.settings.rememberKeys ? readKeys(storage) : readKeys(session);
      state.settings.keys = Object.assign({}, DEFAULT_SETTINGS.keys, keys);
      return state;
    },

    save(state) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(serializeState(state)));
        const keys = cleanKeys(state.settings?.keys);
        const keysText = JSON.stringify(keys);
        if (state.settings?.rememberKeys) {
          if (storage.getItem(KEYS_KEY) !== keysText) storage.setItem(KEYS_KEY, keysText);
          session.removeItem(KEYS_KEY);
        } else {
          storage.removeItem(KEYS_KEY);
          session.setItem(KEYS_KEY, keysText);
        }
        return true;
      } catch (err) {
        console.warn("[cue-room] 저장에 실패했습니다.", err);
        return false;
      }
    },

    /** 가져오기 직전 상태를 남겨 둡니다(키 제외). 실패하면 false. */
    saveImportBackup(state) {
      try {
        storage.setItem(
          IMPORT_BACKUP_KEY,
          JSON.stringify({ savedAt: new Date().toISOString(), state: serializeState(state) })
        );
        return true;
      } catch (err) {
        console.warn("[cue-room] 가져오기 전 백업을 남기지 못했습니다.", err);
        return false;
      }
    },
    readImportBackup() {
      try {
        const raw = JSON.parse(storage.getItem(IMPORT_BACKUP_KEY) || "null");
        if (!raw?.state) return null;
        return { savedAt: raw.savedAt || null, state: normalizeState(raw.state) };
      } catch {
        return null;
      }
    },
    clearImportBackup() {
      try {
        storage.removeItem(IMPORT_BACKUP_KEY);
      } catch {
        /* 무시 */
      }
    },

    clear() {
      for (const [store, key] of [
        [storage, STORAGE_KEY],
        [storage, KEYS_KEY],
        [storage, IMPORT_BACKUP_KEY],
        [session, KEYS_KEY],
      ]) {
        try {
          store.removeItem(key);
        } catch {
          /* 무시 */
        }
      }
    },
  };
  return repo;
}
