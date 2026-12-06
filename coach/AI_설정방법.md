# 핏로그 코치 · AI 코치 연결 방법 (한 번만, 약 10분)

AI 코치는 **Claude API**를 씁니다. API 키를 앱에 직접 넣으면 누구나 볼 수 있어서,
무료 중계 서버(**Cloudflare Worker**)가 키를 보관하고 **내 Google 계정으로 로그인한 요청만** 통과시킵니다.

```
핏로그 코치(휴대폰)  →  Cloudflare Worker (키 보관 · 로그인 확인)  →  Claude API
```

---

## 1. Claude API 키 만들기

1. https://console.anthropic.com 에 가입하고 로그인
2. **Billing**에서 결제수단을 등록하고 크레딧을 충전 (사용한 만큼 차감)
3. **Limits**에서 월 사용 한도를 정해두면 요금이 예상보다 많이 나오지 않습니다
4. **API Keys → Create Key** → 이름 `fitlog-coach` → `sk-ant-...`로 시작하는 키를 복사
   - 이 키는 다시 볼 수 없으니 바로 2-3단계에서 붙여넣으세요

## 2. Cloudflare Worker 만들기 (무료)

1. https://dash.cloudflare.com 에 가입하고 로그인
2. 왼쪽 메뉴 **Workers & Pages → Create → Create Worker**
3. 이름을 `fitlog-coach`로 하고 **Deploy**
4. **Edit code**를 누르고, 기존 코드를 모두 지운 뒤 이 폴더의 **`worker.js` 내용 전체**를 붙여넣고 **Deploy**

## 3. 비밀 값 넣기

Worker 화면 → **Settings → Variables and Secrets → Add**

| 이름 | 종류 | 값 |
|---|---|---|
| `ANTHROPIC_API_KEY` | **Secret** | 1단계에서 복사한 `sk-ant-...` 키 |
| `ALLOWED_UIDS` | Text | 내 UID (핏로그 코치 **나 탭 → AI 코치**에 표시, 복사 버튼 있음) |
| `ALLOWED_ORIGIN` | Text | `https://ssunsmg-smg.github.io` |

- `ALLOWED_UIDS`에 없는 계정은 로그인했더라도 쓸 수 없습니다. 가족도 쓰게 하려면 쉼표로 UID를 추가하세요.
- 저장한 뒤 **Deploy**를 한 번 더 눌러야 적용됩니다.

## 4. 앱에 연결

1. Worker 화면 위쪽의 주소를 복사합니다 (예: `https://fitlog-coach.내이름.workers.dev`)
2. 핏로그 코치 → **나 탭 → AI 코치 → AI 서버 주소**에 붙여넣기
3. **연결 테스트**에서 "✅ 연결 성공"이 뜨면 끝

이제 헤더의 💬, 기록 탭의 **AI 주간 리뷰**, 운동 후 **AI 평가**를 쓸 수 있습니다.

---

## 문제가 생기면

| 메시지 | 원인 / 해결 |
|---|---|
| 로그인이 필요해요 | 앱에서 Google 로그인을 다시 하세요 |
| 허용되지 않은 계정이에요 | 메시지에 나온 UID를 `ALLOWED_UIDS`에 넣고 Deploy |
| 허용되지 않은 주소 | PC에서 파일로 열어 테스트하는 중이면 `ALLOWED_ORIGIN`을 잠시 비워두세요 (테스트 후 다시 입력) |
| AI 오류: credit / billing | console.anthropic.com에서 크레딧을 충전하세요 |
| AI 오류: model | Worker 변수에 `MODEL`을 추가하고 사용 가능한 모델 이름을 넣으세요 |

## AI에게 보내는 정보
질문할 때마다 **목표, 최근 3주 코치 세션(운동·무게·횟수·느낌), 주간 세트, 몸무게 기록, 진행 중인 운동**이 요약되어 함께 전송됩니다.
이름이나 이메일은 보내지 않습니다.
