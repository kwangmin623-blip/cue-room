## 무엇을 바꿨나

<!-- 한두 줄로. 예: 콜 카드에 직전 답변을 함께 넣어 맥락이 끊기지 않게 -->

## 왜

<!-- 어떤 문제/불편을 해결하는지. 스크린샷이 있으면 붙여 주세요. -->

## 어떻게 확인했나

- [ ] 자체 점검 통과 — https://kwangmin623-blip.github.io/cue-room/tests/ (또는 `node scripts/selftest.mjs`)
- [ ] 손으로 확인: 방 만들기 → `@이름` 전송 → 👑 큐 콜러 → 콜 카드 → `.md` 내보내기 → 새로고침 후 유지
- [ ] 폰 너비(≤560px) 레이아웃 — https://kwangmin623-blip.github.io/cue-room/tests/preview.html

## 건드린 파일 / 스키마

- `src/core/*` (순수 로직) 변경 여부:
- `localStorage` 스키마 변경 여부: 있음 / 없음
  - 있다면 `SCHEMA_VERSION`을 올리고 `normalizeState()`에 이전 데이터 보정을 넣었나요?
- 새 의존성·빌드 도구 추가: 없음 / 있음(이유: )

## 참고

<!-- 관련 이슈, 참고한 문서, 남은 일 -->
