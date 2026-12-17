/**
 * gemini.js — Google Gemini API
 * 브라우저에서 키를 헤더(x-goog-api-key)로 보냅니다. 키는 기기 밖으로 저장되지 않습니다.
 * 무료 키: https://aistudio.google.com/apikey
 */
import { readJson, apiError, ProviderError, withTimeout, TRUNCATED_NOTE } from "./http.js";

/**
 * 구글 검색으로 답했으면, 검색 결과(groundingMetadata)에서 실제 출처를 꺼내 답 끝에 붙입니다.
 * 모델이 쓴 링크가 아니라 API가 돌려준 링크만 씁니다. 날짜는 이 앱이 답을 받은 날입니다.
 */
export function sourcesNote(meta, now = new Date()) {
  const chunks = (meta?.groundingChunks || []).map((c) => c?.web).filter((w) => w && w.uri);
  const seen = new Set();
  const list = [];
  for (const w of chunks) {
    if (seen.has(w.uri)) continue;
    seen.add(w.uri);
    list.push(`${list.length + 1}. ${String(w.title || "출처").replace(/\s+/g, " ").trim()} — ${w.uri}`);
    if (list.length >= 8) break;
  }
  const queries = (meta?.webSearchQueries || []).filter(Boolean);
  if (!list.length && !queries.length) return "";
  const day = now.toISOString().slice(0, 10);
  const lines = ["", "---", `**검색 출처** (구글 검색 · ${day}에 받은 답)`];
  if (queries.length) lines.push(`검색어: ${queries.slice(0, 5).join(" · ")}`);
  if (list.length) lines.push(...list);
  else lines.push("검색은 했지만 출처 링크가 오지 않았습니다.");
  return lines.join("\n");
}

export async function complete({ apiKey, model, system, prompt, signal, search = false }) {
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
      // 설정에서 '제미나이 구글 검색'을 켰을 때만. 검색 요청마다 사용료가 들 수 있습니다.
      ...(search ? { tools: [{ google_search: {} }] } : {}),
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
  const body = candidate?.finishReason === "MAX_TOKENS" ? text + TRUNCATED_NOTE : text;
  if (!search) return body;
  const note = sourcesNote(candidate?.groundingMetadata);
  return note ? `${body}\n${note}` : `${body}\n\n---\n_구글 검색을 켰지만 이번 답은 검색 없이 나왔습니다._`;
}
