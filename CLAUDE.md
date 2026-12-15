# CLAUDE.md

이 저장소에서 작업할 때는 **[AGENTS.md](AGENTS.md)를 먼저 읽고 그대로 따라 주세요.**

요약:
- `main` 직접 푸시 금지, 브랜치 + PR.
- 빌드 도구·외부 라이브러리 없이 순수 HTML/CSS/ESM 유지.
- `src/core/*`는 DOM 없는 순수 로직, `src/ui/*`만 DOM.
- 스키마를 바꾸면 `SCHEMA_VERSION` 올리고 `normalizeState()`에 보정 추가.
- PR 전에 `tests/index.html`(브라우저) 또는 `node scripts/selftest.mjs` 통과.
- 사용자에게 보이는 문구는 한국어, 짧고 담백하게. 셋톡의 문구·화면을 복사하지 않기.

구조는 [README.md](README.md)와 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 있습니다.
