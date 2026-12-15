/**
 * http.js — 제공자 공통 오류·유틸
 */

export class ProviderError extends Error {
  constructor(message, { provider = null, status = 0, detail = "", card = null } = {}) {
    super(message);
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
    this.detail = detail;
    this.card = card;
  }
}

/** API 키 없이 부르는 복붙 브리지로 넘어가야 할 때 */
export class BridgeNeeded extends Error {
  constructor(message, prompt) {
    super(message);
    this.name = "BridgeNeeded";
    this.prompt = prompt;
  }
}

export async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function apiError(label, res, data) {
  const detail = data?.error?.message || data?.message || `HTTP ${res.status}`;
  return new ProviderError(`${label} 호출에 실패했습니다 (${res.status}): ${detail}`, {
    status: res.status,
    detail,
  });
}

/** 요청이 영원히 매달리지 않게 시간 제한을 겁니다. */
export function withTimeout(signal, ms = 120000) {
  if (typeof AbortSignal === "undefined") return signal;
  const timeout = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : null;
  if (!timeout) return signal;
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);
  return timeout;
}

export function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true }
      );
    }
  });
}
