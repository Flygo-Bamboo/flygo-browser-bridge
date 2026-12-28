import { test, expect } from 'bun:test';
import { regMessage, statementHash, browserId, sortMembers } from '../apprelay.js';
import v from './bx-reg-vector.json';

const unb64 = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); };

test('statement_sha256 (UTF-8 owner tiếng Việt)', async () => {
  expect(await statementHash(v.input.statement)).toBe(v.expect.statement_sha256);
});
test('regMessage khớp byte (members nhiều người + until)', async () => {
  expect(await regMessage(v.input)).toBe(v.expect.message);
});
test('browser_id băm chuỗi ext_pub', async () => {
  expect(await browserId(v.input.ext_pub)).toBe(v.expect.browser_id);
});
test('valid_sig kiểm được trên message bằng ext_pub', async () => {
  const key = await crypto.subtle.importKey('spki', unb64(v.input.ext_pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(v.expect.valid_sig), new TextEncoder().encode(v.expect.message));
  expect(ok).toBe(true);
});
test('sortMembers xếp theo sub bằng < (không localeCompare), bỏ until null', () => {
  const out = sortMembers([{ sub: 'u-chủ', press: 'p2', until: 10 }, { sub: 'u-ba', press: 'p1', until: null }]);
  expect(out).toEqual([{ sub: 'u-ba', press: 'p1' }, { sub: 'u-chủ', press: 'p2', until: 10 }]);
});
