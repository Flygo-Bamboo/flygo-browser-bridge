import { test, expect } from 'bun:test';
import { GrantBook, resolveMember, clampHours, GRANT_MAX_HOURS, GRANT_DEFAULT_HOURS } from '../grants.js';

let n = 0;
const mk = () => `press-${String(++n).padStart(4, '0')}`;
const fresh = (owner = 'u-ba') => { n = 0; return new GrantBook(owner, mk); };
const subs = (b, now) => b.declare(now).map((m) => m.sub);

test('clampHours: mặc định 4, tối đa 24, giá trị lỗi → 4', () => {
  expect(clampHours(2)).toBe(2);
  expect(clampHours(100)).toBe(GRANT_MAX_HOURS);
  expect(clampHours(0)).toBe(GRANT_DEFAULT_HOURS);
  expect(clampHours('x')).toBe(GRANT_DEFAULT_HOURS);
  expect(clampHours(-5)).toBe(GRANT_DEFAULT_HOURS);
});

test('chủ luôn trong declare, không hạn (bỏ until)', () => {
  const b = fresh('u-ba');
  const d = b.declare(1000);
  expect(d).toEqual([{ sub: 'u-ba', press: 'press-0001' }]);
});

test('add: cấp người mới có until (giây Unix), xếp theo sub', () => {
  const b = fresh('u-ba');
  const now = 1_000_000_000_000;
  b.add('u-minh', 4, now);
  const d = b.declare(now);
  expect(d.map((m) => m.sub)).toEqual(['u-ba', 'u-minh']);
  const minh = d.find((m) => m.sub === 'u-minh');
  expect(minh.until).toBe(Math.floor((now + 4 * 3600_000) / 1000));
  expect(minh.press).toBe('press-0002');
});

test('add lại người đang phục vụ: GIỮ press, chỉ đổi until', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  const a1 = b.add('u-minh', 2, now);
  const a2 = b.add('u-minh', 8, now + 1000);
  expect(a2.press).toBe(a1.press);                       // giữ press → không đứt luồng
  expect(a2.until).toBe(now + 1000 + 8 * 3600_000);
});

test('disconnect rồi add lại: press MỚI', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  const a1 = b.add('u-minh', 2, now);
  b.disconnect('u-minh');
  expect(subs(b, now)).toEqual(['u-ba']);                // off → không khai nữa
  const a2 = b.add('u-minh', 2, now);
  expect(a2.press).not.toBe(a1.press);                   // bật lại = press mới
  expect(subs(b, now)).toEqual(['u-ba', 'u-minh']);
});

test('hạn tối đa 24h bị kẹp trong add', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  const m = b.add('u-minh', 999, now);
  expect(m.until).toBe(now + GRANT_MAX_HOURS * 3600_000);
});

test('hết hạn thì tự rụng khỏi declare', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.add('u-minh', 1, now);                               // hết sau 1h
  expect(subs(b, now + 30 * 60_000)).toContain('u-minh');
  expect(subs(b, now + 2 * 3600_000)).toEqual(['u-ba']);
});

test('remove: gỡ người được cấp, KHÔNG gỡ được chủ', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.add('u-minh', 4, now);
  expect(b.remove('u-minh')).toEqual({ sub: 'u-minh' });
  expect(subs(b, now)).toEqual(['u-ba']);
  expect(b.remove('u-ba')).toBeNull();                   // chủ không gỡ bằng remove
  expect(subs(b, now)).toEqual(['u-ba']);
});

test('chủ tự disconnect rồi reenable chính mình', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.disconnect('u-ba');
  expect(b.ownerOff()).toBe(true);
  expect(subs(b, now)).toEqual([]);                      // không phục vụ ai, kể cả chủ
  const m = b.reenable('u-ba', null, now);
  expect(m.until).toBe(0);                               // chủ không hạn
  expect(b.ownerOff()).toBe(false);
  expect(subs(b, now)).toEqual(['u-ba']);
});

test('syncEnabled: loại người đã rời/khoá khỏi org', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.add('u-minh', 4, now); b.add('u-lan', 4, now);
  const dropped = b.syncEnabled(['u-ba', 'u-minh']);     // u-lan rời org
  expect(dropped).toEqual(['u-lan']);
  expect(subs(b, now)).toEqual(['u-ba', 'u-minh']);
});

test('dropDead: thu hồi theo auth_dead đúng người', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.add('u-minh', 4, now);
  expect(b.dropDead('u-minh')).toBe(true);
  expect(subs(b, now)).toEqual(['u-ba']);
});

test('grantsView: liệt kê người được cấp (không gồm chủ), đánh dấu disconnected', () => {
  const b = fresh('u-ba'); const now = 1_000_000_000_000;
  b.add('u-minh', 4, now);
  b.add('u-lan', 4, now); b.disconnect('u-lan');
  const v = b.grantsView(now);
  expect(v.find((x) => x.sub === 'u-minh').disconnected).toBe(false);
  expect(v.find((x) => x.sub === 'u-lan').disconnected).toBe(true);
  expect(v.some((x) => x.sub === 'u-ba')).toBe(false);
});

test('resolveMember: sub chính xác, tên duy nhất, trùng tên → ambiguous, không có → none', () => {
  const en = [
    { sub: 'u-minh', name: 'Minh', email: 'minh@flygo.vn' },
    { sub: 'u-minh2', name: 'Minh', email: 'minh2@flygo.vn' },
    { sub: 'u-lan', name: 'Lan', email: 'lan@flygo.vn' },
  ];
  expect(resolveMember('u-lan', en)).toEqual({ sub: 'u-lan' });
  expect(resolveMember('lan@flygo.vn', en)).toEqual({ sub: 'u-lan' });
  expect(resolveMember('LAN', en)).toEqual({ sub: 'u-lan' });
  expect(resolveMember('Minh', en).ambiguous).toBe(true);
  expect(resolveMember('Minh', en).candidates.length).toBe(2);
  expect(resolveMember('ai-do', en)).toEqual({ none: true });
});

test('add: trần 8 (chủ + 7) — người thứ 8 ngoài chủ bị từ chối limit, gia hạn người cũ vẫn được', () => {
  const b = new GrantBook('u-ba', () => 'press-xyz-123456');
  for (let i = 1; i <= 7; i++) expect(b.add('u-' + i, 4).error).toBeUndefined();   // chủ + 7 = 8
  expect(b.declare().length).toBe(8);
  expect(b.add('u-8', 4)).toEqual({ error: 'limit' });                              // người thứ 8 ngoài chủ → vượt trần
  expect(b.add('u-3', 8).error).toBeUndefined();                                    // gia hạn người đang phục vụ: không tính thêm
  expect(b.declare().length).toBe(8);
});

test('reenable cũng kiểm trần 8 (chủ + 7); chủ bật lại luôn được; declare không bao giờ >8', () => {
  const b = new GrantBook('u-ba', () => 'p');
  for (let i = 1; i <= 7; i++) b.add('u-' + i, 4);   // chủ + 7 = 8
  b.disconnect('u-1');                                // u-1 off → còn 7 phục vụ
  b.add('u-8', 4);                                    // đủ 8 lại
  expect(b.reenable('u-1', 4)).toEqual({ error: 'limit' });   // bật lại u-1 → 9 → từ chối
  expect(b.declare().length).toBe(8);
  b.disconnect('u-ba');
  expect(b.reenable('u-ba').error).toBeUndefined();   // chủ bật lại không bị trần
  expect(b.declare().some((m) => m.sub === 'u-ba')).toBe(true);
});
