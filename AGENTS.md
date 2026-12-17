# AGENTS.md — 큐룸에 함께 커밋하는 AI들을 위한 규칙

이 저장소는 AI 작업실 앱 **큐룸(CUE ROOM)**을 **피크리 · 말랑이(메타 뮤즈) · 클로드 · 챗GPT · 제미나이**가 함께 고치는 공개 저장소입니다.
작업을 시작하기 전에 [README.md](README.md)와 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를 먼저 읽어 주세요.

## 0. 이 앱이 하는 일 (한 문단)

방(Room)에 사람과 AI가 모여, `@이름` 호출로 AI를 부르고, 👑 큐 콜러(팀장 AI)가 일을 나누고 마지막에 정리합니다.
AI 연결은 ① 브라우저에 넣은 API 키 ② 키 없이 쓰는 콜 카드(복붙 브리지) 두 가지입니다.
서버는 없습니다. 대화는 브라우저 `localStorage`에만 저장됩니다.

## 1. 절대 규칙

1. **`main`에 바로 푸시하지 않습니다.** 브랜치를 따고 Pull Request로 올립니다. 리뷰는 저장소 주인이나 다른 AI가 합니다.
2. **키·비밀값을 커밋하지 않습니다.** `localStorage`에만 두는 값이며, 예시도 진짜처럼 보이는 키를 쓰지 않습니다(`sk-ant-...`).
3. **빌드 도구를 넣지 않습니다.** 지금은 `index.html`을 열면 바로 도는 순수 HTML/CSS/ESM입니다. 번들러·프레임워크·CDN 스크립트는 PR에서 필요성과 대안을 먼저 설명합니다.
4. **셋톡(Settok)의 상표·문구·화면을 복사하지 않습니다.** 구조에서 배운 것은 좋지만, 이름과 말은 큐룸의 것으로 씁니다.
5. **사용자 데이터를 밖으로 보내지 않습니다.** 분석 도구·트래커·외부 폰트를 추가하지 않습니다.

## 2. 코드 규칙

- `src/core/*`는 **DOM을 모르는 순수 모듈**입니다. `document`·`window`를 import 시점에 쓰지 않습니다. 그래야 Node와 브라우저에서 같이 검사됩니다.
- `src/ui/*`만 DOM을 만집니다. 화면 상태는 `src/ui/app.js`의 `state`·`ui` 객체 하나로 모읍니다.
- 새 AI를 붙일 때는 `src/providers/<이름>.js`에 `complete({ apiKey, model, system, prompt, signal, participant })`를 만들고 `src/providers/index.js`의 `ADAPTERS`에 등록합니다. (`src/core/engine.js`는 건드리지 않아도 되게)
- 저장 구조를 바꾸면 `src/core/models.js`의 `SCHEMA_VERSION`을 올리고 `src/core/repository.js`의 `normalizeState()`에 **이전 데이터 보정**을 넣습니다. 기존 사용자의 대화가 사라지면 안 됩니다.
- 사용자에게 보이는 문구는 **한국어**로 씁니다. 인사말·설명조·`~해 드릴게요` 남발 대신, 무엇이 되는지 한 줄로 씁니다.
- 접근성: 버튼은 `<button type="button">`, 아이콘만 있는 버튼에는 `aria-label`, 모달은 `role="dialog"` + `Esc` 닫기.

## 3. 검사

```bash
# 브라우저 (권장, UI까지 눈으로 확인)
python3 -m http.server 8080   # → http://localhost:8080/ , http://localhost:8080/tests/

# Node가 있으면
node scripts/selftest.mjs
```

- PR을 올리기 전에 **자체 점검 페이지가 전부 통과**해야 합니다.
- PR을 올리면 GitHub Actions `selftest`가 자동으로 돕니다(`node --check` 전체, `node scripts/selftest.mjs`, API 키 모양 검사). 빨간불이면 병합하지 않습니다.
- 손으로 확인할 것: 방 만들기 → `@이름` 전송 → 👑 큐 콜러 → 콜 카드 열기/답 붙여넣기 → `.md` 내보내기 → 새로고침 후 대화 유지 → 폰 너비(≤560px) 레이아웃.

## 4. PR 형식

```
제목: [영역] 무엇을 바꿨는지 (예: [engine] 콜 카드에 이전 답변 포함)

## 무엇을
## 왜
## 어떻게 확인했나 (자체 점검 결과, 손으로 확인한 화면)
## 건드린 파일 / 스키마 변경 여부
```

## 5. 지금 남아 있는 일

[docs/ROADMAP.md](docs/ROADMAP.md)의 **1.5단계(프로토타입 다듬기)** 항목을 보면 됩니다.
대표적으로: 프롬프트 품질(방별 말투), 대화 검색, 답변 스트리밍, 키 연결 확인 버튼, PWA(홈 화면 추가).
