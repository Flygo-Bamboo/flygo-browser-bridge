import { test, expect } from 'bun:test';
import { verifyBrowserProof } from '../browserproof.js';
import vectors from './browser-proof-vectors.json';

// Bộ vector chung với sdk/src/browserproof.ts (docs/browser-proof.md). view = OwnerView; mỗi case = {name, proof, revoked, expect}.
const revokedOf = (r) => ({
  keys: new Set(Array.isArray(r?.keys) ? r.keys : []),
  spki: new Set(Array.isArray(r?.spki) ? r.spki : []),
});

// Một số case thay riêng danh sách khoá của chủ (owner_keys) trên cùng view gốc.
const viewFor = (c) => c.owner_keys === undefined ? vectors.view
  : { ...vectors.view, owner: { ...vectors.view.owner, keys: c.owner_keys } };

for (const c of vectors.cases) {
  test(c.name, async () => {
    const got = await verifyBrowserProof(viewFor(c), c.proof, revokedOf(c.revoked));
    expect(got).toBe(c.expect);
  });
}
