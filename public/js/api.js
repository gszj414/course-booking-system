const API = {
  async call(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    const res = await fetch(path, init);
    let data;
    try { data = await res.json(); } catch { data = { ok: false, error: '响应格式错误' }; }
    if (!res.ok || !data.ok) throw new Error(data.error || `请求失败 ${res.status}`);
    return data.data;
  },
  get(p) { return this.call(p); },
  post(p, body) { return this.call(p, { method: 'POST', body: body || {} }); }
};

function toast(msg, err = false) {
  const root = document.getElementById('toast');
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
function modal({ title, html = '', confirmText = '确认', cancelText = '取消', danger = false, onConfirm = null, onOpen = null, hideButtons = false }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="mask"><div class="modal"><h3>${title}</h3>${html}${hideButtons ? '' : `<div class="btn-row"><button class="btn btn-ghost" id="mCancel">${cancelText}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="mOk">${confirmText}</button></div>`}</div></div>`;
  root.querySelector('#mCancel')?.addEventListener('click', closeModal);
  root.querySelector('.mask')?.addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });
  const ok = root.querySelector('#mOk');
  if (ok) ok.addEventListener('click', async () => {
    try { const r = await onConfirm?.(root); if (r !== false) closeModal(); }
    catch (e) { toast(e.message, true); }
  });
  onOpen?.(root);
  return root;
}
function closeModal() { document.getElementById('modal-root').innerHTML = ''; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
