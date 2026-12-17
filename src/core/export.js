/**
 * export.js — 대화 내보내기 (순수 함수)
 */

import { fullLabel } from "./time.js";
import { PROVIDERS } from "./models.js";

const ROLE_LABEL = { plan: "👑 일 분배", summary: "👑 정리" };

export function roomToMarkdown(room) {
  const lines = [];
  lines.push(`# ${room.emoji} ${room.title}`);
  lines.push("");
  lines.push(`- 내보낸 때: ${fullLabel(new Date().toISOString())}`);
  lines.push(`- 참가자: ${room.participants.map((p) => `${p.emoji} ${p.name}${p.isLead ? " 👑" : ""}`).join(", ")}`);
  lines.push("");
  lines.push("## 대화");
  lines.push("");

  for (const m of room.messages) {
    if (!m.text && m.kind !== "system") continue;
    if (m.kind === "system") {
      lines.push(`> ${m.text.replace(/\n/g, " ")}`);
      lines.push("");
      continue;
    }
    const tags = [];
    if (m.role && ROLE_LABEL[m.role]) tags.push(ROLE_LABEL[m.role]);
    if (m.via === "bridge") tags.push("🔗 복붙");
    if (m.via === "demo") tags.push("🧪 데모");
    if (!m.authorId) tags.push("사람");
    const head = `### ${m.authorEmoji} ${m.authorName} · ${fullLabel(m.createdAt)}${tags.length ? ` · ${tags.join(" · ")}` : ""}`;
    lines.push(head);
    lines.push("");
    lines.push(m.text.trim());
    lines.push("");
    if (m.mode === "summary" && m.missing?.length) {
      lines.push(`> ⚠ 빠진 답: ${m.missing.join(", ")} — 이 답 없이 정리했습니다.`);
      lines.push("");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function roomToPlainText(room) {
  const lines = [];
  lines.push(`${room.emoji} ${room.title}`);
  lines.push("");
  for (const m of room.messages) {
    if (m.kind === "system") {
      if (m.text) lines.push(`(안내) ${m.text}`);
      continue;
    }
    if (!m.text) continue;
    lines.push(`${m.authorName}: ${m.text.trim()}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export function providerSummary(room) {
  const ais = room.participants.filter((p) => p.kind === "ai" && p.enabled);
  const counts = new Map();
  for (const p of ais) {
    const label = PROVIDERS[p.provider]?.label || "복붙 브리지";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()].map(([label, n]) => `${label} ${n}`).join(" · ");
}
