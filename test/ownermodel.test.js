import { test, expect } from 'bun:test';
import { parseSnapshot, ownerView, liveKeysFor, OWNER_SOFT_ERRORS, OWNER_ERRORS } from '../ownermodel.js';

const SNAP = {
  t: 'snapshot', org: 'online.organization.flygo.vn', domain: 'online.organization.flygo.vn',
  machine: { id: 'MCH1', spki: 'spki-b64' },
  owner: { sub: 'u-ba', name: 'Ba', email: 'ba@flygo.vn', keys: [{ kty: 'p256', x: 'OWNERKEY' }] },
  members: [
    { sub: 'u-minh', name: 'Minh', email: 'minh@flygo.vn', keys: [{ kty: 'p256', x: 'MINH' }] },
    { sub: 'u-ba', name: 'Ba (dup)', keys: [] },                 // chủ lọt vào members → phải loại
  ],
  machines: [{ id: 'MCH1', spki: 'spki-b64', owner: 'u-ba' }],
  revoked: { keys: [{ kty: 'p256', x: 'MINH' }], machines: [] },
  statement: { c: { v: 1, typ: 'flygo-browser', org: 'online.organization.flygo.vn' }, sig: 'SIG' },
  at: 1_700_000_000_000,
};

test('parseSnapshot: chuẩn hoá chủ + thành viên (loại chủ khỏi members)', () => {
  const m = parseSnapshot(SNAP);
  expect(m.owner).toEqual({ sub: 'u-ba', name: 'Ba', email: 'ba@flygo.vn', keys: [{ kty: 'p256', x: 'OWNERKEY' }] });
  expect(m.members.map((x) => x.sub)).toEqual(['u-minh']);        // u-ba (dup) bị loại
  expect(m.machine).toEqual({ id: 'MCH1', spki: 'spki-b64' });
  expect(m.statement.sig).toBe('SIG');
  expect(m.at).toBe(1_700_000_000_000);
});

test('parseSnapshot: thiếu field → mặc định an toàn', () => {
  const m = parseSnapshot({ t: 'snapshot', org: 'x' });
  expect(m.owner).toBeNull();
  expect(m.members).toEqual([]);
  expect(m.machine).toBeNull();
  expect(m.revoked).toEqual({ keys: [], machines: [] });
  expect(m.at).toBeGreaterThan(0);
});

test('parseSnapshot: member không sub bị loại; tên mặc định = sub', () => {
  const m = parseSnapshot({ org: 'x', owner: { sub: 'o' }, members: [{ name: 'khong-sub' }, { sub: 'u2' }] });
  expect(m.members.map((x) => x.sub)).toEqual(['u2']);
  expect(m.members[0].name).toBe('u2');
  expect(m.owner.name).toBe('o');
});

test('ownerView: gọt khoá, ownerIsMe luôn true', () => {
  const v = ownerView(parseSnapshot(SNAP));
  expect(v.ownerIsMe).toBe(true);
  expect(v.owner).toEqual({ sub: 'u-ba', name: 'Ba', email: 'ba@flygo.vn' });
  expect(v.members).toEqual([{ sub: 'u-minh', name: 'Minh', email: 'minh@flygo.vn' }]);
  expect(JSON.stringify(v)).not.toContain('OWNERKEY');           // không lộ khoá ra popup
  expect(ownerView(parseSnapshot({ org: 'x' }))).toBeNull();     // không chủ → null
});

test('liveKeysFor: bỏ khoá đã thu hồi', () => {
  const m = parseSnapshot(SNAP);
  expect(liveKeysFor(m, 'u-ba')).toEqual([{ kty: 'p256', x: 'OWNERKEY' }]);
  expect(liveKeysFor(m, 'u-minh')).toEqual([]);                  // khoá của Minh đã bị thu hồi
});

test('bảng mã lỗi: soft ⊂ all; org_unknown/bad_hello là cứng', () => {
  expect([...OWNER_SOFT_ERRORS].every((c) => OWNER_ERRORS.has(c))).toBe(true);
  expect(OWNER_SOFT_ERRORS.has('machine_unknown')).toBe(true);
  expect(OWNER_SOFT_ERRORS.has('not_star')).toBe(true);
  expect(OWNER_SOFT_ERRORS.has('org_unknown')).toBe(false);
  expect(OWNER_SOFT_ERRORS.has('bad_hello')).toBe(false);
});

test('parseSnapshot đọc origins (allowlist Android); daemon cũ không có → []', () => {
  const m = parseSnapshot({ ...SNAP, origins: ['https://online.organization.flygo.vn', 'android:apk-key-hash:AAAA'] });
  expect(m.origins).toEqual(['https://online.organization.flygo.vn', 'android:apk-key-hash:AAAA']);
  expect(parseSnapshot(SNAP).origins).toEqual([]);
});
