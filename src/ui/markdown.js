/**
 * markdown.js — AI 답변을 화면에 보여 주는 최소 마크다운 렌더러
 * HTML을 먼저 이스케이프하므로 AI가 보낸 <script> 같은 글자는 그대로 글자로 보입니다.
 * 표(| a | b | + |---|---|)와 링크([글](https://…), 맨 주소)를 그립니다.
 * 링크는 http·https·mailto만 만들고, 새 탭(noopener noreferrer)으로 엽니다.
 */

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

/** 링크로 만들어도 되는 주소: http·https·mailto만 (javascript: 같은 건 글자로 둡니다) */
const SAFE_URL = /^(?:https?:\/\/|mailto:)/i;
// 이스케이프된 글 안에서 주소가 끝나는 곳: 빈칸, 또는 이스케이프된 < > " '
const URL_BODY = "(?:(?!&lt;|&gt;|&quot;|&#39;)[^\\s])+";
const MD_LINK = new RegExp(`\\[([^\\]\\n]+)\\]\\(((?:https?:\\/\\/|mailto:)${URL_BODY}?)\\)`, "gi");
const BARE_URL = new RegExp(`https?:\\/\\/${URL_BODY}`, "gi");

function anchor(href, label) {
  return `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
}

/** 줄 안의 꾸밈: `코드`, [글](주소), 맨 주소, **굵게**, *기울임*. 먼저 이스케이프하고 꾸밉니다. */
function inline(text) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = escapeHtml(text);
  s = s.replace(/`([^`]+)`/g, (_m, a) => hold(`<code>${a}</code>`));
  s = s.replace(MD_LINK, (m, label, href) => (SAFE_URL.test(href) ? hold(anchor(href, label)) : m));
  s = s.replace(BARE_URL, (url) => {
    // 문장 끝 문장부호·닫는 괄호는 주소에서 뺍니다(여는 괄호가 주소 안에 없을 때).
    let tail = "";
    while (/[.,!?;:…。、)\]]$/.test(url) && !(url.endsWith(")") && url.includes("("))) {
      tail = url.slice(-1) + tail;
      url = url.slice(0, -1);
    }
    return hold(anchor(url, url)) + tail;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_m, n) => keep[Number(n)]);
}

/* ── 표 ─────────────────────────────────────────────── */
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** "| a | b |" → ["a", "b"]. 코드 안의 |와 \| 는 칸 나눔으로 보지 않습니다. */
function splitRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < row.length; i += 1) {
    const c = row[i];
    if (c === "\\" && row[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (c === "`") {
      inCode = !inCode;
      cur += c;
    } else if (c === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableStart(lines, i) {
  if (!lines[i].includes("|") || i + 1 >= lines.length || !TABLE_SEP.test(lines[i + 1])) return false;
  // 머리줄과 구분줄의 칸 수가 같아야 표입니다("A | B 비교" 다음의 --- 가로줄은 표가 아님).
  return splitRow(lines[i]).length === splitRow(lines[i + 1]).length;
}

function renderTable(lines, i) {
  const head = splitRow(lines[i]);
  const aligns = splitRow(lines[i + 1]).map((c) =>
    c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""
  );
  const cols = head.length;
  const cell = (tag, text, k) => {
    const a = aligns[k] ? ` style="text-align:${aligns[k]}"` : "";
    return `<${tag}${a}>${inline(text || "")}</${tag}>`;
  };
  const rows = [];
  let j = i + 2;
  while (j < lines.length && lines[j].trim() && lines[j].includes("|")) {
    const cells = splitRow(lines[j]);
    rows.push(`<tr>${Array.from({ length: cols }, (_, k) => cell("td", cells[k], k)).join("")}</tr>`);
    j += 1;
  }
  const html =
    `<div class="md-table"><table><thead><tr>${head.map((t, k) => cell("th", t, k)).join("")}</tr></thead>` +
    `<tbody>${rows.join("")}</tbody></table></div>`;
  return { html, next: j };
}

export function mdToHtml(src) {
  const lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  let listType = null;
  let para = [];

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.map(inline).join("<br>")}</p>`);
      para = [];
    }
  };
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const openList = (type) => {
    if (listType !== type) {
      closeList();
      out.push(`<${type}>`);
      listType = type;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flushPara();
      closeList();
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(`<pre><code>${escapeHtml(buf.join("\n"))}</code></pre>`);
      continue;
    }

    if (!line.trim()) {
      flushPara();
      closeList();
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      flushPara();
      closeList();
      const t = renderTable(lines, i);
      out.push(t.html);
      i = t.next;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      closeList();
      out.push(`<h3>${inline(heading[2])}</h3>`);
      i += 1;
      continue;
    }

    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      flushPara();
      closeList();
      out.push("<hr>");
      i += 1;
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushPara();
      closeList();
      out.push(`<blockquote>${inline(quote[1])}</blockquote>`);
      i += 1;
      continue;
    }

    const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (task) {
      flushPara();
      openList("ul");
      out.push(`<li class="task">${inline(task[2])}</li>`);
      i += 1;
      continue;
    }

    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      openList("ul");
      out.push(`<li>${inline(bullet[1])}</li>`);
      i += 1;
      continue;
    }

    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      flushPara();
      openList("ol");
      out.push(`<li>${inline(ordered[1])}</li>`);
      i += 1;
      continue;
    }

    para.push(line);
    i += 1;
  }

  flushPara();
  closeList();
  return out.join("");
}

export { escapeHtml };
