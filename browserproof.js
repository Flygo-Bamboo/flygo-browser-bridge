// KIỂM BẰNG CHỨNG CHO LỆNH TRÌNH DUYỆT (docs/browser-proof.md). Bản port gần nguyên văn của sdk/src/browserproof.ts cho extension:
// chỉ dùng WebCrypto, không import. Lượt agent ra lệnh phải chạy dưới chuỗi uỷ quyền của đúng CHỦ đang phục vụ
// (passkey → uỷ quyền v3 của khoá phiên → giấy khoá app → việc có ký) và đúng máy này (hoặc máy nguồn cùng chủ ký chuyển sang).
// KHÔNG kiểm params_sha256 / hạn của việc / chống phát lại: độ tươi lấy từ thu hồi daemon đẩy (auth_dead / owner_keys).
// Hàm mật mã chép từ sdk: session.ts (canonical, b64u), orgsession.ts (delegationChallenge, pairedChallenge, verifySessionSig),
// ledger.ts (importCose, derToRaw, verifyKeySig = webauthn/p256). Phải khớp từng byte để qua bộ vector chung.

const enc = new TextEncoder(), dec = new TextDecoder();
const subtle = () => crypto.subtle;

export const b64u = (b) => { const a = b instanceof Uint8Array ? b : new Uint8Array(b); let s = ''; for (const x of a) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); };
const sha256 = async (d) => new Uint8Array(await subtle().digest('SHA-256', typeof d === 'string' ? enc.encode(d) : d));
const eqBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** JSON chuẩn hoá: khoá sắp xếp, không khoảng trắng, bỏ trường undefined. Giống sdk/src/session.ts canonical. */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}

// ---- challenge uỷ quyền + ghép chứng chỉ (orgsession.ts)
const delegationChallenge = async (d) => b64u(await sha256(
  d.v === 3 ? `flygo-session/3\n${d.origin}\n${d.nonce}\n${d.spki}\n${d.iat}\n${d.exp}\n${d.device ?? ''}\n${d.via ?? ''}`
  : d.device ? `flygo-session/2\n${d.origin}\n${d.nonce}\n${d.spki}\n${d.iat}\n${d.exp}\n${d.device}`
  : `flygo-session/1\n${d.origin}\n${d.nonce}\n${d.spki}\n${d.iat}\n${d.exp}`));
const pairedChallenge = async (delegationCh, certCh) => b64u(await sha256(`flygo-login+client/1\n${delegationCh}\n${certCh}`));

/** Chữ ký khoá phiên / khoá máy: SPKI P-256, chữ ký r||s base64url, trên chuỗi msg. (orgsession.ts verifySessionSig) */
async function verifySessionSig(spki, msg, sig) {
  try {
    const k = await subtle().importKey('spki', unb64(spki), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unb64(sig), enc.encode(msg));
  } catch { return false; }
}

// ---- khoá sổ: webauthn (passkey) + p256 (khoá app) (ledger.ts)
function cborMap(buf) {
  let p = 0;
  const head = () => { const b = buf[p++], major = b >> 5, info = b & 31; let n = info;
    if (info === 24) n = buf[p++]; else if (info === 25) { n = (buf[p] << 8) | buf[p + 1]; p += 2; }
    else if (info === 26) { n = buf[p] * 2 ** 24 + ((buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]); p += 4; }
    else if (info > 23) throw new Error('cbor');
    return { major, n }; };
  const item = () => { const { major, n } = head();
    if (major === 0) return n; if (major === 1) return -1 - n;
    if (major === 2 || major === 3) { const v = buf.subarray(p, p + n); p += n; return v; }
    throw new Error('cbor'); };
  const { major, n } = head(); if (major !== 5) throw new Error('cbor');
  const m = new Map(); for (let i = 0; i < n; i++) { const k = item(); m.set(k, item()); } return m;
}
async function importCose(cose) {
  const m = cborMap(unb64(cose)), kty = m.get(1);
  if (kty === 2 && m.get(-1) === 1) return { alg: 'ES256', key: await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']) };
  if (kty === 1 && m.get(-1) === 6) return { alg: 'EdDSA', key: await subtle().importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: b64u(m.get(-2)) }, { name: 'Ed25519' }, false, ['verify']) };
  if (kty === 3) return { alg: 'RS256', key: await subtle().importKey('jwk', { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']) };
  throw new Error('kiểu khoá passkey chưa hỗ trợ');
}
/** Chữ ký ECDSA DER (WebAuthn) → r||s 64 byte. */
function derToRaw(der) {
  let p = 0; if (der[p++] !== 0x30) return null;
  let len = der[p++]; if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = (len << 8) | der[p++]; }
  const out = new Uint8Array(64);
  for (let i = 0; i < 2; i++) {
    if (der[p++] !== 0x02) return null; const n = der[p++]; let v = der.subarray(p, p + n); p += n;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) return null; out.set(v, i * 32 + (32 - v.length));
  }
  return out;
}
const goodB64 = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9+/_=-]+$/.test(s);
const P256_PREFIX = 'flygo-ledger/v1\n';
const uniq = (a) => [...new Set(a)].sort();
const foreignRp = (k, domain) => !!k?.rp_id && k.rp_id !== domain;
const keyCtx = (k, ctx) => { if (!k.rp_id) return ctx; const own = k.origins?.length ? [...k.origins] : ['https://' + k.rp_id]; return { rpId: k.rp_id, origins: k.rp_id === ctx.rpId ? uniq([...own, ...ctx.origins]) : own }; };

async function webauthnVerify(k, s, hash, ctx) {
  if (!goodB64(s.authenticatorData, 2000) || !goodB64(s.clientDataJSON, 4000) || !goodB64(s.signature, 1200)) return false;
  let ad, raw, client;
  try { ad = unb64(s.authenticatorData); raw = unb64(s.clientDataJSON); client = JSON.parse(dec.decode(raw)); } catch { return false; }
  if (ad.length < 37 || client?.type !== 'webauthn.get' || client.challenge !== hash) return false;
  if (typeof client.origin !== 'string' || !ctx.origins.includes(client.origin)) return false;
  if (!eqBytes(ad.subarray(0, 32), await sha256(ctx.rpId))) return false;
  if ((ad[32] & 0x05) !== 0x05) return false;                                   // cờ UP (1) + UV (4)
  try {
    const { key, alg } = await importCose(k.public_key), data = new Uint8Array([...ad, ...(await sha256(raw))]), sig = unb64(s.signature);
    if (alg === 'ES256') { const r = derToRaw(sig); return !!r && (await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, key, r, data)); }
    if (alg === 'EdDSA') return await subtle().verify({ name: 'Ed25519' }, key, sig, data);
    return await subtle().verify({ name: 'RSASSA-PKCS1-v1_5' }, key, sig, data);
  } catch { return false; }
}
async function p256Verify(k, s, hash) {
  if (!goodB64(s.sig, 200)) return false;
  try {
    const key = await subtle().importKey('spki', unb64(k.public_key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(s.sig), enc.encode(P256_PREFIX + hash));
  } catch { return false; }
}
/** Kiểm chữ ký một khoá sổ (không nhận ký gộp — browserproof từ chối assertion gộp trước khi gọi). */
async function verifyKeySig(k, s, hash, ctx0) {
  if (foreignRp(k, ctx0.rpId)) return false;                                    // passkey rp_id lạ: không dùng
  const ctx = keyCtx(k, ctx0);
  if (k.type === 'webauthn') return await webauthnVerify(k, s, hash, ctx).catch(() => false);
  if (k.type === 'p256') return await p256Verify(k, s, hash).catch(() => false);
  return false;
}

const APPKEY_PREFIX = 'flygo-appkey/1\n', HANDOFF_PREFIX = 'flygo-handoff/1\n';
async function jwkSig(jwk, msg, sig) {
  try {
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') return false;
    const k = await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unb64(sig), enc.encode(msg));
  } catch { return false; }
}

/**
 * Kiểm bằng chứng của một lệnh browser. v = OwnerView {org, domain, machine, owner:{sub,keys}, machines:[{id,spki}]}.
 * p = {task:{c,sig,appkey:{del,doc,dsig}}, handoff?:{h,hsig}}. revoked = {spki?:Set, keys?:Set}.
 * Trả true = chạy được; chuỗi = lý do từ chối.
 */
export async function verifyBrowserProof(v, p, revoked = {}) {
  const t = p?.task, del = t?.appkey?.del, doc = t?.appkey?.doc, c = t?.c;
  if (!t || !del || !doc || !c) return 'malformed';
  // 1) uỷ quyền v3 do passkey (hoặc khoá app Bamboo) của CHỦ ký
  if (del.v !== 3 || typeof del.spki !== 'string' || typeof del.key !== 'string' || !del.device || del.origin !== 'https://' + v.domain) return 'bad_delegation';
  const k = v.owner.keys.find((x) => x.id === del.key); if (!k) return 'not_owner_key';
  if (revoked.keys?.has(del.key) || revoked.spki?.has(del.spki)) return 'revoked';
  const a = del.assertion; if (!a || a.key !== del.key || a.type !== undefined || a.ids !== undefined) return 'bad_delegation';
  const dch = await delegationChallenge(del);
  // origins = ['https://'+domain] + các origin tổ chức bảo lãnh (vd "android:apk-key-hash:…" cho passkey app Android) từ /owner snapshot.
  // Chỉ nới client.origin TRONG clientDataJSON (webauthnVerify dòng ~83); del.origin ở trên vẫn buộc 'https://'+domain.
  const allow = ['https://' + v.domain, ...(Array.isArray(v.origins) ? v.origins : [])];
  if (!(await verifyKeySig(k, a, del.pair ? await pairedChallenge(dch, del.pair) : dch, { rpId: v.domain, origins: allow }))) return 'bad_delegation';
  // 2) giấy khoá app do khoá phiên ký
  if (doc.typ !== 'flygo-appkey' || doc.v !== 1 || doc.org !== v.org || doc.sub !== v.owner.sub || !Number.isInteger(doc.iat) || !Number.isInteger(doc.exp)) return 'bad_appkey';
  if (!(await verifySessionSig(del.spki, APPKEY_PREFIX + canonical(doc), String(t.appkey.dsig ?? '')))) return 'bad_appkey';
  // 3) việc do khoá app ký, của chủ, trong hạn giấy
  if (c.typ !== 'flygo-task' || c.v !== 1 || c.org !== v.org || c.sub !== v.owner.sub || c.to_app !== 'vn.flygo.agent' || !Number.isInteger(c.iat)) return 'bad_task';
  if (doc.iat > c.iat + 30 || c.iat - 30 > doc.exp + 60) return 'bad_task';
  if (!(await jwkSig(doc.pub, canonical(c), String(t.sig ?? '')))) return 'bad_task';
  // 4) đúng máy này — hoặc máy nguồn (cùng chủ) ký chuyển việc sang
  if (!p.handoff) return c.to === v.machine ? true : 'wrong_target';
  const h = p.handoff.h;
  if (!h || h.typ !== 'flygo-handoff' || h.v !== 1 || h.task !== c.id || h.org !== c.org || h.to !== v.machine) return 'bad_handoff';
  // Chuyển tiếp nhiều chặng (daemon agent.handoff): máy nguồn là c.to hoặc một máy trong c.targets, máy đích phải trong c.targets.
  const tg = Array.isArray(c.targets) ? c.targets : [];
  if (!tg.includes(h.to) || (h.from !== c.to && !tg.includes(h.from))) return 'bad_handoff';
  const src = v.machines.find((m) => m.id === h.from); if (!src || src.id === v.machine) return 'bad_handoff';
  if (!(await verifySessionSig(src.spki, HANDOFF_PREFIX + canonical(h), String(p.handoff.hsig ?? '')))) return 'bad_handoff';
  return true;
}
