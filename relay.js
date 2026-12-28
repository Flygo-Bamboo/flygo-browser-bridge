// Control-plane /relay/vn.flygo.ai (stage 1, spec browser-direct-assistant §9): phần THUẦN, test được.
// - openCheck: khi app xin mở kênh, kiểm member đang phục vụ + =c.sub, chuỗi proof về khoá của member, đúng máy (target rule).
// - encodeData/decodeData: frame dữ liệu nhị phân = 16 byte stream id (ch là b64url của nó) + UTF-8 JSON của 1 ExtensionLink frame.
// Daemon chỉ tải byte; register + challenge nằm ở apprelay.js. enc:'none' v1 (bỏ E2E, tin app).
import { verifyBrowserProof } from './browserproof.js';
import { liveKeysFor } from './ownermodel.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const unb64u = (s) => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const b64u = (a) => { let s = ''; for (const x of a) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };

// Lý do từ verifyBrowserProof -> mã close của open.
const PROOF_CODE = { revoked: 'auth_dead', wrong_target: 'wrong_target', bad_handoff: 'bad_handoff' };
export const proofToCode = (r) => PROOF_CODE[r] || 'bad_proof';

/** Kiểm frame {t:'open', ch, enc, scope, machine, member, proof}. ctx = {served:Set<sub>, model (parseSnapshot), revoked?}.
 *  Trả {ok:true} hoặc {code}. code ∈ bad_enc|member_not_allowed|bad_proof|wrong_target|bad_handoff|auth_dead. */
export async function openCheck(open, ctx) {
  if (open?.enc && open.enc !== 'none') return { code: 'bad_enc' };          // stage 1 chỉ 'none'
  const member = open?.member;
  if (!member || !ctx.served?.has(member)) return { code: 'member_not_allowed' };
  const model = ctx.model;
  if (!model?.machine?.id) return { code: 'bad_proof' };
  const v = {
    org: model.org, domain: model.domain, machine: String(open.machine || ''),  // máy mà agent nhắm tới (từ định danh daemon ký), KHÔNG phải máy của trình duyệt (#4)
    machines: (model.machines || []).map((m) => ({ id: m.id, spki: m.spki })),
    origins: model.origins || [],                                           // origin tổ chức bảo lãnh (Android passkey)
    owner: { sub: member, keys: liveKeysFor(model, member) },               // X = member đang phục vụ
  };
  const revoked = ctx.revoked || {
    keys: new Set((model.revoked?.keys || []).map((k) => (typeof k === 'string' ? k : k?.id)).filter(Boolean)),  // daemon gửi id khoá dạng chuỗi (#13)
    spki: new Set(model.revoked?.spki || []),
  };
  let r;
  try { r = await verifyBrowserProof(v, open.proof, revoked); } catch { return { code: 'bad_proof' }; }
  // verifyBrowserProof đã buộc c.sub === v.owner.sub === member, nên "member = c.sub" được bảo đảm.
  return r === true ? { ok: true } : { code: proofToCode(r) };
}

/** Frame dữ liệu: 16 byte id + UTF-8 JSON. ch = b64url(id). */
export function encodeData(ch, frame) {
  const id = unb64u(ch);
  const body = enc.encode(typeof frame === 'string' ? frame : JSON.stringify(frame));
  const out = new Uint8Array(16 + body.length);
  out.set(id.subarray(0, 16), 0);
  out.set(body, 16);
  return out;
}
/** Giải frame dữ liệu -> {ch, text (JSON thô), frame (đã parse hoặc null)}. */
export function decodeData(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u.length < 16) return null;
  const ch = b64u(u.subarray(0, 16));
  const text = dec.decode(u.subarray(16));
  let frame; try { frame = JSON.parse(text); } catch { return { ch, text, frame: null }; }
  return { ch, text, frame };
}
