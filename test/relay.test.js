import { test, expect } from 'bun:test';
import { openCheck, encodeData, decodeData, proofToCode } from '../relay.js';
import vectors from './browser-proof-vectors.json';

const revokedOf = (r) => ({ keys: new Set(Array.isArray(r?.keys) ? r.keys : []), spki: new Set(Array.isArray(r?.spki) ? r.spki : []) });
const member = vectors.view.owner.sub;
const modelFor = (c) => ({
  org: vectors.view.org, domain: vectors.view.domain, machine: { id: vectors.view.machine },
  machines: vectors.view.machines || [],
  owner: c.owner_keys === undefined ? vectors.view.owner : { ...vectors.view.owner, keys: c.owner_keys },
  members: [], revoked: { keys: [], spki: [] },
});
const EXPECT = { true: 'ok', not_owner_key: 'bad_proof', revoked: 'auth_dead', wrong_target: 'wrong_target', bad_handoff: 'bad_handoff' };

// openCheck phải phản chiếu verifyBrowserProof (map lý do -> mã close).
for (const c of vectors.cases) {
  test(`openCheck: ${c.name}`, async () => {
    const open = { t: 'open', ch: 'AAAAAAAAAAAAAAAAAAAAAA', enc: 'none', scope: 's1', machine: vectors.view.machine, member, proof: c.proof };
    const r = await openCheck(open, { served: new Set([member]), model: modelFor(c), revoked: revokedOf(c.revoked) });
    const want = EXPECT[String(c.expect)];
    if (want === 'ok') { expect(r).toEqual({ ok: true }); } else { expect(r.code).toBe(want); }
  });
}

test('openCheck: member không trong danh sách phục vụ -> member_not_allowed', async () => {
  const c = vectors.cases.find((x) => x.name === 'a_valid_owner');
  const open = { t: 'open', ch: 'x', enc: 'none', member, proof: c.proof };
  const r = await openCheck(open, { served: new Set(), model: modelFor(c), revoked: revokedOf(c.revoked) });
  expect(r.code).toBe('member_not_allowed');
});

test('openCheck: enc lạ -> bad_enc (không cần kiểm proof)', async () => {
  const r = await openCheck({ t: 'open', enc: 'bx1', member, proof: {} }, { served: new Set([member]), model: modelFor({}) });
  expect(r.code).toBe('bad_enc');
});

test('proofToCode: map đúng', () => {
  expect(proofToCode('revoked')).toBe('auth_dead');
  expect(proofToCode('wrong_target')).toBe('wrong_target');
  expect(proofToCode('bad_handoff')).toBe('bad_handoff');
  expect(proofToCode('not_owner_key')).toBe('bad_proof');
  expect(proofToCode('malformed')).toBe('bad_proof');
});

test('codec: encodeData/decodeData khứ hồi (16 byte id + JSON)', () => {
  const ch = 'AAAAAAAAAAAAAAAAAAAAAA';                 // 16 byte 0
  const frame = { id: 7, method: 'chrome.tabs.create', params: [{ url: 'about:blank' }] };
  const bytes = encodeData(ch, frame);
  expect(bytes.length).toBe(16 + new TextEncoder().encode(JSON.stringify(frame)).length);
  const back = decodeData(bytes);
  expect(back.ch).toBe(ch);
  expect(back.frame).toEqual(frame);
});

test('codec: decodeData frame hỏng -> frame null, vẫn có ch', () => {
  const ch = 'AAAAAAAAAAAAAAAAAAAAAA';
  const id = Uint8Array.from(atob('AAAAAAAAAAAAAAAAAAAAAA=='), (c) => c.charCodeAt(0));
  const bytes = new Uint8Array(16 + 3); bytes.set(id.subarray(0, 16), 0); bytes.set([123, 34, 120], 16); // "{\"x"
  const back = decodeData(bytes);
  expect(back.ch).toBe(ch);
  expect(back.frame).toBeNull();
});

test('codec: dưới 16 byte -> null', () => {
  expect(decodeData(new Uint8Array(5))).toBeNull();
});
