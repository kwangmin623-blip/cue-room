/**
 * openai.js — OpenAI Chat Completions API
 * 키: https://platform.openai.com/api-keys
 */
import { readJson, apiError, ProviderError, withTimeout, TRUNCATED_NOTE } from "./http.js";

export async function complete({ apiKey, model, system, prompt, signal }) {
  if (!apiKey) throw new ProviderError("OpenAI API 키가 없습니다.");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || "gpt-4o-mini",
      temperature: 0.7,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
    signal: withTimeout(signal),
  });

  const data = await readJson(res);
  if (!res.ok) throw apiError("OpenAI", res, data);

  const text = (data?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new ProviderError("OpenAI가 빈 답변을 보냈습니다.");
  return data?.choices?.[0]?.finish_reason === "length" ? text + TRUNCATED_NOTE : text;
}
