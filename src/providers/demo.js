/**
 * demo.js — API 키 없이 흐름을 연습하는 가짜 응답
 * 실제 AI를 부르지 않습니다. 모든 데모 답변에는 🧪 표시가 붙습니다.
 */
import { delay } from "./http.js";

function pickRequest(prompt) {
  const m = /\[요청\]\n([\s\S]*?)(?:\n\n|$)/.exec(prompt || "");
  return (m ? m[1] : "").trim();
}

/** 큐 콜러 연습: 앱이 읽는 분배 형식('맡길 일:' + 번호 줄)으로 방의 AI에게 나눠 줍니다. */
function demoPlan(prompt, request) {
  const m = /\[이 방의 AI\]\n(.*)/.exec(prompt || "");
  const names = (m ? m[1] : "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== "(나 혼자)");
  return [
    "🧪 데모 분배입니다. 실제 AI는 부르지 않았습니다.",
    "",
    "맡길 일:",
    ...names.map((n, i) => `${i + 1}. ${n}: '${request.slice(0, 30) || "요청"}'에서 자기 역할 몫`),
    "내 정리: 나온 답을 하나로 묶기",
  ].join("\n");
}

export async function complete({ prompt, participant, signal }) {
  await delay(700, signal);
  const request = pickRequest(prompt);
  if (/\[일 분배 지시\]/.test(prompt || "")) return demoPlan(prompt, request);
  const role = (participant?.rolePrompt || "").split(".")[0].slice(0, 70);
  return [
    `🧪 데모 응답입니다. '${participant?.name || "AI"}' 자리에서 만든 연습 답변이고, 실제 AI는 부르지 않았습니다.`,
    "",
    request ? `**받은 요청:** ${request.slice(0, 140)}` : "",
    "",
    "## 이 자리에서 할 일",
    role ? `- ${role} 관점에서 답을 준비합니다.` : "- 맡은 역할 범위에서 답을 준비합니다.",
    "- API 키를 넣거나 복붙 브리지를 쓰면 이 자리에 진짜 답이 들어옵니다.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}
