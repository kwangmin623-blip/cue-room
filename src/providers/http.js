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

export const TIMEOUT_MS = 120000;

/**
 * 요청이 영원히 매달리지 않게 시간 제한을 겁니다.
 * ■ 멈추기(signal)와 시간 제한 둘 중 먼저 오는 쪽으로 끊습니다.
 * AbortSignal.any·AbortSignal.timeout이 없는 브라우저(예: 사파리 17.4 미만)에서도
 * 멈추기가 빠지지 않게 직접 묶습니다.
 */
export function withTimeout(signal, ms = TIMEOUT_MS) {
  if (typeof AbortController === "undefined") return signal;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function") {
    const timeout = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(timeoutReason(ms)), ms);
  if (typeof timer?.unref === "function") timer.unref(); // Node 점검에서 프로세스를 붙잡지 않게
  const stop = (reason) => {
    clearTimeout(timer);
    if (!ctrl.signal.aborted) ctrl.abort(reason);
  };
  if (signal) {
    if (signal.aborted) stop(signal.reason);
    else signal.addEventListener("abort", () => stop(signal.reason), { once: true });
  }
  return ctrl.signal;
}

function timeoutReason(ms) {
  try {
    return new DOMException(`${Math.round(ms / 1000)}초 안에 답이 오지 않았습니다.`, "TimeoutError");
  } catch {
    const err = new Error("timeout");
    err.name = "TimeoutError";
    return err;
  }
}

/** 길이 제한으로 답이 잘렸을 때 끝에 붙이는 안내 */
export const TRUNCATED_NOTE = "\n\n_(답이 길이 제한에 걸려 여기서 끊겼습니다. '이어서 써 줘'라고 다시 부르거나 요청을 나눠 주세요.)_";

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
