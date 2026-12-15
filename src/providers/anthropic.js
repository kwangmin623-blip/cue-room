/**
 * anthropic.js — Anthropic Messages API
 * 브라우저에서 직접 부르려면 anthropic-dangerous-direct-browser-access 헤더가 필요합니다.
 * 키: https://console.anthropic.com/settings/keys
 */
import { readJson, apiError, ProviderError, withTimeout, TRUNCATED_NOTE } from "./http.js";

export async function complete({ apiKey, model, system, prompt, signal }) {
  if (!apiKey) throw new ProviderError("Anthropic API 키가 없습니다.");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: model || "claude-sonnet-4-5",
      max_tokens: 4096,
      system,
      messages: [{ role: "user", content: prompt }],
    }),
    signal: withTimeout(signal),
  });

  const data = await readJson(res);
  if (!res.ok) throw apiError("클로드", res, data);

  const text = (data?.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n")
    .trim();
  if (!text) throw new ProviderError("클로드가 빈 답변을 보냈습니다.");
  return data?.stop_reason === "max_tokens" ? text + TRUNCATED_NOTE : text;
}
