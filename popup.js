// Status only: the connection to the local Flygo daemon, the organizations it serves, and who is controlling.
// Logging / interception are set by the agent through tools, not here.
const $ = (id) => document.getElementById(id);
const ask = (msg) => chrome.runtime.sendMessage(msg);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const host = (u) => { try { return new URL(u).host; } catch { return u; } };
const slugify = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
function ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return 'vừa xong';
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  if (s < 86400) return `${Math.round(s / 3600)} giờ trước`;
  return `${Math.round(s / 86400)} ngày trước`;
}
const initial = (s) => (String(s || '').trim()[0] || '?').toUpperCase();
let editing = false;
let last = null;

function renderTag(s) {
  const slug = editing ? slugify($('name').value) : (s.daemon?.slug || '');
  $('tag').innerHTML = slug ? `Tag trong chat: <code>@${esc(slug)}</code>` : '';
}

function render(s) {
  if (!s || s.error) return;
  last = s;
  $('ver').textContent = `Phiên bản ${s.version}`;
  const ctl = Object.entries(s.control || {});
  const d = s.daemon || {};
  let cls = '';
  if (ctl.length) {
    cls = 'ai';
    $('stTitle').textContent = ctl.length > 1 ? `${ctl.length} agent đang điều khiển` : `${ctl[0][1].agent || 'Agent'} đang điều khiển`;
    $('stSub').textContent = 'Trình duyệt đang được AI dùng';
  } else if (s.disabled) { cls = 'bad'; $('stTitle').textContent = 'Đã tạm ngắt'; $('stSub').textContent = 'Agent không dùng được trình duyệt này.'; }
  else if (s.connected) { cls = 'on'; $('stTitle').textContent = 'Đã kết nối'; $('stSub').textContent = 'Agent dùng được trình duyệt này'; }
  else if (d.state === 'connecting') { cls = 'warn'; $('stTitle').textContent = 'Đang nối…'; $('stSub').textContent = s.lastError || 'Đang bắt tay với daemon…'; }
  else if (d.state === 'error') { cls = 'bad'; $('stTitle').textContent = 'Lỗi kết nối'; $('stSub').textContent = d.error || s.lastError || 'Đang thử lại…'; }
  else { cls = 'bad'; $('stTitle').textContent = 'Chưa thấy daemon'; $('stSub').textContent = s.lastError || `Chưa thấy Flygo daemon ở 127.0.0.1:${d.port || 47809}. Mở Flygo trên máy này.`; }
  // Đang chia sẻ cho nhiều người (ưu tiên thấp hơn "agent đang điều khiển").
  const shareN = (s.orgs || []).reduce((n, o) => n + ((o.grants || []).filter((g) => !g.disconnected).length), 0);
  if (!ctl.length && !s.disabled && s.connected && shareN > 0) {
    cls = 'ai';
    $('stTitle').textContent = 'Đang chia sẻ';
    $('stSub').textContent = `${shareN} người được cấp quyền tạm thời`;
  }
  $('status').className = 'card status ' + cls;
  $('resume').classList.toggle('hidden', !s.disabled);
  $('show').classList.toggle('hidden', !(ctl.length || s.agentTabs));

  $('control').classList.toggle('hidden', !ctl.length);
  $('ctlWho').innerHTML = ctl.map(([, c]) => `<div><b>${esc(c.agent || 'agent')}</b>${c.machine ? ` @ ${esc(c.machine)}` : ''}<small>${esc(ago(c.since))}</small></div>`).join('');

  const logOn = !!s.net?.logging;
  $('stats').innerHTML = `<span class="pill${s.attached ? ' live' : ''}">Tab <b>${s.attached}</b></span>`
    + `<span class="pill${s.net?.rules ? ' live' : ''}">Quy tắc <b>${s.net?.rules ?? 0}</b></span>`
    + `<span class="pill${logOn ? ' live' : ''}">Log <b>${logOn ? (s.net.entries ?? 0) : 'tắt'}</b></span>`;

  if (!editing) $('name').value = s.name || '';
  renderTag(s);
  $('nameHint').classList.toggle('hidden', s.nameSource !== 'auto');
  void showUseEmail(s);

  // Tổ chức + cấp quyền dùng trình duyệt cho nhiều người.
  renderOrgs(s, d);

  const note = s.update ? `Có bản ${esc(s.update.latest_version || 'mới')}${s.update.required ? ' (bắt buộc)' : ''}${s.update.download_url ? ` · <a href="${esc(s.update.download_url)}" target="_blank">tải zip</a>` : ''}` : s.notice?.text ? esc(s.notice.text) : '';
  $('notice').innerHTML = note;
  $('notice').classList.toggle('hidden', !note);

  // H1: khoá daemon ĐỔI → cảnh báo, chỉ nối lại khi Sếp duyệt (như SSH known_hosts đổi).
  const dp = s.daemonPending;
  $('daemonPending').innerHTML = dp ? '<div class="aTitle">⚠️ Khoá daemon trên máy đã đổi</div>'
    + `<div class="aBody">Vân tay mới: <code>${esc(dp.fp)}</code>${dp.name ? ' · ' + esc(dp.name) : ''}. Chỉ bấm "Tin khoá này" nếu Sếp vừa cài lại Flygo trên máy. Nếu không, có thể một chương trình lạ đang giả daemon.</div>`
    + '<div class="aRow"><button id="approveDaemon" class="primary">Tin khoá này</button><button id="denyDaemon">Không</button></div>' : '';
  $('daemonPending').classList.toggle('hidden', !dp);
  if (dp) { $('approveDaemon').onclick = async () => render(await ask({ type: 'approve_daemon' })); $('denyDaemon').onclick = async () => render(await ask({ type: 'deny_daemon' })); }

  // H1: agent xin dùng tab Sếp đang mở sẵn.
  const cp = s.consentPending;
  $('consentPending').innerHTML = cp ? '<div class="aTitle">Agent muốn dùng tab đang mở của Sếp</div>'
    + `<div class="aBody">${esc(cp.title || host(cp.url) || 'Tab hiện tại')}</div>`
    + '<div class="aRow"><button id="approveTab" class="primary">Cho phép</button><button id="denyTab">Từ chối</button></div>' : '';
  $('consentPending').classList.toggle('hidden', !cp);
  if (cp) { $('approveTab').onclick = async () => render(await ask({ type: 'approve_tab' })); $('denyTab').onclick = async () => render(await ask({ type: 'deny_tab' })); }

  // M2: mật khẩu đã nhớ — chỉ điền khi Sếp bấm.
  const offers = s.secrets?.offers || [];
  $('offers').innerHTML = offers.map((o) => `<div class="mg"><span>Điền mật khẩu đã nhớ cho <b>${esc(host(o.origin))}</b>${o.agent ? ' (' + esc(o.agent) + ')' : ''}?</span><button data-id="${esc(o.id)}">Điền</button></div>`).join('');
  $('offers').classList.toggle('hidden', !offers.length);
  for (const b of $('offers').querySelectorAll('button')) b.onclick = async () => { await ask({ type: 'vault_fill', id: b.dataset.id }); void refresh(); };

  $('tabConsent').checked = !!s.tabConsent;

  // Waiting for the owner to send a password / code through the link the agent shared.
  const waits = s.secrets?.pending || [];
  const kindName = { password: 'mật khẩu', otp: 'mã OTP', text: 'giá trị' };
  $('secretWait').innerHTML = waits.map((w) => {
    const left = Math.max(0, Math.round((w.exp - Date.now()) / 1000));
    return `<div>Đang chờ ${kindName[w.kind] || 'giá trị'} cho <b>${esc(host(w.origin))}</b>${w.agent ? ` (${esc(w.agent)})` : ''} · còn ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</div>`;
  }).join('');
  $('secretWait').classList.toggle('hidden', !waits.length);
  const saved = s.secrets?.saved || [];
  $('vaultBox').classList.toggle('hidden', !saved.length);
  $('vault').innerHTML = saved.map((v) => `<div class="mg"><span title="${esc(v.label)}">${esc(host(v.origin))}</span><button data-origin="${esc(v.origin)}">Xoá</button></div>`).join('');
  for (const b of $('vault').querySelectorAll('button')) b.onclick = async () => render(await ask({ type: 'vault_delete', origin: b.dataset.origin }));

  $('disable').textContent = s.disabled ? 'Nối lại agent' : 'Tạm ngắt agent';
}

// ---- Tổ chức + cấp quyền nhiều người ----
const orgOpen = new Map();   // id tổ chức -> trạng thái gập/mở người dùng tự chọn (ghi đè mặc định)
let dlg = null;              // hộp thoại thêm người: {orgId, sel:Set<sub>, hours}
const chevSvg = '<svg class="chev sp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>';

function timeLeft(untilSec) {
  if (!untilSec) return '';
  const s = Math.max(0, Math.round(untilSec - Date.now() / 1000));
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `còn ${h}g${m ? ' ' + m + 'p' : ''}` : `còn ${m}p`;
}
const activeGrants = (o) => (o.grants || []).filter((g) => !g.disconnected);
const defaultOpen = (o) => activeGrants(o).length > 0 || !!o.ownerOff;
const isOpen = (o) => (orgOpen.has(o.id) ? orgOpen.get(o.id) : defaultOpen(o));

function personRow(g, orgId, owner = false) {
  const right = g.disconnected
    ? `<button class="pon" data-on="${esc(g.sub)}" data-org="${esc(orgId)}">Bật lại</button>`
    : (g.until ? `<span class="pleft">${esc(timeLeft(g.until))}</span>` : '')
      + (owner ? '' : `<button class="px" data-rm="${esc(g.sub)}" data-org="${esc(orgId)}" title="Thu quyền">✕</button>`);
  const sub = g.disconnected ? 'Đã ngắt — cấp lại để dùng' : (g.email || g.sub || '');
  return `<div class="person"><div class="pav">${esc(initial(g.name || g.sub))}</div>`
    + `<div class="pmeta"><div class="pn">${esc(g.name || g.sub)}</div><div class="pt">${esc(sub)}</div></div>`
    + right + '</div>';
}

function orgBody(o) {
  if (o.available === false) {
    return '<div class="gbody"><div class="inner"><div class="gempty">Máy này cần bản Flygo mới để chia sẻ cho nhiều người. Các phần khác vẫn chạy bình thường.</div></div></div>';
  }
  const rows = [];
  if (o.ownerOff) rows.push(personRow({ sub: o.owner?.sub, name: (o.owner?.name || 'Bạn') + ' (chủ)', disconnected: true }, o.id, true));
  for (const g of (o.grants || [])) rows.push(personRow(g, o.id));
  const list = rows.length ? rows.join('') : '<div class="gempty">Chưa cấp cho ai. Mình bạn (chủ) đang dùng.</div>';
  const add = o.ownerIsMe !== false
    ? `<button class="add" data-add="${esc(o.id)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Thêm người</button>`
    : '';
  const note = o.ownerIsMe !== false
    ? '<div class="gnote"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg><div>Chỉ bạn (chủ trình duyệt) mới cấp/thu quyền. Người được cấp dùng chung các tài khoản đang đăng nhập trên trình duyệt này.</div></div>'
    : `<div class="gnote"><div>Chủ trình duyệt là ${esc(o.owner?.name || '—')}. Chỉ chủ mới cấp quyền.</div></div>`;
  return `<div class="gbody"><div class="inner">${list}</div>${add}${note}</div>`;
}

function renderOrgs(s) {
  const box = $('orgs'); const orgs = s.orgs || [];
  $('orgCount').textContent = orgs.length || '';
  $('orgCount').classList.toggle('hidden', !orgs.length);
  if (!orgs.length) {
    box.innerHTML = '<div class="gempty">Chưa thấy tổ chức nào trên máy này. Mở Flygo và đăng nhập để chia sẻ trình duyệt cho người khác.</div>';
    return;
  }
  box.innerHTML = orgs.map((o) => {
    const open = isOpen(o), n = activeGrants(o).length;
    const who = o.ownerIsMe !== false ? 'Bạn' : esc(o.owner?.name || '—');
    const summary = n ? `Chủ: ${who} · ${n} người được cấp` : `Chủ: ${who}`;
    const head = `<div class="orgRow" data-org="${esc(o.id)}">`
      + `<div class="gav">${esc(initial(o.name || o.id))}</div>`
      + `<div class="gmeta"><div class="h">${esc(o.name || o.id)}</div><div class="u">${summary}</div></div>`
      + (n ? `<span class="pillN">${n}</span>` : '') + chevSvg + '</div>';
    return `<div class="orgG${open ? ' open' : ''}">${head}${open ? orgBody(o) : ''}</div>`;
  }).join('');

  for (const r of box.querySelectorAll('.orgRow')) r.onclick = () => {
    const o = orgs.find((x) => x.id === r.dataset.org); if (!o) return;
    orgOpen.set(o.id, !isOpen(o)); renderOrgs(last);
  };
  for (const b of box.querySelectorAll('[data-add]')) b.onclick = (e) => { e.stopPropagation(); openAdd(b.dataset.add); };
  for (const b of box.querySelectorAll('[data-rm]')) b.onclick = async (e) => { e.stopPropagation(); render(await ask({ type: 'grant_remove', org: b.dataset.org, sub: b.dataset.rm })); };
  for (const b of box.querySelectorAll('[data-on]')) b.onclick = async (e) => { e.stopPropagation(); const res = await ask({ type: 'grant_reenable', org: b.dataset.org, sub: b.dataset.on }); render(res); if (res?.grantLimit) flash('Tối đa 7 người ngoài chủ.'); };
}

function openAdd(orgId) { dlg = { orgId, sel: new Set(), hours: 4 }; renderDlg(); }
function closeDlg() { dlg = null; $('dlg').innerHTML = ''; $('dlg').classList.add('hidden'); }
function renderDlg() {
  const wrap = $('dlg'); if (!dlg) return closeDlg();
  const o = (last?.orgs || []).find((x) => x.id === dlg.orgId);
  const members = o?.members || [];
  const list = members.length ? members.map((m) => {
    const on = dlg.sel.has(m.sub);
    return `<div class="mrow${on ? ' sel' : ''}" data-sub="${esc(m.sub)}"><div class="chk">${on ? '✓' : ''}</div>`
      + `<div class="mav">${esc(initial(m.name || m.sub))}</div>`
      + `<div class="mmeta"><div class="mn">${esc(m.name || m.sub)}</div><div class="me">${esc(m.email || m.sub)}</div></div></div>`;
  }).join('') : '<div class="dlgEmpty">Không còn thành viên nào để thêm.<br>Mọi người đang bật đều đã được cấp quyền.</div>';
  const opts = [1, 4, 8, 24].map((h) => `<option value="${h}"${dlg.hours === h ? ' selected' : ''}>${h} giờ</option>`).join('');
  wrap.innerHTML = '<div class="dlgScrim" data-close="1"></div><div class="dlg">'
    + `<div class="dlgHead"><div class="ht"><b>Thêm người được cấp quyền</b><small>${esc(o?.name || '')}</small></div><button class="x" data-close="1">✕</button></div>`
    + `<div class="dlgList">${list}</div>`
    + (members.length
      ? '<div class="dlgHr"></div>'
        + `<div class="dur"><span>Thời hạn</span><select id="dlgHours">${opts}</select></div>`
        + '<div class="dlgWarn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>'
        + '<div>Người được cấp dùng chung mọi tài khoản đang đăng nhập trên trình duyệt này tới khi hết hạn hoặc bạn thu quyền.</div></div>'
        + '<div class="dlgBtns"><button class="plain" data-close="1">Huỷ</button><button class="primary" id="dlgOk">Cấp quyền</button></div>'
      : '<div class="dlgBtns"><button class="plain" data-close="1">Đóng</button></div>')
    + '</div>';
  wrap.classList.remove('hidden');
  for (const el of wrap.querySelectorAll('[data-close]')) el.onclick = closeDlg;
  for (const r of wrap.querySelectorAll('.mrow')) r.onclick = () => { const sub = r.dataset.sub; dlg.sel.has(sub) ? dlg.sel.delete(sub) : dlg.sel.add(sub); renderDlg(); };
  const sel = $('dlgHours'); if (sel) sel.onchange = () => { dlg.hours = Number(sel.value) || 4; };
  const ok = $('dlgOk');
  if (ok) ok.onclick = async () => {
    const subs = [...dlg.sel]; if (!subs.length) return;
    const org = dlg.orgId, hours = dlg.hours;
    closeDlg();
    const res = await ask({ type: 'grant_add', org, subs, hours });
    render(res); if (res?.grantLimit) flash('Tối đa 7 người ngoài chủ.');
  };
}

let flashT = null;
function flash(msg) { const el = $('flash'); if (!el) return; el.textContent = msg; el.classList.remove('hidden'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.add('hidden'), 3000); }

async function refresh() { render(await ask({ type: 'get' })); }
chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'state') void refresh(); });
$('gear').onclick = () => { const m = $('manual'); m.classList.toggle('hidden'); $('gear').classList.toggle('on', !m.classList.contains('hidden')); };
$('stop').onclick = async () => render(await ask({ type: 'stop' }));
$('resume').onclick = async () => render(await ask({ type: 'toggle' }));
$('disable').onclick = async () => render(await ask({ type: 'toggle' }));
$('show').onclick = async () => { await ask({ type: 'show_agent' }); window.close(); };
$('preview').onclick = async () => render(await ask({ type: 'preview_effect' }));
$('tabConsent').onchange = async () => render(await ask({ type: 'set_tab_consent', on: $('tabConsent').checked }));

// Copy the browser name to the clipboard.
$('copyName').onclick = async () => {
  const name = (last?.name || $('name').value || '').trim();
  if (!name) return;
  try { await navigator.clipboard.writeText(name); } catch { return; }
  $('copyName').classList.add('ok');
  setTimeout(() => $('copyName').classList.remove('ok'), 1200);
};

$('name').onfocus = () => { editing = true; if (last) renderTag(last); };
$('name').oninput = () => { if (last) renderTag(last); };
$('name').onblur = async () => {
  editing = false;
  const name = $('name').value.trim();
  // Trống: quay về tên tự đặt (chỉ khi đang dùng tên tự gõ). Không bắt buộc đặt tên.
  if (name === last?.name || (!name && last?.nameSource !== 'user')) return last && render(last);
  render(await ask({ type: 'rename', name }));
};
$('name').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };

// Email Chrome là quyền tuỳ chọn (không làm Chrome hỏi lại quyền khi cập nhật): chỉ xin khi người dùng bấm.
async function showUseEmail(s) {
  let has = true;
  try { has = await chrome.permissions.contains({ permissions: ['identity.email'] }); } catch {}
  $('useEmail').classList.toggle('hidden', has || s.nameSource !== 'auto' || String(s.name || '').includes('@'));
}
$('useEmail').onclick = async () => {
  let ok = false;
  try { ok = await chrome.permissions.request({ permissions: ['identity.email'] }); } catch {}
  if (ok) render(await ask({ type: 'refresh_name' }));
};

void refresh();
setInterval(refresh, 2000);
