/**
 * index.js — AI 제공자 어댑터 레지스트리
 *
 * 새 AI를 붙일 때는 여기에 어댑터 하나를 추가하면 됩니다.
 * 어댑터 규약: async complete({ apiKey, model, system, prompt, signal, participant, search }) -> string
 *   search: true면 검색 도구를 붙여도 됨(지금은 제미나이만 씀). 출처는 어댑터가 API 응답에서 직접 붙입니다.
 */
import * as gemini from "./gemini.js";
import * as openai from "./openai.js";
import * as anthropic from "./anthropic.js";
import * as demo from "./demo.js";
import { ProviderError, TIMEOUT_MS } from "./http.js";

export const ADAPTERS = {
  gemini: gemini.complete,
  openai: openai.complete,
  anthropic: anthropic.complete,
  demo: demo.complete,
};

export async function callAdapter(providerId, opts) {
  const fn = ADAPTERS[providerId];
  if (!fn) throw new ProviderError(`'${providerId}' 제공자 어댑터가 없습니다.`);
  try {
    return await fn(opts);
  } catch (err) {
    if (err instanceof ProviderError || err?.name === "AbortError") throw err;
    if (err?.name === "TimeoutError") {
      throw new ProviderError(
        `${Math.round(TIMEOUT_MS / 1000)}초 안에 답이 오지 않아 멈췄습니다. 잠시 뒤 다시 시도하거나 요청을 짧게 나눠 보세요.`,
        { provider: providerId }
      );
    }
    const message =
      err instanceof TypeError
        ? "네트워크 연결이 막혔습니다. (브라우저 CORS 또는 오프라인) 복붙 브리지를 써 보세요."
        : `${providerId} 호출 중 오류: ${err?.message || err}`;
    throw new ProviderError(message, { provider: providerId });
  }
}

export { ProviderError, BridgeNeeded } from "./http.js";
