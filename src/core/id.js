/**
 * id.js — 짧은 고유 ID
 * crypto.randomUUID가 없으면 시간+난수로 대체합니다.
 */

export function uid(prefix = "id") {
  let body;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    body = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  } else {
    body = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }
  return `${prefix}_${body}`;
}

export function nowIso() {
  return new Date().toISOString();
}
