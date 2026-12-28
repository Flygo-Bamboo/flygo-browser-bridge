// CLIENT APPRELAY: extension khai "đang phục vụ người X" về app Trợ lý AI (vn.flygo.ai) qua daemon chuyển byte (ws /relay/vn.flygo.ai).
// Hợp đồng: handoff browser-direct-assistant §9 "Endpoints as built"; đối chiếu src/browsers.ts của nhánh assistant (regMessage/statementHash/browserId).
// Bản v1 KHÔNG mã hoá đầu cuối (Sếp 28/12: tạm tin app trợ lý) — enc:'none'. Chuỗi chữ ký của việc do extension kiểm (browserproof.js), app chỉ chuyển byte.
// Phần dưới là mã register THUẦN (khớp byte với assistant, test chéo bằng bx-reg-vector.json). Vòng kết nối ws + kênh dữ liệu thêm ở bước sau.
import { canonical, b64u } from './browserproof.js';

const enc = new TextEncoder();
const sha256 = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s));

export const REG_PREFIX = 'flygo-bx-reg/1\n', BX_APP = 'vn.flygo.ai';
/** press: mã ngẫu nhiên mỗi lần cấp/đổi quyền cho một người, 8–64 ký tự A-Z a-z 0-9 _ -. */
export const PRESS_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** Tối đa số người một trình duyệt phục vụ cùng lúc (khớp BX_LIMIT.members phía app). */
export const MEMBERS_MAX = 8;

/** Chuẩn hoá danh sách người phục vụ: chỉ {sub, press, until?} (bỏ until khi null/undefined, until là giây Unix nguyên),
 *  xếp TĂNG NGHIÊM NGẶT theo sub bằng so sánh `<` của JS (code-unit), KHÔNG localeCompare. canonical sẽ sắp khoá trong từng object. */
export const sortMembers = (ms) => [...(ms ?? [])]
  .map((m) => (m.until == null ? { sub: m.sub, press: m.press } : { sub: m.sub, press: m.press, until: m.until }))
  .sort((a, b) => (a.sub < b.sub ? -1 : a.sub > b.sub ? 1 : 0));

/** Mã trình duyệt = 16 ký tự đầu của b64url(sha256(CHUỖI ext_pub)). Băm CHUỖI b64url (không dấu =), KHÔNG băm byte DER đã giải mã. */
export const browserId = async (extPub) => b64u(await sha256(extPub)).slice(0, 16);
/** Băm lời khai daemon (cả object {c, sig}) để nhét vào thông điệp register. canonical bỏ undefined, sắp khoá, UTF-8. */
export const statementHash = async (st) => b64u(await sha256(canonical(st ?? null)));
/** Thông điệp mà khoá extension ký khi khai. members = [{sub,press,until?}] (đã/được xếp theo sub). */
export const regMessage = async (x) => REG_PREFIX + canonical({
  org: x.org, app: BX_APP, nonce: x.nonce, ext_pub: x.ext_pub, members: sortMembers(x.members), statement_sha256: await statementHash(x.statement),
});
/** Ký register bằng khoá riêng extension (ECDSA P-256 SHA-256, r||s = ieee-p1363, base64url). */
export const signReg = async (priv, msg) => b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, enc.encode(msg))));

/** Dựng khung {t:'register', ...} để gửi về app (sau khi nhận {t:'challenge', nonce}). info: {org, nonce, ext_pub, members, statement, name, engine, os, version}. */
export async function registerFrame(priv, info) {
  const members = sortMembers(info.members);
  const sig = await signReg(priv, await regMessage({ ...info, members }));
  return { t: 'register', v: 1, ext_pub: info.ext_pub, name: info.name, engine: info.engine, os: info.os, version: info.version, members, statement: info.statement, sig };
}
