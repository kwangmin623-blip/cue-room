/**
 * gemini.js — Google Gemini API
 * 브라우저에서 키를 헤더(x-goog-api-key)로 보냅니다. 키는 기기 밖으로 저장되지 않습니다.
 * 무료 키: https://aistudio.google.com/apikey
 */
import { readJson, apiError, ProviderError, withTimeout, TRUNCATED_NOTE } from "./http.js";

export async function complete({ apiKey, model, system, prompt, signal }) {
  if (!apiKey) throw new ProviderError("제미나이 API 키가 없습니다.");
  const name = model || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    name
  )}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      // 2.5 계열은 생각(thinking) 토큰도 이 한도에 들어가므로 넉넉히 둡니다.
      generationConfig: { temperature: 0.7, maxOutputTokens: 8192 },
    }),
    signal: withTimeout(signal),
  });

  const data = await readJson(res);
  if (!res.ok) throw apiError("제미나이", res, data);

  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts || [])
    .filter((p) => !p.thought)
    .map((p) => p.text)
    .filter(Boolean)
    .join("")
    .trim();
  if (!text) {
    const reason = candidate?.finishReason || data?.promptFeedback?.blockReason || "빈 응답";
    const hint = reason === "MAX_TOKENS" ? " 생각하는 데 길이 한도를 다 썼습니다. 요청을 짧게 나눠 보세요." : "";
    throw new ProviderError(`제미나이가 답을 보내지 않았습니다 (${reason}).${hint}`);
  }
  return candidate?.finishReason === "MAX_TOKENS" ? text + TRUNCATED_NOTE : text;
}
