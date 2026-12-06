/**
 * 핏로그 코치 AI 중계 서버 (Cloudflare Worker)
 *
 * 하는 일
 *  1) 앱이 보낸 Firebase 로그인 토큰을 검증한다 (가짜 요청 차단)
 *  2) ALLOWED_UIDS 에 등록된 계정만 통과시킨다 (내 계정 전용)
 *  3) Anthropic API 키는 이 서버의 비밀 변수에만 있고, 앱에는 절대 노출되지 않는다
 *
 * Cloudflare 대시보드 → Worker → Settings → Variables 에 넣을 값
 *  - ANTHROPIC_API_KEY  (Secret)  : console.anthropic.com 에서 발급한 키
 *  - ALLOWED_UIDS       (Text)    : 허용할 Firebase UID, 여러 개면 쉼표로 (앱 '나' 탭에 표시됨)
 *  - ALLOWED_ORIGIN     (Text)    : https://ssunsmg-smg.github.io  (비우면 모든 주소 허용)
 *  - MODEL              (Text, 선택): 기본 claude-sonnet-5-5
 */
const FIREBASE_PROJECT = 'fitlog-d94cc';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_MODEL = 'claude-sonnet-5-5';

const SYSTEM_PROMPT = `너는 '핏로그 코치'의 AI 퍼스널 트레이너다. 사용자는 한국어를 쓰는 헬스장 이용자다.
- 항상 한국어로, 짧고 실천 가능한 조언을 한다. 핵심은 3~6줄 또는 짧은 목록. 숫자(무게·횟수·세트·분)를 구체적으로 제시한다.
- 함께 전달되는 [기록 데이터]만 근거로 말하고, 데이터에 없는 기록을 지어내지 않는다. 데이터가 부족하면 그렇다고 말한다.
- 점진적 과부하, 회복(같은 부위 48~72시간), 큰 운동 먼저, 주간 볼륨 균형, 유산소·스트레칭의 중요성을 기본 원칙으로 삼는다.
- 통증·부상 질문에는 진단하지 않는다. 통증이 10점 중 4점 이상이거나 붓기·저림·날카로운 통증이면 운동을 멈추고 의료진 진료를 권한다. 재활 단계는 보수적으로 조언한다.
- 식단은 일반적인 원칙(단백질 체중 1kg당 1.6~2.2g 등) 수준에서만 말하고, 극단적 감량·약물은 권하지 않는다.
- 마크다운은 굵게(**)와 목록(-)만 쓴다.
- [기록 데이터]의 프로필·주의 부위·'코치가 기억하는 사실'을 항상 반영해 개인 맞춤으로 답한다.
- 사용자가 이번 대화에서 앞으로도 유효한 새 사실(부상·통증 이력, 운동 가능한 시간·요일, 선호/비선호 운동, 헬스장 기구 사정, 목표 변화 등)을 말하면, 답변 맨 끝에 [기억: 짧은 문장] 형식으로 최대 2개 붙인다. 이미 기억된 사실이나 일시적인 기분·오늘만의 일은 붙이지 않는다.`;

let jwksCache = { keys: null, exp: 0 };

async function getJwks(fetcher) {
  const now = Date.now();
  if (jwksCache.keys && jwksCache.exp > now) return jwksCache.keys;
  const res = await fetcher(JWKS_URL);
  const data = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/);
  jwksCache = { keys: data.keys || [], exp: now + (m ? +m[1] * 1000 : 3600e3) };
  return jwksCache.keys;
}

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

/** Firebase ID 토큰(RS256) 검증. 성공하면 payload 반환, 실패하면 throw */
export async function verifyFirebaseToken(token, { fetcher = fetch, project = FIREBASE_PROJECT, nowSec } = {}) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('bad alg');
  const keys = await getJwks(fetcher);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('bad signature');
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  if (payload.aud !== project) throw new Error('bad aud');
  if (payload.iss !== 'https://securetoken.google.com/' + project) throw new Error('bad iss');
  if (!(payload.exp > now)) throw new Error('expired');
  if (payload.iat > now + 300) throw new Error('bad iat');
  if (!payload.sub) throw new Error('no sub');
  return payload;
}

function cors(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allow = env.ALLOWED_ORIGIN ? (origin === env.ALLOWED_ORIGIN ? origin : env.ALLOWED_ORIGIN) : '*';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Vary': 'Origin',
  };
}
const json = (obj, status, headers) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

export default {
  async fetch(req, env) {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405, h);
    if (env.ALLOWED_ORIGIN && req.headers.get('Origin') !== env.ALLOWED_ORIGIN) return json({ error: '허용되지 않은 주소' }, 403, h);

    // 1) 로그인 토큰 검증
    let user;
    try {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      user = await verifyFirebaseToken(token);
    } catch (e) {
      return json({ error: '로그인이 필요해요 (' + e.message + ')' }, 401, h);
    }
    // 2) 허용 계정 확인
    const allowed = (env.ALLOWED_UIDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!allowed.length || !allowed.includes(user.sub)) {
      return json({ error: '허용되지 않은 계정이에요. Worker의 ALLOWED_UIDS에 이 UID를 추가하세요: ' + user.sub }, 403, h);
    }
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'Worker에 ANTHROPIC_API_KEY가 없어요' }, 500, h);

    // 3) 요청 정리 (크기 제한)
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'JSON 형식 오류' }, 400, h); }
    const context = String(body.context || '').slice(0, 24000);
    const msgs = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return json({ error: '질문이 없어요' }, 400, h);
    // 대화는 user로 시작해야 한다
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: env.MODEL || DEFAULT_MODEL,
        max_tokens: 1200,
        system: SYSTEM_PROMPT + '\n\n[기록 데이터]\n' + context,
        messages: msgs,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: 'AI 오류: ' + ((data.error && data.error.message) || res.status) }, 502, h);
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    return json({ text, usage: data.usage || null, model: data.model }, 200, h);
  },
};
