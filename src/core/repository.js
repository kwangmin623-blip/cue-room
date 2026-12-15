/**
 * repository.js — 저장소 어댑터
 *
 * 1차 프로토타입은 브라우저 localStorage 하나만 씁니다.
 * 2차 정식 서비스에서는 같은 인터페이스(load/save/clear)로 Supabase 등 서버 저장소를 끼웁니다.
 *   - load()  : 상태 전체
 *   - save(s) : 상태 전체 저장 (성공 여부 반환)
 *   - clear() : 이 기기의 큐룸 데이터 삭제
 */

import { DEFAULT_SETTINGS, SCHEMA_VERSION, normalizeRoom } from "./models.js";

export const STORAGE_KEY = "cue-room:v1";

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

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    __memory: true,
  };
}

export function getStorage() {
  try {
    const probe = "__cue_room_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return memoryStorage();
  }
}

export function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== "object") return base;

  const settings = Object.assign({}, base.settings, raw.settings || {});
  settings.keys = Object.assign({}, base.settings.keys, raw.settings?.keys || {});
  settings.models = Object.assign({}, base.settings.models, raw.settings?.models || {});
  if (!["dark", "light"].includes(settings.theme)) settings.theme = "dark";

  const rooms = Array.isArray(raw.rooms) ? raw.rooms.map(normalizeRoom) : [];
  const currentRoomId = rooms.some((r) => r.id === raw.currentRoomId)
    ? raw.currentRoomId
    : rooms[0]?.id || null;

  return { schemaVersion: SCHEMA_VERSION, currentRoomId, rooms, settings };
}

export function createLocalRepository(storage = getStorage()) {
  return {
    kind: storage.__memory ? "memory" : "localStorage",
    load() {
      try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) return emptyState();
        return normalizeState(JSON.parse(raw));
      } catch (err) {
        console.warn("[cue-room] 저장된 데이터를 읽지 못했습니다.", err);
        return emptyState();
      }
    },
    save(state) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(state));
        return true;
      } catch (err) {
        console.warn("[cue-room] 저장에 실패했습니다.", err);
        return false;
      }
    },
    clear() {
      try {
        storage.removeItem(STORAGE_KEY);
      } catch {
        /* 무시 */
      }
    },
  };
}
