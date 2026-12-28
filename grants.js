// QUẢN LÝ TẬP NGƯỜI ĐƯỢC PHỤC VỤ của MỘT tổ chức (cấp quyền tạm, Sếp 28/12). Cục bộ trong extension, giữ trong bộ nhớ SW
// (reset khi service worker khởi động lại — grant tạm, không bền; đúng ý "đóng mở lại trình duyệt là hết"). Không ghi daemon/ledger.
// Chủ (ownerSub) luôn được phục vụ, TRỪ khi chính chủ tự bấm Ngắt (off) — khi đó phải bật lại. Người được cấp dùng được tới `until`.
// Gác: chỉ CHỦ mới cấp/thu/bật lại (gọi từ background sau khi đã kiểm sub của luồng = chủ); chỉ cấp cho thành viên ĐANG BẬT của org.
import { sortMembers } from './apprelay.js';

export const GRANT_DEFAULT_HOURS = 4, GRANT_MAX_HOURS = 24;

/** press ngẫu nhiên 24 ký tự base64url (nằm trong 8–64 ký tự A-Z a-z 0-9 _ - của giao thức). */
const randPress = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
/** Kẹp số giờ cấp: mặc định 4, tối đa 24; giá trị lỗi → mặc định. */
export const clampHours = (h) => {
  const n = Number(h);
  return !Number.isFinite(n) || n <= 0 ? GRANT_DEFAULT_HOURS : Math.min(n, GRANT_MAX_HOURS);
};

/** Tìm người theo sub (khớp chính xác) hoặc tên/email (không phân biệt hoa thường). enabled = [{sub,name,email?}].
 *  Trả {sub} | {ambiguous, candidates:[{sub,name}]} | {none}. Không đoán khi trùng tên. */
export function resolveMember(query, enabled) {
  const q = String(query ?? '').trim();
  if (!q) return { none: true };
  const bySub = enabled.find((m) => m.sub === q);
  if (bySub) return { sub: bySub.sub };
  const lc = q.toLowerCase();
  const hits = enabled.filter((m) => [m.name, m.email, m.sub].some((v) => String(v ?? '').toLowerCase() === lc));
  if (hits.length === 1) return { sub: hits[0].sub };
  if (hits.length > 1) return { ambiguous: true, candidates: hits.map((m) => ({ sub: m.sub, name: m.name })) };
  return { none: true };
}

/** Sổ cấp quyền cho một org. mkPress tiêm được để test. */
export class GrantBook {
  constructor(ownerSub, mkPress = randPress) {
    this.owner = ownerSub || '';
    this.mk = mkPress;
    this.served = new Map();              // sub -> { sub, press, until, source }  (until=0 = không hạn, chỉ của chủ)
    this.off = new Set();                 // sub đã tự bấm Ngắt — không phục vụ tới khi bật lại (press mới)
    if (this.owner) this.served.set(this.owner, { sub: this.owner, press: this.mk(), until: 0, source: 'owner' });
  }

  /** Người đang phục vụ (bỏ off + hết hạn), xếp theo sub cho register: [{sub,press,until?}]. */
  declare(now = Date.now()) {
    this.#expire(now);
    const out = [];
    for (const m of this.served.values()) {
      if (this.off.has(m.sub)) continue;
      out.push(m.until ? { sub: m.sub, press: m.press, until: Math.floor(m.until / 1000) } : { sub: m.sub, press: m.press });
    }
    let res = sortMembers(out);
    if (res.length > 8) {                       // chốt cuối: KHÔNG BAO GIỜ khai quá 8 (app từ chối cả register), chủ LUÔN có mặt
      const owner = res.find((m) => m.sub === this.owner);
      const others = res.filter((m) => m.sub !== this.owner).slice(0, owner ? 7 : 8);
      res = sortMembers(owner ? [owner, ...others] : others);
    }
    return res;
  }

  /** Cấp / gia hạn cho một người (đã được kiểm là thành viên đang bật + lệnh từ chủ). hours kẹp ≤24.
   *  Đang phục vụ (không off) → GIỮ press, chỉ đổi until. Người mới / đã off → press MỚI (xoá off). */
  add(sub, hours, now = Date.now()) {
    const until = now + clampHours(hours) * 3600_000;
    const cur = this.served.get(sub);
    if (cur && !this.off.has(sub)) { cur.until = until; return { ...cur }; }   // đang phục vụ → chỉ gia hạn, không tăng số
    if (this.declare(now).length >= 8) return { error: 'limit' };              // trần 8 (chủ + tối đa 7 người) — app từ chối >8 (F)
    this.off.delete(sub);
    const m = { sub, press: this.mk(), until, source: sub === this.owner ? 'owner' : 'grant' };
    this.served.set(sub, m);
    return { ...m };
  }

  /** Thu quyền một người được cấp (không phải chủ). Trả {sub} đã gỡ hoặc null. */
  remove(sub) {
    if (sub === this.owner) return null;            // chủ không tự gỡ mình bằng remove; dùng disconnect
    if (!this.served.has(sub) && !this.off.has(sub)) return null;
    this.served.delete(sub); this.off.delete(sub);
    return { sub };
  }

  /** Người (kể cả chủ) tự bấm Ngắt: thôi phục vụ tới khi bật lại; cấp lại cần press mới. */
  disconnect(sub) {
    if (!this.served.has(sub)) return false;
    this.served.delete(sub); this.off.add(sub);
    return true;
  }

  /** Bật lại phục vụ cho một người đã Ngắt (chủ bật lại chính mình, hoặc cấp lại người được cấp). press mới. */
  reenable(sub, hours, now = Date.now()) {
    if (sub !== this.owner && !this.served.has(sub) && this.declare(now).length >= 8) return { error: 'limit' };   // Bật lại cũng kiểm trần 8 (chủ + 7)
    this.off.delete(sub);
    const until = sub === this.owner ? 0 : now + clampHours(hours) * 3600_000;
    const m = { sub, press: this.mk(), until, source: sub === this.owner ? 'owner' : 'grant' };
    this.served.set(sub, m);
    return { ...m };
  }

  /** Đồng bộ theo danh sách thành viên đang bật (snapshot /owner mới): loại người đã rời/ bị khoá. Trả các sub bị loại. */
  syncEnabled(enabledSubs) {
    const keep = new Set(enabledSubs);
    const dropped = [];
    for (const sub of [...this.served.keys(), ...this.off]) {
      if (!keep.has(sub)) { this.served.delete(sub); this.off.delete(sub); if (!dropped.includes(sub)) dropped.push(sub); }
    }
    return dropped;
  }

  /** Thu hồi theo auth_dead (đúng người đó): như disconnect nhưng không giữ off (họ mất khoá). */
  dropDead(sub) { const had = this.served.delete(sub); this.off.delete(sub); return had; }

  /** Danh sách để hiện popup: [{sub, until, source, disconnected}] (không gồm chủ ở mục "đang cấp"). */
  grantsView(now = Date.now()) {
    this.#expire(now);
    const out = [];
    for (const m of this.served.values()) if (m.source !== 'owner') out.push({ sub: m.sub, until: m.until ? Math.floor(m.until / 1000) : null, disconnected: false });
    for (const sub of this.off) if (sub !== this.owner) out.push({ sub, until: null, disconnected: true });
    return out;
  }

  /** Chủ có đang tự Ngắt (phải bật lại) không. */
  ownerOff() { return this.off.has(this.owner); }
  isOwner(sub) { return !!sub && sub === this.owner; }

  #expire(now) {
    for (const [sub, m] of this.served) if (m.until && m.until <= now) this.served.delete(sub);
  }
}
