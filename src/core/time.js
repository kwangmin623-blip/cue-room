/**
 * time.js — 시간 표시 (한국 시간 기준)
 */

const TIME_FMT = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Seoul",
});

const DATE_FMT = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Seoul",
});

const FULL_FMT = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Seoul",
});

function toDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function timeLabel(iso) {
  return TIME_FMT.format(toDate(iso));
}

export function dateLabel(iso) {
  return DATE_FMT.format(toDate(iso)).replace(/\.\s?/g, ".").replace(/\.$/, "");
}

export function fullLabel(iso) {
  const parts = FULL_FMT.formatToParts(toDate(iso));
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("year")}.${get("month")}.${get("day")} ${get("hour")}:${get("minute")}`;
}

export function relativeLabel(iso) {
  const then = toDate(iso).getTime();
  const diff = Date.now() - then;
  if (diff < 60_000) return "방금";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}시간 전`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}일 전`;
  return dateLabel(iso);
}
