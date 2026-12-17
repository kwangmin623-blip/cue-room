# 큐룸 구조 설계

큐룸은 **혼자 쓰는 AI 작업실**로 시작해서, 같은 코드를 **초대해서 같이 쓰는 서비스**로 키울 수 있게 나눠 만들었습니다.
핵심은 세 가지 분리입니다.

1. **화면(UI)** 은 "누구를 어떤 순서로 부를지"만 정한다.
2. **엔진(core/engine)** 은 프롬프트를 만들고 AI를 부르고 결과를 대화에 남긴다.
3. **제공자(providers)** 는 AI 회사별 API 모양만 안다. **저장소(repository)** 는 데이터가 어디 저장되는지만 안다.

---

## 1. 계층

```
index.html · assets/styles.css
        │
   src/ui/app.js ────────────── 화면 · 이벤트 · 모달 · 방/참가자 편집
        │  (state, ui)
        ├── src/ui/markdown.js   AI 답변 렌더 (HTML 이스케이프, 표·링크)
        ├── src/ui/dom.js        DOM 도우미 (h, copy, download)
        │
   src/core/models.js            Room · Participant · Message · AIProvider 정의
   src/core/engine.js            resolveRoute → callAI → createRunner
        ├── src/core/round.js    👑 라운드 상태 · 다음 할 일 판단 · driveRound
        ├── src/core/plan.js     👑 분배문에서 맡긴 AI·순서 읽기 (parsePlan)
        ├── src/core/prompt.js   시스템 프롬프트 · 사용자 프롬프트 · 콜 카드
        ├── src/core/mentions.js @이름 / @all 해석
        ├── src/core/export.js   .md / 평문 내보내기
        ├── src/core/time.js     한국 시간 표시
        └── src/providers/*      gemini · openai · anthropic · demo  (+ bridge는 "키 없음" 상태)
        │
   src/core/repository.js        저장소 어댑터 (localStorage) ← 2차에서 Supabase로 교체
```

`core/*`와 `providers/*`는 **DOM을 모릅니다**. 그래서 `tests/selftest.js`가 브라우저와 Node 양쪽에서 같은 검사를 돌립니다.

---

## 2. 데이터 모델

2차 서비스에서 그대로 테이블이 되도록 **평평하게(flat)** 두었습니다. 중첩 배열은 방 단위 문서 하나로 저장됩니다.

### Room

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | `room_...` |
| `title` | string | 방 이름 |
| `emoji` | string | 방 아이콘 |
| `presetKey` | `blog`·`youtube`·`polish`·`free`·`null` | 만든 프리셋 |
| `createdAt` / `updatedAt` | ISO string | |
| `participants` | Participant[] | 사람 + AI |
| `messages` | Message[] | 대화 |
| `settings` | `{ retentionDays, autoLead, answerLength }` | 보관기간(2차), 자동 분배, 답 길이(`short`·`normal`·`long`·`free`) |
| `round` | Round \| null | 진행 중(또는 마지막) 👑 라운드 (v4) |

### Round (v4)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | `round_...`. 이 라운드에서 만든 메시지는 `message.roundId`로 묶입니다 |
| `request` | string | 라운드 요청 |
| `leadId` | string | 👑 큐 콜러 |
| `excludeIds` | string[] | [요청]으로 따로 들어가 대화 기록에서 뺄 메시지 |
| `status` | `active` \| `done` \| `cancelled` | |
| `assignees` | string[] \| null | 답할 AI(분배문 순서). 분배를 받기 전에는 `null` |
| `notices` | string[] | 분배를 읽으며 알릴 말(읽지 못해 전체를 부름·방에 없는 이름·꺼진 AI) |
| `planless` | boolean | '분배 없이 진행' |
| `skipped` | string[] | '이 답 없이' 넘긴 AI |

단계가 끝났는지는 따로 저장하지 않고 `roundId`가 붙은 메시지의 상태(`sent`·`bridge`·`error`·`pending`)로 판단합니다(`nextRoundAction()`).
그래서 새로고침·다시 시도·여러 탭 합치기 뒤에도 메시지만 맞으면 라운드가 어긋나지 않습니다.

### Participant

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | `p_...`(사람) / `ai_...` |
| `kind` | `human` \| `ai` | |
| `name` | string | `@이름` 호출에 쓰이는 이름 (방 안에서 고유) |
| `emoji` | string | 아바타 |
| `rolePrompt` | string | 이 AI의 역할 지시문 |
| `provider` | `bridge` \| `gemini` \| `openai` \| `anthropic` \| `demo` | 연결 방식 |
| `model` | string | 비우면 설정의 기본 모델. 넣으면 이 참가자는 이 모델이 우선(v6부터 기본 목록 AI는 비워 둠) |
| `isLead` | boolean | 👑 큐 콜러 (방에 한 명) |
| `enabled` | boolean | 꺼 두면 @로 불러도 답하지 않음 |
| `libraryKey` | string \| null | 기본 목록(`pikri`·`muse`·`claude`·`chatgpt`·`gemini`)에서 왔는지 |

### Message

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | `m_...` |
| `authorId` / `authorName` / `authorEmoji` | string | 작성자(사람 또는 AI) |
| `kind` | `text` \| `ai` \| `system` | |
| `text` | string | 본문(마크다운) |
| `status` | `sent` \| `pending` \| `bridge` \| `error` | `pending`=답변 준비 중, `bridge`=콜 카드 대기 |
| `role` | `null` \| `plan` \| `summary` | 큐 콜러의 일 분배 / 정리 |
| `via` | `null` \| `api` \| `bridge` \| `demo` | 실제로 어떻게 답이 왔는지 |
| `provider` | string | 답한 제공자 |
| `error` | string \| null | 실패 사유 |
| `card` | string \| null | 이 답을 받기 위한 콜 카드 프롬프트 |
| `request` / `mode` / `planText` / `targets` | | '다시 시도'에 필요한 원래 요청 |
| `roundId` | string \| null | 👑 라운드에서 만든 메시지 (v4) |
| `missing` | string[] | 정리 메시지만: 이 답 없이 정리한 AI 이름 (v4) |
| `createdAt` | ISO string | |

### AIProvider

`src/core/models.js`의 `PROVIDERS` 상수. `{ id, label, emoji, needsKey, defaultModel }`.
`needsKey: true`인데 **키가 없으면** 엔진이 `BridgeNeeded`를 던지고, 화면은 콜 카드를 띄웁니다. 즉 "키 없음"은 별도 상태가 아니라 **복붙 브리지로 자연히 흐르는 경로**입니다.

---

## 3. 한 번의 "큐"가 흐르는 길

### ① @호출 (한 명 또는 @all)

```
입력 → handleSend()
  ├ parseMentions()                → 부를 AI id 목록 (방 순서)
  ├ addUserMessage()               → 대화에 내 글 추가
  ├ 새 AbortController             → ■ 멈추기용
  └ runAnswers({request, targets})
        for target of targets:
          runner.runOne(target, {mode:'answer'})
            ├ '답변 준비 중' 메시지 추가 (status: pending)
            ├ resolveRoute()               → api / bridge / demo
            ├ preparePrompts()             → system, user, card
            ├ callAdapter()                → API 호출
            └ 성공: status sent · 실패: status error/bridge + card
```

### ② 👑 큐 콜러 (일 분배 → 각자 답 → 정리)

```
runLeadRound(request)
  ├ room.round = createRound()            → 라운드 상태 저장
  └ driveRound()  (core/round.js) — nextRoundAction()이 정한 차례를 할 수 있는 데까지
       plan    → runner.runOne(lead, mode:'plan')      ① 일 분배 (role: plan)
       settle  → settleRound() → parsePlan()            분배문에서 맡긴 AI만, 적은 순서대로 확정
       answer  → runner.runOne(ai, mode:'answer', planText: 분배문)
       wait    → 콜 카드·오류·멈춤으로 기다리는 답이 있으면 멈춤(카드 열기)
       summary → runner.runOne(lead, mode:'summary', missing)   ③ 정리 (role: summary)
       done    → round.status = 'done'
```

- **맡긴 답이 다 모이기 전에는 정리하지 않습니다.** 콜 카드를 기다리는 AI가 있어도 아직 안 부른 AI는 먼저 부르고, 카드 답을 올리면(`resumeRound`) 다음 카드를 열거나 정리로 이어 갑니다.
- 분배문은 `맡길 일:` + `1. 이름: 할 일` 형식으로 받습니다(`OUTPUT_PLAN`). `parsePlan()`이 이 줄(옛 형식의 `③ 답할 순서 — 이름 → 이름` 포함)을 읽어 **맡긴 AI만 그 순서대로** 부릅니다. 꺼진 AI·방에 없는 이름은 건너뛰고, 읽지 못하면 방의 AI 모두를 부르며 라운드 막대와 알림으로 알립니다.
- 분배를 받지 못하면 라운드는 분배를 기다립니다. '분배 없이 진행'을 고르면 방의 AI들이 요청만으로 답합니다.
- 답을 못 받으면 '이 답 없이 진행/정리'를 고를 수 있고, 정리 메시지·프롬프트·내보내기에 빠진 답이 남습니다.
- 입력창 위 **라운드 막대**가 누가 답했고 누구를 기다리는지, 다음에 누를 버튼(콜 카드 열기·다시 시도·이어서 진행·라운드 끝내기)을 보여 줍니다.
- 한 번의 라운드는 **순서대로** 실행합니다. 여러 AI가 동시에 떠들지 않게 하는 것이 큐 콜러의 목적이기 때문입니다.
- 호출이 끝나면 `maybeOpenBridge()`가 첫 번째 콜 카드를 자동으로 열어 줍니다(설정에서 끌 수 있음).

### 취소
`■ 멈추기` → `AbortController.abort()` → 진행 중 fetch가 `AbortError` → 메시지가 "멈췄습니다."로 남고 루프를 빠져나옵니다.

---

## 4. 프롬프트 설계

AI에게 가는 글은 **네 층**입니다.

| 층 | 내용 | 만드는 곳 |
| --- | --- | --- |
| 시스템 | `너는 '{이름}'다` + 역할 프롬프트 + 작업실 공통 규칙(+큐 콜러 규칙) + 같이 일하는 AI 목록 | `buildSystemPrompt()` |
| 맥락 | 지금까지 대화 `[이름] 내용` (기본 7,000자, 최근 것부터) | `buildTranscript()` |
| 요청 | 사용자의 요청(멘션 제거) + (답변 모드면) 큐 콜러의 분배 | `buildUserPrompt()` |
| 출력 형식 | 모드별: 분배는 `맡길 일:` + `1. 이름: 할 일` + `내 정리:`(앱이 읽음), 정리는 `## 결론 / ## 참가자별 / ## 다음 할 일 / ## 남은 확인` | `buildUserPrompt()` |

공통 규칙(`WORKSPACE_RULES`)의 핵심:
- 한국어, 서론 없이 본론. 길이는 방 설정 `answerLength`(짧게·보통·길게·제한 없음, 기본 보통 300~700자), 요청의 `#길게` 같은 꼬리표가 우선. 일 분배는 늘 보통.
- 자기 역할 범위에서만. 모르면 모른다고, 추측은 추측이라고.
- 결과물은 그대로 쓸 수 있는 형태로.

**콜 카드**는 같은 `system + user`를 한 덩어리로 붙인 것입니다. 외부 AI 앱 입장에서는 "한 번의 긴 요청"으로 보이므로, 역할·맥락·요청이 스스로 완결됩니다.

---

## 5. 어댑터 규약

```js
// src/providers/<name>.js
export async function complete({ apiKey, model, system, prompt, signal, participant }) {
  // ... fetch
  return "답변 문자열";
}
```

- 오류는 `ProviderError`(메시지·상태·원문), 키 없음/브리지는 `BridgeNeeded`(콜 카드 포함).
- `callAdapter()`가 알 수 없는 오류를 `ProviderError`로 감싸고, 네트워크/CORS 실패에는 "복붙 브리지를 써 보세요" 안내를 붙입니다.
- API가 실패해도 `err.card`에 콜 카드를 붙여, **어떤 경우에도 답을 받을 길**을 남깁니다.
- 타임아웃 120초(`withTimeout`).

| 어댑터 | 엔드포인트 | 특이사항 |
| --- | --- | --- |
| `gemini` | `generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` | 키를 `x-goog-api-key` 헤더로 |
| `openai` | `api.openai.com/v1/chat/completions` | `system` + `user` 메시지 |
| `anthropic` | `api.anthropic.com/v1/messages` | `anthropic-version` + `anthropic-dangerous-direct-browser-access` |
| `demo` | (없음) | 0.7초 뒤 연습용 문장. 실제 호출 없음 |

---

## 6. 저장소 어댑터

```js
createLocalRepository(storage) → { kind, load(), save(state), clear() }
```

- `load()`는 항상 `normalizeState()`를 거칩니다. 저장본이 깨졌거나 옛 버전이어도 방·참가자·메시지 모양을 보정하고, 사람 참가자가 없으면 보충합니다.
- 저장 실패(용량 초과·시크릿 모드)는 콘솔 경고 후 `false`를 돌려주고, 화면은 메모리 저장으로 동작합니다(상단에 "저장 안 됨" 표시).
- 2차에서는 **같은 인터페이스**로 `createSupabaseRepository(client)`를 끼웁니다. `app.js`는 `repo.load/save`만 알면 됩니다.

---

## 7. 보안 · 프라이버시

| 위험 | 지금의 처리 |
| --- | --- |
| AI 답변에 섞인 HTML/스크립트 | `markdown.js`가 **먼저 이스케이프**한 뒤 마크다운만 적용. `<script>`는 글자로 보임 |
| 답 안의 링크 | `http`·`https`·`mailto`만 링크로 만들고(`javascript:`·`data:`는 글자로), 새 탭 + `rel="noopener noreferrer nofollow"`. 주소는 이스케이프된 `" < > '`에서 끊어 속성 밖으로 새지 않음 |
| API 키 노출 | 기본은 탭을 닫으면 지워지는 sessionStorage, '이 기기에 키 기억하기'를 켤 때만 localStorage(별도 칸 `cue-room:v1:keys`). 대화 본문·JSON 내보내기에는 기본으로 넣지 않음. 서버·저장소·로그로 보내지 않음 |
| 키를 남에게 보이는 화면 | 키 입력칸은 `type=password`, 화면 캡처에도 마스킹 |
| CORS | 각 회사가 허용하는 방식만 사용. 실패하면 복붙 브리지로 안내 |
| 초대 링크 오용 | 1차에는 서버가 없어 `#room=` 링크가 같은 브라우저에서만 열림. 2차에서 서명된 초대 토큰으로 |
| 대화 보관 | 브라우저 데이터 삭제 시 사라짐. JSON 백업 제공 |

> 정적 페이지 + 브라우저 키 조합은 **혼자 쓰는 도구**로는 안전하지만, **불특정 다수에게 배포하는 서비스**로는 적합하지 않습니다. 그때는 키를 서버(환경변수/시크릿)에 두고 서버가 AI를 대신 호출해야 합니다. → 3단계.

---

## 8. 2차 확장 설계 (Supabase 기준)

```sql
-- 방
create table rooms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users not null,
  title text not null,
  emoji text default '🎛️',
  preset_key text,
  retention_days int,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 참가자 (사람·AI 공통)
create table participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms on delete cascade,
  kind text check (kind in ('human','ai')) not null,
  user_id uuid references auth.users,      -- 사람이면 계정
  name text not null,
  emoji text,
  role_prompt text,
  provider text default 'bridge',
  model text,
  is_lead boolean default false,
  enabled boolean default true,
  created_at timestamptz default now()
);

-- 대화
create table messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms on delete cascade,
  author_participant_id uuid references participants,
  kind text check (kind in ('text','ai','system')),
  text text,
  status text default 'sent',
  role text,                -- plan | summary
  via text,                 -- api | bridge | demo
  error text,
  created_at timestamptz default now()
);

-- 초대
create table invites (
  token text primary key,
  room_id uuid references rooms on delete cascade,
  created_by uuid references auth.users,
  role text default 'guest',   -- guest | member
  expires_at timestamptz,
  used_at timestamptz
);

-- 방별 AI 키(서버 보관, 암호화)
create table room_secrets (
  room_id uuid references rooms on delete cascade,
  provider text,
  cipher text,                 -- pgcrypto로 암호화
  primary key (room_id, provider)
);
```

- **RLS**: `rooms`는 `owner_id = auth.uid()` 또는 `participants`에 내가 있는 방만 SELECT. 메시지 INSERT는 그 방 참가자만.
- **실시간**: `messages`를 Supabase Realtime으로 구독 → 여러 기기·사람이 같은 대화를 봄.
- **초대**: `invites.token` 링크 → 로그인 → `participants`에 사람 추가. 1차의 "사람" 자리와 같은 모델.
- **보관기간**: `retention_days` + 야간 cron(pg_cron / Edge Function)으로 오래된 메시지 삭제.
- **AI 호출**: Edge Function `ask`가 서버에서 각 AI API를 호출(키는 서버). 브라우저는 함수만 부름 → 키 노출 없음, CORS 문제도 사라짐.
- **복붙 브리지**는 그대로 유지합니다. 피크리·말랑이처럼 앱 안에서 도는 AI는 서버가 부를 수 없기 때문입니다.

---

## 9. 결정 기록

| 결정 | 이유 | 대가 |
| --- | --- | --- |
| 빌드 없는 ESM | AI 다섯이 각자 파일을 고쳐도 충돌이 적고, Pages에서 바로 돈다 | 파일 수가 많고, 타입 검사가 없음 |
| localStorage | 1차 목표가 "혼자 쓰는 작업실", 서버·비용 0 | 기기 간 동기화 없음, 데이터 소실 위험 |
| 복붙 브리지를 1급 경로로 | 피크리·말랑이는 API가 없고, 무료 챗봇도 이 방식이면 다 부를 수 있음 | 사람 손이 한 번 더 들어감 |
| 방 프리셋 4종 | 빈 화면에서 시작하지 않게. 1인 창작자의 실제 작업(블로그·유튜브·교정)에 맞춤 | 프리셋이 늘면 관리 비용 |
| 순차 호출 | 큐 콜러의 목적이 "떠들지 않게 순서대로" | 느림(참가자 수 × 응답 시간) |
| 12명 상한 | 셋톡과 같은 현실적 상한. 프롬프트 길이·비용 관리 | 없음 |
| 사람도 참가자 모델에 포함 | 2차 초대 기능이 같은 스키마로 붙음 | 1차에선 쓰임이 적음 |
