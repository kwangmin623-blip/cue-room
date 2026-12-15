/**
 * gemini.js — Google Gemini API
 * 브라우저에서 키를 헤더(x-goog-api-key)로 보냅니다. 키는 기기 밖으로 저장되지 않습니다.
 * 무료 키: https://aistudio.google.com/apikey
 */
import { readJson, apiError, ProviderError, withTimeout } from "./http.js";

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
      generationConfig: { temperature: 0.7, maxOutputTokens: 2048 },
    }),
    signal: withTimeout(signal),
  });

  const data = await readJson(res);
  if (!res.ok) throw apiError("제미나이", res, data);

  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text)
    .filter(Boolean)
    .join("")
    .trim();
  if (!text) {
    const reason = data?.candidates?.[0]?.finishReason || "빈 응답";
    throw new ProviderError(`제미나이가 답을 보내지 않았습니다 (${reason}).`);
  }
  return text;
}
