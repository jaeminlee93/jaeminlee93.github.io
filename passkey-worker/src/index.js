import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";

// ===== 설정 =====
const RP_NAME = "이재민 소개 페이지";
// 화면 주소(Origin)별 RP ID. 패스키는 이 RP ID에 묶인다.
const RP_BY_ORIGIN = {
  "https://jaeminlee93.github.io": "jaeminlee93.github.io",
  "http://localhost:5500": "localhost",
};
const CHALLENGE_TTL_MS = 5 * 60 * 1000;      // 챌린지 5분 뒤 만료
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;  // 로그인 12시간 유지

// 비공개 항목(가상 데이터)은 소스 코드에 넣지 않는다.
// 공개 저장소에 올라가면 누구나 읽을 수 있기 때문이다.
// 항목은 저장소에 올리지 않는 seed-private.sql 로 DB에 직접 넣는다.

// ===== 공통 도우미 =====
function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
  if (RP_BY_ORIGIN[origin]) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(request) },
  });
}

function rpFor(request) {
  return RP_BY_ORIGIN[request.headers.get("Origin")] || null;
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function now() { return Date.now(); }

function cleanName(value, fallback) {
  const s = String(value ?? "").trim().slice(0, 30);
  return s || fallback;
}

function validUsername(u) {
  return /^[a-z0-9-]{3,20}$/.test(u);
}

function toB64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(str) {
  let s = str.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toB64url(new Uint8Array(digest));
}

// ===== 세션(로그인 토큰) =====
function bearerToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}

async function getUser(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  return await env.DB.prepare(
    "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
  ).bind(await sha256(token), now()).first();
}

async function createSession(env, userId) {
  const token = toB64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()).run();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, now() + SESSION_TTL_MS).run();
  return token; // 원래 토큰은 사용자에게만 주고, DB에는 해시만 남긴다
}

// ===== 챌린지 =====
async function saveChallenge(env, challenge, purpose, userId, username) {
  await env.DB.prepare("DELETE FROM challenges WHERE expires_at < ?").bind(now()).run();
  await env.DB.prepare(
    "INSERT INTO challenges (challenge, purpose, user_id, username, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(challenge, purpose, userId ?? null, username ?? null, now() + CHALLENGE_TTL_MS).run();
}

function challengeFromResponse(resp) {
  try {
    const clientData = JSON.parse(new TextDecoder().decode(fromB64url(resp.response.clientDataJSON)));
    return clientData.challenge || null;
  } catch {
    return null;
  }
}

// 챌린지를 꺼내면서 바로 지운다 → 같은 챌린지는 두 번 통과하지 못한다
async function consumeChallenge(env, challenge, purpose) {
  if (!challenge) return null;
  const row = await env.DB.prepare(
    "DELETE FROM challenges WHERE challenge = ? AND purpose = ? RETURNING *"
  ).bind(challenge, purpose).first();
  if (!row || row.expires_at < now()) return null;
  return row;
}

// ===== 등록 =====
async function registerOptions(request, env) {
  const rpID = rpFor(request);
  if (!rpID) return json(request, 403, { error: "origin_not_allowed" });
  const body = await readJson(request);
  const me = await getUser(request, env);

  let userId = null;
  let username;
  if (me) {
    // 로그인한 상태: 내 계정에 패스키 추가 (요청 본문의 이름은 무시)
    userId = me.id;
    username = me.username;
  } else {
    // 로그인 안 한 상태: 새 계정 만들기만 가능
    username = String(body.username || "").trim().toLowerCase();
    if (!validUsername(username)) return json(request, 400, { error: "invalid_username" });
    const exists = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
    if (exists) return json(request, 409, { error: "username_taken" });
  }

  const existing = userId
    ? (await env.DB.prepare("SELECT id, transports FROM credentials WHERE user_id = ?").bind(userId).all()).results
    : [];

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userName: username,
    userID: new TextEncoder().encode("user:" + username),
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: c.transports ? JSON.parse(c.transports) : undefined,
    })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });

  await saveChallenge(env, options.challenge, "register", userId, username);
  return json(request, 200, options);
}

async function registerVerify(request, env) {
  const rpID = rpFor(request);
  if (!rpID) return json(request, 403, { error: "origin_not_allowed" });
  const body = await readJson(request);
  const resp = body.response;
  if (!resp) return json(request, 400, { error: "missing_response" });

  const ch = await consumeChallenge(env, challengeFromResponse(resp), "register");
  if (!ch) return json(request, 400, { error: "challenge_invalid_or_used" });

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: resp,
      expectedChallenge: ch.challenge,
      expectedOrigin: request.headers.get("Origin"),
      expectedRPID: rpID,
      requireUserVerification: false,
    });
  } catch (e) {
    return json(request, 400, { error: "verification_failed", detail: String(e.message || e) });
  }
  if (!verification.verified) return json(request, 400, { error: "verification_failed" });

  const { credential } = verification.registrationInfo;
  let userId = ch.user_id;
  let token = null;

  if (!userId) {
    // 새 계정: 검증이 끝난 뒤에야 계정을 만든다 (중간 취소 시 아무것도 저장되지 않음)
    const created = await env.DB.prepare("INSERT INTO users (username) VALUES (?) RETURNING id")
      .bind(ch.username).first().catch(() => null);
    if (!created) return json(request, 409, { error: "username_taken" });
    userId = created.id;
    token = await createSession(env, userId);
  } else {
    // 기존 계정에 추가: 그 계정으로 로그인한 사람만 가능
    const me = await getUser(request, env);
    if (!me || me.id !== userId) return json(request, 401, { error: "unauthorized" });
  }

  // 서버에는 공개키와 자격 증명 ID만 저장한다 (개인키는 인증기 밖으로 나오지 않음)
  await env.DB.prepare(
    "INSERT INTO credentials (id, user_id, public_key, counter, transports, name) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(
    credential.id,
    userId,
    toB64url(credential.publicKey),
    credential.counter ?? 0,
    JSON.stringify(resp.response?.transports || credential.transports || []),
    cleanName(body.name, "패스키")
  ).run();

  return json(request, 200, { ok: true, username: ch.username, credentialId: credential.id, token });
}

async function cancelChallenge(request, env) {
  const body = await readJson(request);
  if (body.challenge) {
    await env.DB.prepare("DELETE FROM challenges WHERE challenge = ?").bind(String(body.challenge)).run();
  }
  return json(request, 200, { ok: true });
}

// ===== 로그인 =====
async function loginOptions(request, env) {
  const rpID = rpFor(request);
  if (!rpID) return json(request, 403, { error: "origin_not_allowed" });
  const body = await readJson(request);
  const username = String(body.username || "").trim().toLowerCase();

  const user = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
  const creds = user
    ? (await env.DB.prepare("SELECT id, transports FROM credentials WHERE user_id = ?").bind(user.id).all()).results
    : [];
  if (!user || creds.length === 0) return json(request, 404, { error: "no_passkey" });

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "preferred",
    allowCredentials: creds.map((c) => ({
      id: c.id,
      transports: c.transports ? JSON.parse(c.transports) : undefined,
    })),
  });

  await saveChallenge(env, options.challenge, "login", user.id, username);
  return json(request, 200, options);
}

async function loginVerify(request, env) {
  const rpID = rpFor(request);
  if (!rpID) return json(request, 403, { error: "origin_not_allowed" });
  const body = await readJson(request);
  const resp = body.response;
  if (!resp) return json(request, 400, { error: "missing_response" });

  const ch = await consumeChallenge(env, challengeFromResponse(resp), "login");
  if (!ch) return json(request, 400, { error: "challenge_invalid_or_used" });

  // 그 계정에 지금 등록되어 있는 패스키인지 확인 (삭제한 패스키는 여기서 걸림)
  const cred = await env.DB.prepare("SELECT * FROM credentials WHERE id = ? AND user_id = ?")
    .bind(String(resp.id || ""), ch.user_id).first();
  if (!cred) return json(request, 401, { error: "unknown_credential" });

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: resp,
      expectedChallenge: ch.challenge,
      expectedOrigin: request.headers.get("Origin"),
      expectedRPID: rpID,
      requireUserVerification: false,
      credential: {
        id: cred.id,
        publicKey: fromB64url(cred.public_key),
        counter: cred.counter,
        transports: cred.transports ? JSON.parse(cred.transports) : undefined,
      },
    });
  } catch (e) {
    return json(request, 401, { error: "signature_invalid", detail: String(e.message || e) });
  }
  if (!verification.verified) return json(request, 401, { error: "signature_invalid" });

  await env.DB.prepare("UPDATE credentials SET counter = ? WHERE id = ?")
    .bind(verification.authenticationInfo.newCounter, cred.id).run();

  const token = await createSession(env, ch.user_id);
  return json(request, 200, { ok: true, username: ch.username, token });
}

async function logout(request, env) {
  const token = bearerToken(request);
  const me = await getUser(request, env);
  if (!me) return json(request, 401, { error: "unauthorized" });
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json(request, 200, { ok: true });
}

// ===== 비공개 자료와 패스키 관리 (모두 로그인 필요) =====
async function getPrivate(request, env) {
  const me = await getUser(request, env);
  if (!me) return json(request, 401, { error: "unauthorized" });
  // 주소나 본문에 다른 계정을 적어도 무시하고, 로그인한 사람의 자료만 돌려준다
  const items = (await env.DB.prepare("SELECT id, title, body FROM private_items WHERE user_id = ? ORDER BY id")
    .bind(me.id).all()).results;
  return json(request, 200, { username: me.username, count: items.length, items });
}

// 항목 하나 조회: 내 항목이 아니면 404 (남의 항목이 있는지조차 알려주지 않음)
async function getItem(request, env, itemId) {
  const me = await getUser(request, env);
  if (!me) return json(request, 401, { error: "unauthorized" });
  const item = await env.DB.prepare("SELECT id, title, body FROM private_items WHERE id = ? AND user_id = ?")
    .bind(Number(itemId) || 0, me.id).first();
  if (!item) return json(request, 404, { error: "not_found" });
  return json(request, 200, { username: me.username, item });
}

async function listCredentials(request, env) {
  const me = await getUser(request, env);
  if (!me) return json(request, 401, { error: "unauthorized" });
  const list = (await env.DB.prepare("SELECT id, name, created_at FROM credentials WHERE user_id = ? ORDER BY created_at")
    .bind(me.id).all()).results;
  return json(request, 200, { username: me.username, count: list.length, credentials: list });
}

async function deleteCredential(request, env, credId) {
  const me = await getUser(request, env);
  if (!me) return json(request, 401, { error: "unauthorized" });
  const mine = await env.DB.prepare("SELECT id FROM credentials WHERE id = ? AND user_id = ?").bind(credId, me.id).first();
  if (!mine) return json(request, 404, { error: "not_found" });
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?").bind(me.id).first();
  if (n <= 1) return json(request, 409, { error: "last_passkey" }); // 마지막 패스키는 지우지 못하게 막는다
  await env.DB.prepare("DELETE FROM credentials WHERE id = ? AND user_id = ?").bind(credId, me.id).run();
  return json(request, 200, { ok: true, remaining: n - 1 });
}

// ===== 주소별로 나누기 =====
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    const path = new URL(request.url).pathname;
    const m = request.method;
    try {
      if (path === "/api/health" && m === "GET") return json(request, 200, { ok: true });
      if (path === "/api/register/options" && m === "POST") return await registerOptions(request, env);
      if (path === "/api/register/verify" && m === "POST") return await registerVerify(request, env);
      if (path === "/api/challenge/cancel" && m === "POST") return await cancelChallenge(request, env);
      if (path === "/api/login/options" && m === "POST") return await loginOptions(request, env);
      if (path === "/api/login/verify" && m === "POST") return await loginVerify(request, env);
      if (path === "/api/logout" && m === "POST") return await logout(request, env);
      if (path === "/api/private" && m === "GET") return await getPrivate(request, env);
      if (path.startsWith("/api/private/items/") && m === "GET") {
        return await getItem(request, env, path.slice("/api/private/items/".length));
      }
      if (path === "/api/credentials" && m === "GET") return await listCredentials(request, env);
      if (path.startsWith("/api/credentials/") && m === "DELETE") {
        return await deleteCredential(request, env, decodeURIComponent(path.slice("/api/credentials/".length)));
      }
      return json(request, 404, { error: "not_found" });
    } catch (e) {
      console.error(e);
      return json(request, 500, { error: "server_error" });
    }
  },
};
