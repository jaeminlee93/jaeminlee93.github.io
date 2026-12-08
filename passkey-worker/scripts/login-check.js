// 과제 8 로그인 검증 스크립트
// https://jaeminlee93.github.io 페이지의 개발자 도구 Console 에 붙여 넣어 실행한다.
// 패스키 인증 창이 두 번 뜬다. 토큰은 앞 4자리와 뒤 3자리만 보이게 가린다.
(async () => {
  const API = "https://intro-passkey.jaeminlee93.workers.dev";
  const USER = "demo-a";
  const rows = [];
  const mask = (t) => (t ? t.slice(0, 4) + "…" + t.slice(-3) : t);

  async function call(label, path, method, body, token) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(API + path, { method: method || "GET", headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    const shown = JSON.parse(JSON.stringify(data));
    if (shown.token) shown.token = mask(shown.token);
    rows.push({ 단계: label, 요청: (method || "GET") + " " + path, 상태: res.status, 응답: JSON.stringify(shown).slice(0, 140) });
    return { status: res.status, data };
  }

  async function getAssertion(label) {
    const o = await call(label + ": 챌린지 발급", "/api/login/options", "POST", { username: USER });
    const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o.data) });
    return { challenge: o.data.challenge, body: cred.toJSON() };
  }

  // 1) 서명을 일부러 바꿔서 보낸다 → 거절되어야 한다
  const first = await getAssertion("시도 1");
  const tampered = structuredClone(first.body);
  const sig = tampered.response.signature;
  tampered.response.signature = sig.slice(0, -2) + (sig.slice(-2) === "AA" ? "BB" : "AA");
  await call("시도 1: 서명을 바꾼 로그인 (거절되어야 함)", "/api/login/verify", "POST", { response: tampered });

  // 2) 정상 로그인 → 성공
  const second = await getAssertion("시도 2");
  const ok = await call("시도 2: 정상 로그인 (성공해야 함)", "/api/login/verify", "POST", { response: second.body });
  const token = ok.data.token;

  // 3) 방금 쓴 응답(이미 사용한 챌린지)을 그대로 다시 보낸다 → 거절
  await call("시도 3: 이미 쓴 챌린지 재사용 (거절되어야 함)", "/api/login/verify", "POST", { response: second.body });

  // 4) 내 비공개 자료
  await call("내 비공개 자료 조회", "/api/private", "GET", null, token);

  // 5) 주소에 다른 계정을 적어도 내 자료만 온다
  await call("주소에 demo-b를 적은 요청 (내 자료만 와야 함)", "/api/private?username=demo-b&user_id=2", "GET", null, token);

  // 6) 로그아웃 뒤 같은 토큰으로 다시 요청 → 거절
  await call("로그아웃", "/api/logout", "POST", null, token);
  await call("로그아웃한 토큰으로 다시 요청 (거절되어야 함)", "/api/private", "GET", null, token);

  console.table(rows);
  window.passkeyLoginRows = rows;
  console.log("전체 기록을 복사하려면 아래 줄을 입력하세요:  copy(JSON.stringify(passkeyLoginRows, null, 2))");
  console.log("로그인 챌린지 비교:", first.challenge, "/", second.challenge, first.challenge !== second.challenge ? "→ 서로 다름" : "→ 같음(문제)");
})();
