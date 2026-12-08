// 과제 8 교차 차단 검증 스크립트 (demo-a ↔ demo-b)
// https://jaeminlee93.github.io 페이지의 Console 에 붙여 넣어 실행한다.
// 패스키 인증 창이 두 번 뜬다: 첫 번째는 demo-a, 두 번째는 demo-b.
(async () => {
  const API = "https://intro-passkey.jaeminlee93.workers.dev";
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

  async function login(username) {
    const o = await call(username + " 로그인: 챌린지 발급", "/api/login/options", "POST", { username });
    const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o.data) });
    const v = await call(username + " 로그인", "/api/login/verify", "POST", { response: cred.toJSON() });
    return v.data.token;
  }

  async function counts(label, token) {
    const p = await call(label + ": 비공개 항목", "/api/private", "GET", null, token);
    const c = await call(label + ": 패스키 목록", "/api/credentials", "GET", null, token);
    return { items: p.data.items || [], creds: c.data.credentials || [] };
  }

  const tokenA = await login("demo-a");
  const tokenB = await login("demo-b");

  const beforeA = await counts("거절 전 demo-a", tokenA);
  const beforeB = await counts("거절 전 demo-b", tokenB);

  // A → B
  await call("demo-a 토큰으로 demo-b 항목 읽기 (거절)", "/api/private/items/" + beforeB.items[0].id, "GET", null, tokenA);
  await call("demo-a 토큰으로 demo-b 패스키 삭제 (거절)", "/api/credentials/" + encodeURIComponent(beforeB.creds[0].id), "DELETE", null, tokenA);
  // B → A
  await call("demo-b 토큰으로 demo-a 항목 읽기 (거절)", "/api/private/items/" + beforeA.items[0].id, "GET", null, tokenB);
  await call("demo-b 토큰으로 demo-a 패스키 삭제 (거절)", "/api/credentials/" + encodeURIComponent(beforeA.creds[0].id), "DELETE", null, tokenB);
  // 비교용: 내 항목은 읽힌다
  await call("demo-a 토큰으로 내 항목 읽기 (성공)", "/api/private/items/" + beforeA.items[0].id, "GET", null, tokenA);

  const afterA = await counts("거절 후 demo-a", tokenA);
  const afterB = await counts("거절 후 demo-b", tokenB);

  await call("demo-a 로그아웃", "/api/logout", "POST", null, tokenA);
  await call("demo-b 로그아웃", "/api/logout", "POST", null, tokenB);

  console.table(rows);
  console.table([
    { 계정: "demo-a", "항목 수(전)": beforeA.items.length, "항목 수(후)": afterA.items.length, "패스키 수(전)": beforeA.creds.length, "패스키 수(후)": afterA.creds.length },
    { 계정: "demo-b", "항목 수(전)": beforeB.items.length, "항목 수(후)": afterB.items.length, "패스키 수(전)": beforeB.creds.length, "패스키 수(후)": afterB.creds.length },
  ]);
  window.passkeyCrossRows = rows;
  console.log("전체 기록을 복사하려면 아래 줄을 입력하세요:  copy(JSON.stringify(passkeyCrossRows, null, 2))");
})();
