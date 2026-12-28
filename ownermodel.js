// Đọc snapshot từ cổng /owner của daemon (ws://127.0.0.1:47809/owner) — chủ trình duyệt + thành viên tổ chức + khoá,
// để extension biết được cấp quyền cho ai và có `statement` (do khoá máy ký, sống 600s) đính kèm lúc register qua apprelay.
// Thuần (không DOM/chrome) để test. Giao thức (new-daemon → d1ad5d5e, tro ly ai 2026-12-28):
//   gửi {t:'hello', org, ext_pub} → nhận {t:'snapshot', org, domain, machine, owner, members, machines, revoked, statement, at}
//   lỗi {t:'error', code} với code ∈ not_star | org_unknown | bad_hello | machine_unknown (socket VẪN mở).
//   daemon tự đẩy snapshot mỗi 300s + ngay khi sổ/chủ đổi; {t:'owner_keys'}; {t:'auth_dead', sub}; keepalive ping/pong.

export const OWNER_SOFT_ERRORS = new Set(['machine_unknown', 'not_star']);   // giữ socket, thử lại hello thưa (~60s)
export const OWNER_ERRORS = new Set(['not_star', 'org_unknown', 'bad_hello', 'machine_unknown']);

const str = (v) => (v == null ? undefined : String(v));
const person = (x) => x && x.sub ? { sub: String(x.sub), name: str(x.name) || String(x.sub), email: str(x.email), keys: Array.isArray(x.keys) ? x.keys : [] } : null;

/** Chuẩn hoá frame snapshot thành model dùng trong extension. */
export function parseSnapshot(m) {
  const owner = person(m.owner);
  const members = (Array.isArray(m.members) ? m.members : []).map(person).filter((p) => p && p.sub !== owner?.sub);
  return {
    org: str(m.org), domain: str(m.domain),
    machine: m.machine ? { id: str(m.machine.id), spki: str(m.machine.spki) } : null,
    owner, members,
    machines: Array.isArray(m.machines) ? m.machines : [],
    origins: Array.isArray(m.origins) ? m.origins.map(String) : [],   // origin tổ chức bảo lãnh cho passkey Android; daemon cũ không có → [] (chỉ https)
    revoked: { keys: m.revoked?.keys ?? [], machines: m.revoked?.machines ?? [] },
    statement: m.statement ?? null,
    at: Number(m.at) || Date.now(),
  };
}

/** Gọt model cho popup (ẩn khoá): {owner:{sub,name,email}, members:[{sub,name,email}], ownerIsMe:true, available:true}.
 *  Extension luôn nằm trên máy của CHỦ (grantee điều khiển từ app trợ lý, không qua popup) → ownerIsMe luôn true. */
export function ownerView(model) {
  if (!model?.owner) return null;
  return {
    owner: { sub: model.owner.sub, name: model.owner.name, email: model.owner.email },
    members: model.members.map((m) => ({ sub: m.sub, name: m.name, email: m.email })),
    ownerIsMe: true,
  };
}

/** Khoá được xem là còn hiệu lực cho một sub (chưa bị thu hồi). */
export function liveKeysFor(model, sub) {
  const revoked = new Set((model?.revoked?.keys ?? []).map((k) => JSON.stringify(k)));
  const who = sub === model?.owner?.sub ? model.owner : model?.members.find((m) => m.sub === sub);
  return (who?.keys ?? []).filter((k) => !revoked.has(JSON.stringify(k)));
}
