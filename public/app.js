// Seafood Supply Chain frontend: a small single-page app with hash routes (#/orders, #/shipments/SH-001 ...)
// Every page loads its data from the Express API with fetch().

const view = document.getElementById('view');

// ---------- helpers ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));
const tk = (v) => (v === null || v === undefined ? '—' : '৳' + n(v));
const today = () => new Date().toISOString().slice(0, 10);

async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  // Session missing or expired: go back to the sign-in screen.
  if (res.status === 401 && !path.startsWith('/auth/')) {
    setUser(null);
    route();
    throw new Error(data.error || 'Please sign in.');
  }
  if (!res.ok) {
    let msg = data.error || 'Request failed';
    if (data.allowed_next) msg += ` Allowed next: ${data.allowed_next.join(', ') || 'none'}.`;
    throw new Error(msg);
  }
  return data;
}
const post = (path, body) => api(path, { method: 'POST', body });
const put = (path, body) => api(path, { method: 'PUT', body });
const del = (path) => api(path, { method: 'DELETE' });

// ---------- edit dialog + delete ----------
// openEdit('Edit product', '<label>…</label>', async (data, form) => put(...), 'Saved.')
function openEdit(title, bodyHtml, save, okMsg = 'Changes saved.', saveLabel = 'Save changes') {
  const dlg = document.getElementById('dlg'), form = document.getElementById('dlg-form');
  const err = document.getElementById('dlg-err');
  document.getElementById('dlg-title').textContent = title;
  document.getElementById('dlg-body').innerHTML = bodyHtml;
  document.getElementById('dlg-save').textContent = saveLabel;
  err.textContent = '';
  document.getElementById('dlg-cancel').onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await save(formData(form), form);
      dlg.close();
      toast(okMsg);
      route();
    } catch (ex) { err.textContent = ex.message; }
  };
  dlg.showModal();
  const first = form.querySelector('#dlg-body input, #dlg-body select');
  if (first) first.focus();
}

async function confirmDelete(what, path, after) {
  if (!confirm(`Delete ${what}? This can't be undone.`)) return;
  try {
    await del(path);
    toast(`${what[0].toUpperCase() + what.slice(1)} deleted.`);
    if (after) after(); else route();
  } catch (e) { toast(e.message, false); }
}

// Edit / Delete buttons for a table row. Clicks are wired with bindActs().
const acts = (i, { edit = false, remove = false } = {}) => (edit || remove)
  ? `<span class="acts">${edit ? `<button type="button" class="ghost icon" data-edit="${i}">Edit</button>` : ''}${remove ? `<button type="button" class="danger icon" data-del="${i}">Delete</button>` : ''}</span>`
  : '—';
function bindActs(container, rows, onEdit, onDelete) {
  container.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); onEdit(rows[b.dataset.edit]); }));
  container.querySelectorAll('[data-del]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); onDelete(rows[b.dataset.del]); }));
}
const val = (v) => esc(v ?? '');

let toastTimer;
function toast(msg, ok = true) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show ' + (ok ? 'ok' : 'err');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 4000);
}

// Read a form's fields into a plain object
const formData = (form) => Object.fromEntries(new FormData(form).entries());

// Submit handler: send, show a message, re-draw the page
function onSubmit(form, send, okMsg) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await send(formData(form), form);
      toast(okMsg);
      route();
    } catch (err) {
      toast(err.message, false);
    }
  });
}

const BADGE = {
  ACTIVE: 'b-ok', RECEIVED: 'b-ok', RECONCILED: 'b-ok', SETTLED: 'b-ok', PASS: 'b-ok', CLOSED: '',
  SUBMITTED: 'b-info', ALLOCATED: 'b-info', DISPATCHED: 'b-info', UNDER_REVIEW: 'b-info', OPEN: 'b-warn',
  PARTIALLY_RECEIVED: 'b-warn', PENDING_RECONCILIATION: 'b-warn', RESOLVED: 'b-info', DRAFT: '',
  DEPLETED: '', CANCELLED: 'b-bad', REJECTED: 'b-bad', FAIL: 'b-bad', DAMAGED: 'b-bad', DOWNGRADED: 'b-warn',
  PLACED: 'b-warn', CONFIRMED: 'b-info', COMPLETED: 'b-ok'
};
// Customer order numbers are stored as plain IDs and shown as SO-001
const soNo = (id) => 'SO-' + String(id).padStart(3, '0');
const badge = (s) => `<span class="badge ${BADGE[s] || ''}">${esc(String(s).replace(/_/g, ' '))}</span>`;

function table(cols, rows, { onRow, empty = 'Nothing here yet.' } = {}) {
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  const head = cols.map((c) => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`).join('');
  const body = rows.map((r, i) =>
    `<tr ${onRow ? `class="link" data-i="${i}"` : ''}>` +
    cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(r, i) : esc(r[c.key] ?? '—')}</td>`).join('') +
    '</tr>').join('');
  return `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function bindRows(container, rows, fn) {
  container.querySelectorAll('tr.link').forEach((tr) => tr.addEventListener('click', () => fn(rows[tr.dataset.i])));
}
const options = (rows, value, label, placeholder) =>
  (placeholder ? `<option value="">${placeholder}</option>` : '') +
  rows.map((r) => `<option value="${esc(r[value])}">${esc(label(r))}</option>`).join('');

// ---------- sign in / sign up ----------
const ROLES = ['OWNER', 'MANAGER', 'CLERK', 'DISPATCHER', 'RECEIVER', 'INSPECTOR', 'FINANCE'];
const roleName = (r) => r[0] + r.slice(1).toLowerCase();
// Red asterisk after a required field's label, and the legend that explains it
const REQ = '<span class="req" aria-hidden="true">*</span>';
const REQ_NOTE = `<p class="req-note">${REQ} Required</p>`;
// Every account's email must end with this (the server checks it too)
const EMAIL_DOMAIN = '@seafood.test';
const emailOk = (e) => { const v = String(e || '').trim().toLowerCase(); return v.endsWith(EMAIL_DOMAIN) && v.length > EMAIL_DOMAIN.length; };
// Browser-side hint for email inputs: pattern + placeholder
const EMAIL_ATTRS = `pattern="[^@\\s]+@[Ss][Ee][Aa][Ff][Oo][Oo][Dd]\\.[Tt][Ee][Ss][Tt]" title="Must end with ${EMAIL_DOMAIN}"`;
let currentUser;          // undefined = not checked yet, null = signed out
let pendingHash = null;   // page to open after signing in

// Does the signed-in user's role allow this? (The server checks again on every request.)
const can = (...perms) => !!currentUser && perms.some((p) => currentUser.permissions.includes(p));

function setUser(user) {
  currentUser = user;
  document.body.classList.toggle('signed-out', !user);
  document.getElementById('me').hidden = !user;
  if (!user) return;
  document.getElementById('me-name').textContent = user.name;
  document.getElementById('me-role').textContent = user.role === 'PENDING' ? 'waiting for approval'
    : user.role === 'CUSTOMER' ? 'customer · ' + (user.party_name || '') : user.role;
  // Show only the menu items this role can open, and hide empty section headings
  document.querySelectorAll('#nav a[data-perm]').forEach((a) => (a.hidden = !can(a.dataset.perm)));
  document.querySelectorAll('#nav [data-group]').forEach((h) => {
    h.hidden = ![...document.querySelectorAll(`#nav a[data-in="${h.dataset.group}"]`)].some((a) => !a.hidden);
  });
}

// Shown to someone who signed up but has no role yet
function pendingPage() {
  view.innerHTML = `
    <div class="auth-wrap"><div class="auth">
      <div class="brand">Seafood<span> SCM</span></div>
      <h2 style="margin:14px 0 6px">Waiting for approval</h2>
      <p class="muted">Hi ${esc(currentUser.name)}, your account is created. An owner or manager needs to give you a role
        (for example Clerk or Dispatcher) before you can see anything. Ask them to open <b>Users</b> and set your role.</p>
      <button class="ghost" id="recheck">Check again</button>
    </div></div>`;
  document.getElementById('recheck').onclick = async () => {
    try { setUser(await api('/auth/me')); } catch { /* handled by api() */ }
    if (currentUser && currentUser.role !== 'PENDING') toast('You now have access.');
    route();
  };
}

function noAccess() {
  view.innerHTML = `<h1>No access</h1>
    <p class="muted">Your role (${esc(currentUser.role.toLowerCase())}) can't open this page. Ask an owner or manager if you need it.</p>
    <p><a href="#/">← Back to the start page</a></p>`;
}

function authPage(mode) {
  const signup = mode === 'signup';
  view.innerHTML = `
    <div class="auth-wrap"><div class="auth">
      <div class="brand">Seafood<span> SCM</span></div>
      <p class="muted" style="margin:0">${signup ? 'Create your account' : 'Sign in to continue'}</p>
      ${signup ? REQ_NOTE : ''}
      <form id="af" novalidate>
        ${signup ? `
        <div class="seg" role="radiogroup" aria-label="Account type">
          <label><input type="radio" name="account_type" value="customer" checked>I'm a customer</label>
          <label><input type="radio" name="account_type" value="staff">I work here</label>
        </div>
        <label><span>Full name ${REQ}</span><input name="name" autocomplete="name" required aria-required="true"></label>
        <div id="biz" class="auth-biz">
          <label><span>Business name (fish market or shop) ${REQ}</span><input name="business_name" autocomplete="organization"></label>
          <label>Phone<input name="phone" type="tel" autocomplete="tel"></label>
        </div>` : ''}
        <label><span>Email ${signup ? REQ : ''}</span><input name="email" type="email" autocomplete="email" required aria-required="true"
          ${signup ? `placeholder="name${EMAIL_DOMAIN}"` : ''}></label>
        ${signup ? `<p class="muted" style="margin:-8px 0 0;font-size:13px">Must end with <b>${EMAIL_DOMAIN}</b></p>` : ''}
        <label><span>Password ${signup ? REQ : ''}</span><input name="password" type="password" minlength="6" aria-required="true"
          autocomplete="${signup ? 'new-password' : 'current-password'}" required></label>
        ${signup ? `
        <label><span>Confirm password ${REQ}</span><input name="confirm" type="password" autocomplete="new-password" required aria-required="true"></label>
        <p class="muted" id="signup-help" style="margin:0;font-size:13px"></p>` : ''}
        <p class="err" id="aerr" role="alert"></p>
        <button>${signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="switch">${signup
        ? 'Already have an account? <a href="#/login">Sign in</a>'
        : 'New here? <a href="#/signup">Create an account</a>'}</p>
      ${signup ? '' : `<p class="hint">Demo logins (password <b>demo1234</b>):<br>
        Staff: <b>sadia@seafood.test</b> · Customer: <b>market@seafood.test</b></p>`}
    </div></div>`;
  const form = document.getElementById('af'), err = document.getElementById('aerr');
  if (signup) {
    // Customers also give their business; staff wait for an owner or manager to give them a role
    const sync = () => {
      const customer = form.account_type.value === 'customer';
      document.getElementById('biz').hidden = !customer;
      form.business_name.required = customer;
      form.business_name.setAttribute('aria-required', String(customer));
      document.getElementById('signup-help').textContent = customer
        ? 'You can order straight away. We confirm every order before it ships.'
        : 'An owner or manager will give you a role after you sign up.';
    };
    form.querySelectorAll('[name=account_type]').forEach((r) => r.addEventListener('change', sync));
    sync();
    form.elements.name.focus();
  } else form.querySelector('input').focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(form);
    err.textContent = '';
    if (signup && !String(d.name || '').trim()) { err.textContent = 'Enter your name.'; form.elements.name.focus(); return; }
    if (signup && d.account_type === 'customer' && !String(d.business_name || '').trim()) {
      err.textContent = 'Enter your business name.'; form.business_name.focus(); return; }
    if (signup && !emailOk(d.email)) { err.textContent = `Email must end with ${EMAIL_DOMAIN}.`; form.email.focus(); return; }
    if (signup && d.password !== d.confirm) { err.textContent = 'The passwords do not match.'; return; }
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const user = await post(signup ? '/auth/signup' : '/auth/login', d);
      setUser(user);
      toast(!signup ? `Signed in as ${user.name}.` : user.role === 'CUSTOMER'
        ? `Welcome, ${user.name}! You can place your first order now.` : `Welcome, ${user.name}! Your account is waiting for approval.`);
      const next = pendingHash; pendingHash = null;
      if (next && location.hash !== next) location.hash = next; // hashchange redraws
      else if (location.hash !== '#/') location.hash = '#/';
      else route();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

document.getElementById('logout').addEventListener('click', async () => {
  try { await post('/auth/logout'); } catch { /* signed out either way */ }
  setUser(null);
  location.hash = '#/login';
});

// ---------- pages ----------

async function dashboard() {
  const d = await api('/dashboard');
  view.innerHTML = `
    <h1>Dashboard</h1>
    <p class="sub">Seafood in cold storage, catch on the move, and where fish went missing in transit.</p>
    <div class="stats">
      <div class="stat"><b>${n(d.stock_qty)}</b><span>kg in stock</span></div>
      <div class="stat"><b>${n(d.open_orders)}</b><span>open purchase orders</span></div>
      <div class="stat"><b>${n(d.active_shipments)}</b><span>active shipments</span></div>
      <div class="stat alert"><b>${n(d.total_shortage)}</b><span>kg unexplained shortage</span></div>
      <div class="stat"><b>${n(d.open_claims)}</b><span>open claims</span></div>
      <div class="stat"><b>${tk(d.settled_amount)}</b><span>settled in claims</span></div>
      ${can('view:sales') ? `<a class="stat${d.new_customer_orders ? ' alert' : ''}" href="#/sales" style="text-decoration:none;color:inherit">
        <b>${n(d.new_customer_orders)}</b><span>new customer orders to confirm</span></a>` : ''}
    </div>
    <div class="card"><div class="cardhead"><h2>Recent shipments</h2>${can('view:shipments') ? '<a href="#/shipments">All shipments →</a>' : ''}</div>
      <div id="recent"></div></div>`;
  const box = document.getElementById('recent');
  box.innerHTML = table([
    { label: 'Shipment', key: 'shipment_no' }, { label: 'Buyer', key: 'buyer' },
    { label: 'Status', html: (r) => badge(r.status) },
    { label: 'Sent', num: true, html: (r) => n(r.sent_qty) },
    { label: 'Received', num: true, html: (r) => n(r.received_qty) },
    { label: 'Shortage', num: true, html: (r) => (r.shortage_qty > 0 ? `<b style="color:var(--bad)">${n(r.shortage_qty)}</b>` : n(r.shortage_qty)) }
  ], d.recent, { onRow: can('view:shipments') });
  bindRows(box, d.recent, (r) => (location.hash = '#/shipments/' + encodeURIComponent(r.shipment_no)));
}

async function parties() {
  const rows = await api('/parties');
  view.innerHTML = `
    <h1>Parties</h1><p class="sub">Suppliers, buyers and transporters. One party can hold several roles.</p>
    ${can('edit:parties') ? `<div class="card"><h2>Add a party</h2>
      <form class="row" id="f">
        <label>Name<input name="name" required></label>
        <label>Phone<input name="phone"></label>
        <div class="checks">
          ${['SUPPLIER', 'BUYER', 'TRANSPORTER'].map((r) => `<label class="check"><input type="checkbox" name="role_${r}" value="${r}">${r[0] + r.slice(1).toLowerCase()}</label>`).join('')}
        </div>
        <button>Add party</button>
      </form></div>` : ''}
    <div class="card" id="list">${table([
      { label: 'ID', key: 'party_id' }, { label: 'Name', key: 'name' }, { label: 'Phone', key: 'phone' },
      { label: 'Roles', html: (r) => r.roles.map(badge).join(' ') },
      ...(can('edit:parties', 'delete:records') ? [{ label: '', html: (r, i) => acts(i, { edit: can('edit:parties'), remove: can('delete:records') }) }] : [])
    ], rows)}</div>`;
  bindActs(document.getElementById('list'), rows, (p) => openEdit('Edit party', `
      <label>Name<input name="name" value="${val(p.name)}" required></label>
      <label>Phone<input name="phone" value="${val(p.phone)}"></label>
      <div class="checks">${['SUPPLIER', 'BUYER', 'TRANSPORTER'].map((r) => `<label class="check">
        <input type="checkbox" name="role_${r}" value="${r}" ${p.roles.includes(r) ? 'checked' : ''}>${roleName(r)}</label>`).join('')}</div>`,
    (d) => put('/parties/' + p.party_id, { name: d.name, phone: d.phone,
      roles: Object.keys(d).filter((k) => k.startsWith('role_')).map((k) => d[k]) }), 'Party updated.'),
  (p) => confirmDelete(`party "${p.name}"`, '/parties/' + p.party_id));
  if (can('edit:parties')) onSubmit(document.getElementById('f'), (d) => {
    const roles = Object.keys(d).filter((k) => k.startsWith('role_')).map((k) => d[k]);
    return post('/parties', { name: d.name, phone: d.phone, roles });
  }, 'Party added.');
}

async function catalog() {
  const [products, warehouses] = await Promise.all([api('/products'), api('/warehouses')]);
  const actCol = can('edit:catalog', 'delete:records')
    ? [{ label: '', html: (r, i) => acts(i, { edit: can('edit:catalog'), remove: can('delete:records') }) }] : [];
  view.innerHTML = `
    <h1>Products &amp; warehouses</h1><p class="sub">Every quantity is counted in the product's unit.</p>
    <div class="grid g2">
      <div class="card"><h2>Products</h2>
        ${can('edit:catalog') ? `<form class="row" id="fp"><label>Name<input name="name" required></label>
          <label>Unit<input name="unit" value="KG" size="5" required></label>
          <label>Sale price ৳<input name="sale_price" type="number" step="0.01" min="0" placeholder="not for sale" style="width:120px"></label><button>Add</button></form>
        <br>` : ''}<div id="plist">${table([{ label: 'ID', key: 'product_id' }, { label: 'Name', key: 'name' }, { label: 'Unit', key: 'unit' },
          { label: 'Sale price', num: true, html: (r) => (r.sale_price === null ? '<span class="muted">not for sale</span>' : tk(r.sale_price)) },
          { label: 'In stock', num: true, html: (r) => n(r.stock) }, ...actCol], products)}</div>
      </div>
      <div class="card"><h2>Warehouses</h2>
        ${can('edit:catalog') ? `<form class="row" id="fw"><label>Name<input name="name" required></label>
          <label>Address<input name="address"></label><button>Add</button></form>
        <br>` : ''}<div id="wlist">${table([{ label: 'ID', key: 'warehouse_id' }, { label: 'Name', key: 'name' }, { label: 'Address', key: 'address' },
          { label: 'Batches', num: true, key: 'batches' }, ...actCol], warehouses)}</div>
      </div>
    </div>`;
  bindActs(document.getElementById('plist'), products, (p) => openEdit('Edit product', `
      <label>Name<input name="name" value="${val(p.name)}" required></label>
      <label>Unit<input name="unit" value="${val(p.unit)}" required></label>
      <label>Sale price per unit ৳<input name="sale_price" type="number" step="0.01" min="0" value="${val(p.sale_price)}" placeholder="empty = customers can't order it"></label>`,
    (d) => put('/products/' + p.product_id, d), 'Product updated.'),
  (p) => confirmDelete(`product "${p.name}"`, '/products/' + p.product_id));
  bindActs(document.getElementById('wlist'), warehouses, (w) => openEdit('Edit warehouse', `
      <label>Name<input name="name" value="${val(w.name)}" required></label>
      <label>Address<input name="address" value="${val(w.address)}"></label>`,
    (d) => put('/warehouses/' + w.warehouse_id, d), 'Warehouse updated.'),
  (w) => confirmDelete(`warehouse "${w.name}"`, '/warehouses/' + w.warehouse_id));
  if (can('edit:catalog')) {
    onSubmit(document.getElementById('fp'), (d) => post('/products', d), 'Product added.');
    onSubmit(document.getElementById('fw'), (d) => post('/warehouses', d), 'Warehouse added.');
  }
}

async function users() {
  // Lowest ID first (the server sorts too; this also works before a server restart)
  const rows = (await api('/users')).sort((a, b) => a.user_id - b.user_id);
  const isOwner = currentUser.role === 'OWNER';
  // Only an owner can hand out (or take away) the Owner role
  const givable = ROLES.filter((r) => r !== 'OWNER' || isOwner);
  const pending = rows.filter((r) => r.role === 'PENDING');
  const customers = rows.filter((r) => r.role === 'CUSTOMER');
  const staff = rows.filter((r) => r.role !== 'PENDING' && r.role !== 'CUSTOMER');
  const roleCell = (u) => {
    const locked = u.user_id === currentUser.user_id || (u.role === 'OWNER' && !isOwner);
    if (locked) return badge(u.role) + (u.user_id === currentUser.user_id ? ' <span class="muted">(you)</span>' : '');
    return `<form class="row setrole" data-id="${u.user_id}">
      <select name="role">${u.role === 'PENDING' ? '<option value="">Choose a role…</option>' : ''}
        ${givable.map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${roleName(r)}</option>`).join('')}</select>
      <button class="small ${u.role === 'PENDING' ? '' : 'ghost'}">${u.role === 'PENDING' ? 'Approve' : 'Save'}</button></form>`;
  };
  view.innerHTML = `
    <h1>Users</h1><p class="sub">Staff and what their role lets them do. A role change applies straight away.</p>
    ${pending.length ? `<div class="card" style="border-color:#f5d48a"><h2>Waiting for approval (${pending.length})</h2>
      <p class="muted" style="margin-top:0">These people signed up and can't see anything until you give them a role.</p>
      <div id="plist">${table([{ label: 'ID', key: 'user_id' }, { label: 'Name', key: 'name' }, { label: 'Email', key: 'email' }, { label: 'Give role', html: roleCell },
        { label: '', html: (r, i) => acts(i, { remove: true }) }], pending)}</div></div>` : ''}
    <div class="card"><h2>Add a user</h2>
      ${REQ_NOTE}
      <form class="row" id="f"><label><span>Name ${REQ}</span><input name="name" required aria-required="true"></label>
        <label>Role<select name="role">${givable.map((r) => `<option value="${r}" ${r === 'CLERK' ? 'selected' : ''}>${roleName(r)}</option>`).join('')}</select></label>
        <label>Email (for sign in)<input name="email" type="email" placeholder="optional, name${EMAIL_DOMAIN}" ${EMAIL_ATTRS}></label>
        <label>Password<input name="password" type="password" minlength="6" placeholder="optional" autocomplete="new-password"></label>
        <button>Add user</button></form>
      <p class="muted" style="margin:10px 0 0;font-size:13px">Leave email and password empty for staff who don't need to sign in.</p></div>
    <div class="card" id="ulist">${table([{ label: 'ID', key: 'user_id' }, { label: 'Name', key: 'name' },
      { label: 'Sign-in email', html: (r) => (r.email ? esc(r.email) : '<span class="muted">no login</span>') },
      { label: 'Role', html: roleCell },
      { label: '', html: (r, i) => acts(i, { edit: !(r.role === 'OWNER' && !isOwner),
          remove: r.user_id !== currentUser.user_id && !(r.role === 'OWNER' && !isOwner) }) }], staff)}</div>
    <div class="card"><h2>Customer logins (${customers.length})</h2>
      <p class="muted" style="margin-top:0">Customers sign up themselves and can only see and order for their own business.</p>
      <div id="clist">${table([{ label: 'ID', key: 'user_id' }, { label: 'Name', key: 'name' }, { label: 'Email', key: 'email' }, { label: 'Business', key: 'party_name' },
        { label: '', html: (r, i) => acts(i, { edit: true, remove: true }) }], customers, { empty: 'No customers have signed up yet.' })}</div></div>
    <div class="card"><h2>What each role can do</h2>${table([
      { label: 'Role', html: (r) => badge(r[0]) }, { label: 'Access', html: (r) => r[1] }], ROLE_HELP)}</div>`;
  onSubmit(document.getElementById('f'), (d) => post('/users', d), 'User added.');
  const delUser = (u) => confirmDelete(`user "${u.name}"`, '/users/' + u.user_id);
  bindActs(document.getElementById('ulist'), staff, (u) => openEdit('Edit user', `
      ${REQ_NOTE}
      <label><span>Name ${REQ}</span><input name="name" value="${val(u.name)}" required aria-required="true"></label>
      <label>Sign-in email<input name="email" type="email" value="${val(u.email)}" placeholder="empty = can't sign in"></label>
      <p class="muted" style="margin:0;font-size:13px">A new email must end with ${EMAIL_DOMAIN}.</p>
      <label>New password<input name="password" type="password" minlength="6" autocomplete="new-password" placeholder="leave empty to keep the current one"></label>
      <p class="muted" style="margin:0;font-size:13px">Change the role from the Role column.</p>`,
    (d) => put('/users/' + u.user_id, d), 'User updated.'), delUser);
  bindActs(document.getElementById('clist'), customers, (u) => openEdit('Edit customer login', `
      ${REQ_NOTE}
      <label><span>Name ${REQ}</span><input name="name" value="${val(u.name)}" required aria-required="true"></label>
      <label>Sign-in email<input name="email" type="email" value="${val(u.email)}" placeholder="empty = can't sign in"></label>
      <p class="muted" style="margin:0;font-size:13px">A new email must end with ${EMAIL_DOMAIN}.</p>
      <label>New password<input name="password" type="password" minlength="6" autocomplete="new-password" placeholder="leave empty to keep the current one"></label>`,
    (d) => put('/users/' + u.user_id, d), 'Customer updated.'), delUser);
  const pl = document.getElementById('plist');
  if (pl) bindActs(pl, pending, () => {}, delUser);
  view.querySelectorAll('form.setrole').forEach((f) => onSubmit(f, (d) => {
    if (!d.role) throw new Error('Choose a role first.');
    return post(`/users/${f.dataset.id}/role`, d);
  }, 'Role updated.'));
}

const ROLE_HELP = [
  ['OWNER', 'Everything, including giving the Owner role'],
  ['MANAGER', 'Everything except Owner accounts'],
  ['CLERK', 'Parties, products & warehouses, purchase orders, receiving goods, stock, confirming customer orders'],
  ['DISPATCHER', 'Stock, customer orders (view), creating shipments, allocating stock, dispatching'],
  ['RECEIVER', 'Shipments (view), confirming receipt, inspections (view)'],
  ['INSPECTOR', 'Shipments (view), recording inspections, raising claims'],
  ['FINANCE', 'Purchase and customer orders, shipments (view), reviewing and settling claims'],
  ['CUSTOMER', 'Their own business only: ordering, tracking orders, confirming deliveries'],
  ['PENDING', 'Nothing until approved']
];

async function orders() {
  const edit = can('edit:orders');
  const [rows, suppliers, products] = await Promise.all([api('/purchase-orders'),
    edit ? api('/parties?role=SUPPLIER') : [], edit ? api('/products') : []]);
  const lineHtml = () => `<div class="line">
      <select name="product_id" required>${options(products, 'product_id', (p) => `${p.name} (${p.unit})`, 'Product…')}</select>
      <input name="qty" type="number" step="0.01" min="0.01" placeholder="Quantity" required>
      <input name="unit_cost" type="number" step="0.01" min="0" placeholder="Unit cost ৳" required></div>`;
  view.innerHTML = `
    <h1>Purchase orders</h1><p class="sub">What was bought, from whom, and how much has arrived.</p>
    ${edit ? `<div class="card"><h2>New purchase order</h2>
      <form id="f">
        <div class="row" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">
          <label>PO number<input name="po_no" placeholder="PO-004" required></label>
          <label>Supplier<select name="supplier_id" required>${options(suppliers, 'party_id', (s) => s.name, 'Choose…')}</select></label>
          <label>Order date<input type="date" name="order_date" value="${today()}" required></label>
        </div>
        <div class="lines" id="lines">${lineHtml()}</div>
        <button type="button" class="ghost small" id="addLine">+ Add product line</button>
        <button style="margin-left:8px">Create order</button>
      </form></div>` : ''}
    <div class="card" id="list">${table([
      { label: 'PO', key: 'po_no' }, { label: 'Supplier', key: 'supplier' }, { label: 'Date', key: 'order_date' },
      { label: 'Status', html: (r) => badge(r.status) },
      { label: 'Ordered', num: true, html: (r) => n(r.ordered_qty) },
      { label: 'Received', num: true, html: (r) => n(r.received_qty) },
      { label: 'Value', num: true, html: (r) => tk(r.order_value) }
    ], rows, { onRow: true })}</div>`;
  bindRows(document.getElementById('list'), rows, (r) => (location.hash = '#/orders/' + encodeURIComponent(r.po_no)));
  if (!edit) return;
  document.getElementById('addLine').onclick = () => document.getElementById('lines').insertAdjacentHTML('beforeend', lineHtml());
  onSubmit(document.getElementById('f'), (d, form) => {
    const lines = [...form.querySelectorAll('.line')].map((l) => ({
      product_id: l.querySelector('[name=product_id]').value,
      qty: l.querySelector('[name=qty]').value,
      unit_cost: l.querySelector('[name=unit_cost]').value
    }));
    return post('/purchase-orders', { po_no: d.po_no, supplier_id: d.supplier_id, order_date: d.order_date, lines });
  }, 'Purchase order created.');
}

async function orderDetail(po) {
  const canReceive = can('receive:orders');
  const [o, warehouses] = await Promise.all([api('/purchase-orders/' + encodeURIComponent(po)),
    canReceive ? api('/warehouses') : []]);
  const open = ['SUBMITTED', 'PARTIALLY_RECEIVED'].includes(o.status);
  const remaining = o.lines.filter((l) => l.qty - l.received_qty > 0);
  view.innerHTML = `
    <p><a href="#/orders">← Purchase orders</a></p>
    <h1>${esc(o.po_no)} ${badge(o.status)}</h1>
    <p class="sub">Supplier: <b>${esc(o.supplier)}</b> · Ordered on ${esc(o.order_date)}</p>
    <div class="card"><h2>Order lines</h2>${table([
      { label: 'Product', key: 'product' }, { label: 'Ordered', num: true, html: (l) => `${n(l.qty)} ${esc(l.unit)}` },
      { label: 'Received', num: true, html: (l) => n(l.received_qty) },
      { label: 'Still expected', num: true, html: (l) => n(l.qty - l.received_qty) },
      { label: 'Unit cost', num: true, html: (l) => tk(l.unit_cost) }], o.lines)}</div>
    ${canReceive && open && remaining.length ? `<div class="card"><h2>Receive goods</h2>
      <p class="muted">Enter what passed inspection (accepted) and what did not (rejected). Rejected stock is not available to ship.</p>
      <form class="row" id="f">
        <label>Product<select name="product_id" required>${options(remaining, 'product_id', (l) => `${l.product} (${n(l.qty - l.received_qty)} left)`)}</select></label>
        <label>Warehouse<select name="warehouse_id" required>${options(warehouses, 'warehouse_id', (w) => w.name)}</select></label>
        <label>Batch code<input name="batch_code" placeholder="B-004" required></label>
        <label>Accepted<input name="accepted_qty" type="number" step="0.01" min="0" required></label>
        <label>Rejected<input name="rejected_qty" type="number" step="0.01" min="0" value="0"></label>
        <button>Receive</button>
      </form></div>` : ''}
    <div class="card"><h2>Batches received</h2>${table([
      { label: 'Batch', key: 'batch_code' }, { label: 'Product', key: 'product' }, { label: 'Warehouse', key: 'warehouse' },
      { label: 'Accepted', num: true, html: (b) => n(b.accepted_qty) }, { label: 'Rejected', num: true, html: (b) => n(b.rejected_qty) },
      { label: 'Left now', num: true, html: (b) => n(b.quantity) }, { label: 'Status', html: (b) => badge(b.status) }
    ], o.batches, { empty: 'Nothing received yet.' })}</div>
    ${open && can('edit:orders') ? '<button class="danger" id="cancel">Cancel order</button>' : ''}`;
  // Edit / delete only before any goods have been received against the order
  const untouched = o.batches.length === 0;
  const head = document.createElement('div');
  head.className = 'headacts';
  head.innerHTML = (untouched && o.status === 'SUBMITTED' && can('edit:orders') ? '<button class="ghost small" id="editpo">Edit order</button>' : '')
    + (untouched && can('delete:records') ? '<button class="danger small" id="delpo">Delete order</button>' : '');
  view.querySelector('.sub').after(head);
  const ep = document.getElementById('editpo');
  if (ep) ep.onclick = async () => {
    const [suppliers, products] = await Promise.all([api('/parties?role=SUPPLIER'), api('/products')]);
    const line = (l = {}) => `<div class="line">
        <select name="product_id" required>${options(products, 'product_id', (p) => `${p.name} (${p.unit})`, 'Product…')}</select>
        <input name="qty" type="number" step="0.01" min="0.01" placeholder="Quantity" value="${val(l.qty)}" required style="width:110px">
        <input name="unit_cost" type="number" step="0.01" min="0" placeholder="Unit cost ৳" value="${val(l.unit_cost)}" required style="width:120px">
        <button type="button" class="danger icon" data-rm>✕</button></div>`;
    openEdit(`Edit ${o.po_no}`, `
      <label>Supplier<select name="supplier_id" required>${options(suppliers, 'party_id', (p) => p.name)}</select></label>
      <label>Order date<input type="date" name="order_date" value="${val(o.order_date)}" required></label>
      <div class="lines" id="elines">${o.lines.map(line).join('')}</div>
      <div><button type="button" class="ghost small" id="eadd">+ Add product line</button></div>`,
    (d, form) => put('/purchase-orders/' + encodeURIComponent(po), {
      supplier_id: d.supplier_id, order_date: d.order_date,
      lines: [...form.querySelectorAll('#elines .line')].map((l) => ({
        product_id: l.querySelector('[name=product_id]').value,
        qty: l.querySelector('[name=qty]').value,
        unit_cost: l.querySelector('[name=unit_cost]').value })) }), 'Order updated.');
    const box = document.getElementById('elines');
    document.querySelector('#dlg [name=supplier_id]').value = o.supplier_id;
    box.querySelectorAll('.line').forEach((el, i) => (el.querySelector('select').value = o.lines[i].product_id));
    box.onclick = (e) => { if (e.target.matches('[data-rm]') && box.children.length > 1) e.target.parentElement.remove(); };
    document.getElementById('eadd').onclick = () => box.insertAdjacentHTML('beforeend', line());
  };
  const dp = document.getElementById('delpo');
  if (dp) dp.onclick = () => confirmDelete(`purchase order ${o.po_no}`, '/purchase-orders/' + encodeURIComponent(po),
    () => (location.hash = '#/orders'));
  if (canReceive && open && remaining.length) onSubmit(document.getElementById('f'), (d) => post(`/purchase-orders/${encodeURIComponent(po)}/receive`, d), 'Goods received and batch created.');
  const c = document.getElementById('cancel');
  if (c) c.onclick = async () => {
    try { await post(`/purchase-orders/${encodeURIComponent(po)}/status`, { status: 'CANCELLED' }); toast('Order cancelled.'); route(); }
    catch (e) { toast(e.message, false); }
  };
}

async function stock() {
  const rows = await api('/batches');
  view.innerHTML = `
    <h1>Stock</h1><p class="sub">Every batch received. "Left now" goes down as stock is allocated to shipments.</p>
    <div class="card">${table([
      { label: 'Batch', key: 'batch_code' }, { label: 'Product', key: 'product' }, { label: 'Warehouse', key: 'warehouse' },
      { label: 'From PO', html: (b) => (can('view:orders') ? `<a href="#/orders/${encodeURIComponent(b.po_no)}">${esc(b.po_no)}</a>` : esc(b.po_no)) },
      { label: 'Accepted', num: true, html: (b) => n(b.accepted_qty) }, { label: 'Rejected', num: true, html: (b) => n(b.rejected_qty) },
      { label: 'Left now', num: true, html: (b) => `<b>${n(b.quantity)}</b> ${esc(b.unit)}` }, { label: 'Status', html: (b) => badge(b.status) }
    ], rows)}</div>`;
}

async function shipments() {
  const edit = can('edit:shipments');
  const [rows, buyers] = await Promise.all([api('/shipments'), edit ? api('/parties?role=BUYER') : []]);
  view.innerHTML = `
    <h1>Shipments</h1><p class="sub">Create a shipment, then open it to allocate stock, dispatch and confirm receipt.</p>
    ${edit ? `<div class="card"><h2>New shipment</h2>
      <form class="row" id="f">
        <label>Shipment number<input name="shipment_no" placeholder="SH-003" required></label>
        <label>Buyer<select name="buyer_id" required>${options(buyers, 'party_id', (b) => b.name, 'Choose…')}</select></label>
        <label>Destination<input name="destination" required></label>
        <button>Create</button></form></div>` : ''}
    <div class="card" id="list">${table([
      { label: 'Shipment', key: 'shipment_no' }, { label: 'Buyer', key: 'buyer' }, { label: 'Destination', key: 'destination' },
      { label: 'Status', html: (r) => badge(r.status) },
      { label: 'Allocated', num: true, html: (r) => n(r.allocated_qty) },
      { label: 'Sent', num: true, html: (r) => n(r.sent_qty) },
      { label: 'Received', num: true, html: (r) => n(r.received_qty) },
      { label: 'Shortage', num: true, html: (r) => (r.shortage_qty > 0 ? `<b style="color:var(--bad)">${n(r.shortage_qty)}</b>` : n(r.shortage_qty)) }
    ], rows, { onRow: true })}</div>`;
  bindRows(document.getElementById('list'), rows, (r) => (location.hash = '#/shipments/' + encodeURIComponent(r.shipment_no)));
  if (edit) onSubmit(document.getElementById('f'), async (d) => {
    await post('/shipments', d);
    location.hash = '#/shipments/' + encodeURIComponent(d.shipment_no);
  }, 'Shipment created. Now allocate stock.');
}

async function shipmentDetail(no) {
  const enc = encodeURIComponent(no);
  const edit = can('edit:shipments');
  const [s, batches] = await Promise.all([api('/shipments/' + enc), edit ? api('/batches?active=1') : []]);
  const order = ['DRAFT', 'ALLOCATED', 'DISPATCHED', 'RECEIVED', 'CLOSED'];
  const at = { PENDING_RECONCILIATION: 3, RECONCILED: 3 }[s.status] ?? order.indexOf(s.status);
  const steps = order.map((st, i) => `<div class="step ${i < at ? 'done' : i === at ? 'now' : ''}">${i + 1}. ${st[0] + st.slice(1).toLowerCase()}</div>`).join('');
  const allocated = s.allocations.reduce((a, b) => a + b.allocated_qty, 0);

  view.innerHTML = `
    <p><a href="#/shipments">← Shipments</a></p>
    <h1>${esc(s.shipment_no)} ${badge(s.status)}</h1>
    <p class="sub">To <b>${esc(s.buyer)}</b> · ${esc(s.destination)}${s.so_id ? ` · For customer order ${can('view:sales')
      ? `<a href="#/sales/${s.so_id}">${soNo(s.so_id)}</a>` : soNo(s.so_id)}` : ''}</p>
    <div class="steps">${steps}</div>

    <div class="card"><h2>Handover: two separate records</h2>
      <div class="handover">
        <div class="side-box"><span class="muted">Sender declared</span><b>${n(s.sent_qty)}</b>
          <span class="muted">${s.dispatched_by_name ? 'by ' + esc(s.dispatched_by_name) + ' · ' + esc(s.sent_at) : 'not dispatched yet'}</span></div>
        <div class="side-box"><span class="muted">Receiver counted</span><b>${n(s.received_qty)}</b>
          <span class="muted">${s.received_by_name ? 'by ' + esc(s.received_by_name) : 'not received yet'}</span></div>
        <div class="side-box ${s.shortage_qty > 0 ? 'gap' : ''}"><span class="muted">Unexplained shortage</span><b>${n(s.shortage_qty)}</b>
          <span class="muted">sent − received, assigned to no one</span></div>
      </div>
      <div id="actions"></div>
    </div>

    <div class="card" id="alist"><h2>Stock allocated (${n(allocated)})</h2>
      ${table([{ label: 'Batch', key: 'batch_code' }, { label: 'Product', key: 'product' },
        { label: 'Allocated', num: true, html: (a) => `${n(a.allocated_qty)} ${esc(a.unit)}` },
        ...(edit && s.status === 'ALLOCATED' ? [{ label: '', html: (a, i) => `<button type="button" class="danger icon" data-del="${i}">Remove</button>` }] : [])],
        s.allocations, { empty: 'No stock allocated yet.' })}
    </div>

    <div class="grid g2">
      ${s.inspections ? `<div class="card"><div class="cardhead"><h2>Inspections</h2>${can('edit:inspections') ? '<a href="#/inspections">Add →</a>' : ''}</div>
        ${table([{ label: 'Result', html: (i) => badge(i.result) }, { label: 'Inspector', key: 'inspector' },
          { label: 'Evidence', html: (i) => (i.photo_url ? `<a href="${esc(i.photo_url)}" target="_blank" rel="noopener">photo</a>` : '—') }],
          s.inspections, { empty: 'No inspections.' })}</div>` : ''}
      ${s.claims ? `<div class="card"><div class="cardhead"><h2>Claims</h2><a href="#/claims">Open claims page →</a></div>
        ${table([{ label: '#', key: 'claim_id' }, { label: 'Type', key: 'claim_type' },
          { label: 'Qty', num: true, html: (c) => n(c.disputed_qty) }, { label: 'Status', html: (c) => badge(c.status) },
          { label: 'Settled', num: true, html: (c) => tk(c.amount) }], s.claims, { empty: 'No claims.' })}</div>` : ''}
    </div>`;

  // Edit / delete while the shipment hasn't left yet
  const notLeft = ['DRAFT', 'ALLOCATED'].includes(s.status);
  const head = document.createElement('div');
  head.className = 'headacts';
  head.innerHTML = (notLeft && edit ? '<button class="ghost small" id="editsh">Edit shipment</button>' : '')
    + (notLeft && can('delete:records') ? '<button class="danger small" id="delsh">Delete shipment</button>' : '');
  view.querySelector('.sub').after(head);
  const es = document.getElementById('editsh');
  if (es) es.onclick = async () => {
    const buyers = await api('/parties?role=BUYER');
    openEdit(`Edit ${s.shipment_no}`, `
      <label>Buyer<select name="buyer_id" required>${options(buyers, 'party_id', (b) => b.name)}</select></label>
      <label>Destination<input name="destination" value="${val(s.destination)}" required></label>`,
    (d) => put('/shipments/' + enc, d), 'Shipment updated.');
    document.querySelector('#dlg [name=buyer_id]').value = s.buyer_id;
  };
  const ds = document.getElementById('delsh');
  if (ds) ds.onclick = () => confirmDelete(`shipment ${s.shipment_no}` + (allocated ? ` (its ${n(allocated)} allocated stock goes back to the batches)` : ''),
    '/shipments/' + enc, () => (location.hash = '#/shipments'));
  bindActs(document.getElementById('alist'), s.allocations, () => {}, (a) =>
    confirmDelete(`the allocation of ${n(a.allocated_qty)} from ${a.batch_code} (the stock goes back to the batch)`,
      `/shipments/${enc}/allocations/${encodeURIComponent(a.batch_code)}`));

  const box = document.getElementById('actions');
  const me = esc(currentUser.name);
  const waiting = (who) => `<p class="muted" style="margin-top:14px">Waiting for ${who}.</p>`;

  if (['DRAFT', 'ALLOCATED'].includes(s.status)) {
    const canDispatch = s.status === 'ALLOCATED' && can('dispatch:shipments');
    box.innerHTML = `
      ${edit ? `<h2 style="margin-top:14px">Allocate stock</h2>
      <form class="row" id="fa">
        <label>Batch<select name="batch_code" required>${options(batches, 'batch_code', (b) => `${b.batch_code} · ${b.product} · ${n(b.quantity)} ${b.unit} available`, 'Choose…')}</select></label>
        <label>Quantity<input name="qty" type="number" step="0.01" min="0.01" required></label>
        <button>Allocate</button>
      </form>` : ''}
      ${canDispatch ? `
      <h2 style="margin-top:18px">Dispatch (sender confirms)</h2>
      <form class="row" id="fd">
        <label>Sent quantity<input name="sent_qty" type="number" step="0.01" min="0.01" value="${allocated}" required></label>
        <button>Dispatch as ${me}</button>
      </form>` : ''}
      ${!edit && !canDispatch ? waiting('a dispatcher to allocate stock and dispatch') : ''}`;
    if (edit) onSubmit(document.getElementById('fa'), (d) => post(`/shipments/${enc}/allocate`, d), 'Stock allocated and held.');
    if (canDispatch) onSubmit(document.getElementById('fd'), (d) => post(`/shipments/${enc}/dispatch`, d), 'Shipment dispatched.');
  } else if (s.status === 'DISPATCHED' && !can('receive:shipments')) {
    box.innerHTML = waiting('the receiver to count and confirm');
  } else if (s.status === 'DISPATCHED' && s.dispatched_by === currentUser.user_id) {
    box.innerHTML = waiting('someone else to confirm receipt (you dispatched this one)');
  } else if (s.status === 'DISPATCHED') {
    box.innerHTML = `
      <h2 style="margin-top:14px">Confirm receipt (receiver counts)</h2>
      <form class="row" id="fr">
        <label>Physically received<input name="received_qty" id="rq" type="number" step="0.01" min="0" required></label>
        <button>Confirm receipt as ${me}</button>
      </form>
      <div class="live" id="live">Shortage: —</div>`;
    const rq = document.getElementById('rq'), live = document.getElementById('live');
    rq.addEventListener('input', () => {
      const v = Number(rq.value);
      if (rq.value === '') { live.textContent = 'Shortage: —'; live.className = 'live'; return; }
      const gap = s.sent_qty - v;
      live.textContent = gap < 0 ? `Received is more than the ${n(s.sent_qty)} sent. Check the count.`
        : `Shortage: ${n(gap)} (sent ${n(s.sent_qty)} − received ${n(v)})`;
      live.className = 'live' + (gap !== 0 ? ' bad' : '');
    });
    onSubmit(document.getElementById('fr'), (d) => post(`/shipments/${enc}/receive`, d), 'Receipt confirmed.');
  } else if (['RECONCILED', 'PENDING_RECONCILIATION'].includes(s.status) && edit) {
    box.innerHTML = `<p style="margin-top:12px">${s.status === 'RECONCILED' ? 'Sent and received match.' :
      'There is a gap. Add an inspection or raise a claim, then close the shipment.'}</p>
      <button class="ghost" id="close">Close shipment</button>`;
    document.getElementById('close').onclick = async () => {
      try { await post(`/shipments/${enc}/close`); toast('Shipment closed.'); route(); } catch (e) { toast(e.message, false); }
    };
  }
}

async function inspections() {
  const edit = can('edit:inspections');
  const [rows, ships] = await Promise.all([api('/inspections'), edit ? api('/shipments') : []]);
  view.innerHTML = `
    <h1>Inspections</h1><p class="sub">Record the condition of goods, with a photo link as evidence.</p>
    ${edit ? `<div class="card"><h2>New inspection</h2>
      <form class="row" id="f">
        <label>Shipment<select name="shipment_no" required>${options(ships, 'shipment_no', (s) => `${s.shipment_no} · ${s.buyer}`, 'Choose…')}</select></label>
        <label>Result<select name="result">${['PASS', 'FAIL', 'DAMAGED', 'DOWNGRADED'].map((r) => `<option>${r}</option>`).join('')}</select></label>
        <label>Photo link (optional)<input name="photo_url" type="url" placeholder="https://…"></label>
        <button>Save as ${esc(currentUser.name)}</button></form></div>` : ''}
    <div class="card" id="list">${table([
      { label: '#', key: 'inspection_id' },
      { label: 'Shipment', html: (i) => `<a href="#/shipments/${encodeURIComponent(i.shipment_no)}">${esc(i.shipment_no)}</a>` },
      { label: 'Result', html: (i) => badge(i.result) }, { label: 'Inspector', key: 'inspector' },
      { label: 'When', key: 'inspected_at' },
      { label: 'Evidence', html: (i) => (i.photo_url ? `<a href="${esc(i.photo_url)}" target="_blank" rel="noopener">photo</a>` : '—') },
      ...(can('edit:inspections', 'delete:records') ? [{ label: '', html: (r, i) => acts(i, { edit: edit, remove: can('delete:records') }) }] : [])
    ], rows)}</div>`;
  bindActs(document.getElementById('list'), rows, (x) => openEdit(`Edit inspection #${x.inspection_id}`, `
      <label>Result<select name="result">${['PASS', 'FAIL', 'DAMAGED', 'DOWNGRADED'].map((r) => `<option ${r === x.result ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label>Photo link<input name="photo_url" type="url" value="${val(x.photo_url)}" placeholder="https://…"></label>`,
    (d) => put('/inspections/' + x.inspection_id, d), 'Inspection updated.'),
  (x) => confirmDelete(`inspection #${x.inspection_id}`, '/inspections/' + x.inspection_id));
  if (edit) onSubmit(document.getElementById('f'), (d) => post('/inspections', d), 'Inspection saved.');
}

async function claims() {
  const raise = can('edit:claims'), review = can('review:claims'), settle = can('settle:claims');
  const [rows, ships] = await Promise.all([api('/claims'), raise ? api('/shipments') : []]);
  const sent = ships.filter((s) => s.sent_qty);
  const NEXT = { OPEN: ['UNDER_REVIEW', 'REJECTED'], UNDER_REVIEW: ['RESOLVED', 'REJECTED'] };
  view.innerHTML = `
    <h1>Claims</h1><p class="sub">Disputes about a shipment. Claims never change the original sent and received numbers.</p>
    ${raise ? `<div class="card"><h2>Raise a claim</h2>
      <form class="row" id="f">
        <label>Shipment<select name="shipment_no" required>${options(sent, 'shipment_no', (s) => `${s.shipment_no} · shortage ${n(s.shortage_qty)}`, 'Choose…')}</select></label>
        <label>Type<select name="claim_type">${['SHORTAGE', 'DAMAGE', 'QUALITY', 'OTHER'].map((t) => `<option>${t}</option>`).join('')}</select></label>
        <label>Disputed quantity<input name="disputed_qty" type="number" step="0.01" min="0.01" required></label>
        <button>Raise claim</button></form></div>` : ''}
    <div class="card">${table([
      { label: '#', key: 'claim_id' },
      { label: 'Shipment', html: (c) => `<a href="#/shipments/${encodeURIComponent(c.shipment_no)}">${esc(c.shipment_no)}</a>` },
      { label: 'Buyer', key: 'buyer' }, { label: 'Type', key: 'claim_type' },
      { label: 'Qty', num: true, html: (c) => n(c.disputed_qty) }, { label: 'Status', html: (c) => badge(c.status) },
      { label: 'Action', html: (c) => {
        if (c.status === 'RESOLVED' && !settle) return '<span class="muted">waiting for finance</span>';
        if (c.status === 'RESOLVED') {
          return `<form class="row settle" data-id="${c.claim_id}">
            <input name="amount" type="number" step="0.01" min="0" placeholder="Amount ৳" required style="width:120px">
            <input name="settled_on" type="date" value="${today()}" required>
            <button class="small">Settle</button></form>`;
        }
        if (c.status === 'SETTLED') return `${tk(c.amount)} on ${esc(c.settled_on)}`;
        if (!review) return NEXT[c.status] ? '<span class="muted">waiting for review</span>' : '—';
        return (NEXT[c.status] || []).map((s) =>
          `<button class="small ${s === 'REJECTED' ? 'danger' : 'ghost'}" data-id="${c.claim_id}" data-s="${s}">${s.replace('_', ' ').toLowerCase()}</button>`).join(' ') || '—';
      } },
      ...(raise || can('delete:records') ? [{ label: '', html: (c, i) => acts(i, {
        edit: raise && c.status === 'OPEN', remove: can('delete:records') && ['OPEN', 'REJECTED'].includes(c.status) }) }] : [])
    ], rows)}</div>`;
  bindActs(view, rows, (c) => openEdit(`Edit claim #${c.claim_id}`, `
      <label>Type<select name="claim_type">${['SHORTAGE', 'DAMAGE', 'QUALITY', 'OTHER'].map((t) => `<option ${t === c.claim_type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Disputed quantity<input name="disputed_qty" type="number" step="0.01" min="0.01" value="${val(c.disputed_qty)}" required></label>`,
    (d) => put('/claims/' + c.claim_id, d), 'Claim updated.'),
  (c) => confirmDelete(`claim #${c.claim_id}`, '/claims/' + c.claim_id));
  if (raise) onSubmit(document.getElementById('f'), (d) => post('/claims', d), 'Claim raised.');
  view.querySelectorAll('button[data-s]').forEach((b) => (b.onclick = async () => {
    try { await post(`/claims/${b.dataset.id}/status`, { status: b.dataset.s }); toast('Claim updated.'); route(); }
    catch (e) { toast(e.message, false); }
  }));
  view.querySelectorAll('form.settle').forEach((f) => onSubmit(f, (d) => post(`/claims/${f.dataset.id}/settle`, d), 'Claim settled.'));
}

// ---------- customer orders (customer side and staff side) ----------

// Words a customer understands for a shipment's status
const DELIVERY = { DRAFT: 'Being prepared', ALLOCATED: 'Being prepared', DISPATCHED: 'On the way',
  RECONCILED: 'Delivered', PENDING_RECONCILIATION: 'Delivered', CLOSED: 'Delivered' };
const delivered = (st) => ['RECONCILED', 'PENDING_RECONCILIATION', 'CLOSED'].includes(st);

async function shop() {
  const [products, mine] = await Promise.all([api('/shop/products'), api('/my/orders')]);
  const lastAddress = mine.length ? mine[0].delivery_address : '';
  view.innerHTML = `
    <h1>Order seafood</h1>
    <p class="sub">Ordering for <b>${esc(currentUser.party_name)}</b>. Enter how much you want of each product. We confirm every order before it ships.</p>
    <form class="card shop" id="f">
      ${table([
        { label: 'Product', key: 'name' },
        { label: 'Price', num: true, html: (p) => `${tk(p.sale_price)} / ${esc(p.unit)}` },
        { label: 'In stock now', num: true, html: (p) => (p.in_stock > 0 ? `${n(p.in_stock)} ${esc(p.unit)}` : '<span class="muted">out of stock</span>') },
        { label: 'Quantity', num: true, html: (p, i) => `<input class="qty" name="qty_${i}" type="number" step="0.01" min="0" max="${p.in_stock}"
            placeholder="0" aria-label="Quantity of ${esc(p.name)} in ${esc(p.unit)}" ${p.in_stock > 0 ? '' : 'disabled'}>` },
        { label: 'Line total', num: true, html: (p, i) => `<span data-line="${i}">—</span>` }
      ], products, { empty: 'Nothing is for sale right now. Please check back later.' })}
      <div class="row" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
        <label style="flex:2;min-width:240px">Delivery address<input name="delivery_address" value="${val(lastAddress)}" required></label>
        <label style="flex:1;min-width:200px">Note (optional)<input name="note" maxlength="255" placeholder="e.g. deliver before 7am"></label>
      </div>
      <div class="total"><span>Order total <b id="total">${tk(0)}</b></span>
        <button id="place" ${products.length ? '' : 'disabled'}>Place order</button></div>
    </form>`;
  const form = document.getElementById('f');
  const lines = () => products.map((p, i) => ({ p, qty: Number(form[`qty_${i}`]?.value || 0) }));
  form.addEventListener('input', () => {
    let total = 0;
    lines().forEach(({ p, qty }, i) => {
      const cell = form.querySelector(`[data-line="${i}"]`);
      cell.textContent = qty > 0 ? tk(qty * p.sale_price) : '—';
      cell.style.color = qty > p.in_stock ? 'var(--bad)' : '';
      total += qty > 0 ? qty * p.sale_price : 0;
    });
    document.getElementById('total').textContent = tk(total);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = lines().filter((l) => l.qty > 0);
    if (!picked.length) return toast('Enter a quantity for at least one product.', false);
    const over = picked.find((l) => l.qty > l.p.in_stock);
    if (over) return toast(`Only ${n(over.p.in_stock)} ${over.p.unit} of ${over.p.name} is in stock.`, false);
    const btn = document.getElementById('place');
    btn.disabled = true;
    try {
      const d = formData(form);
      const { so_id } = await post('/my/orders', { delivery_address: d.delivery_address, note: d.note,
        lines: picked.map((l) => ({ product_id: l.p.product_id, qty: l.qty })) });
      toast(`Order ${soNo(so_id)} placed. We'll confirm it soon.`);
      location.hash = '#/my-orders/' + so_id;
    } catch (ex) { toast(ex.message, false); btn.disabled = false; }
  });
}

function orderList(rows, { buyer = false, empty } = {}) {
  return table([
    { label: 'Order', html: (r) => `<b>${soNo(r.so_id)}</b>` },
    ...(buyer ? [{ label: 'Buyer', key: 'buyer' }] : []),
    { label: 'Placed', key: 'order_date' },
    { label: 'Status', html: (r) => badge(r.status) },
    { label: 'Quantity', num: true, html: (r) => n(r.ordered_qty) },
    { label: 'Value', num: true, html: (r) => tk(r.order_value) },
    { label: 'Shipments', num: true, key: 'shipments' }
  ], rows, { onRow: true, empty });
}

async function myOrders() {
  const rows = await api('/my/orders');
  view.innerHTML = `
    <h1>My orders</h1><p class="sub">Orders placed for <b>${esc(currentUser.party_name)}</b>. Open one to track it or confirm a delivery.</p>
    <p><a class="btnlink" href="#/shop">+ New order</a></p>
    <div class="card" id="list">${orderList(rows, { empty: 'You haven\'t placed any orders yet.' })}</div>`;
  bindRows(document.getElementById('list'), rows, (r) => (location.hash = '#/my-orders/' + r.so_id));
}

async function salesOrders() {
  const rows = await api('/sales-orders');
  const waiting = rows.filter((r) => r.status === 'PLACED').length;
  view.innerHTML = `
    <h1>Customer orders</h1>
    <p class="sub">Orders placed by buyers. Confirm or reject new ones, then turn confirmed orders into shipments.
      ${waiting ? `<b style="color:var(--warn)">${waiting} waiting for confirmation.</b>` : ''}</p>
    <div class="card" id="list">${orderList(rows, { buyer: true, empty: 'No customer orders yet.' })}</div>`;
  bindRows(document.getElementById('list'), rows, (r) => (location.hash = '#/sales/' + r.so_id));
}

// One order. customer = true for the buyer's own view, false for staff.
async function orderView(id, customer) {
  const o = await api((customer ? '/my/orders/' : '/sales-orders/') + encodeURIComponent(id));
  const total = o.lines.reduce((a, l) => a + l.qty * l.unit_price, 0);
  const anyDelivered = o.shipments.some((s) => delivered(s.status));
  const anyOnWay = o.shipments.some((s) => s.status === 'DISPATCHED');
  const steps = ['Placed', 'Confirmed', 'On the way', 'Delivered', 'Completed'];
  const at = o.status === 'PLACED' ? 0 : o.status === 'COMPLETED' ? 4 : anyDelivered ? 3 : anyOnWay ? 2 : 1;
  const stopped = ['REJECTED', 'CANCELLED'].includes(o.status);
  const next = customer ? {
    PLACED: 'We have your order and will confirm it soon. You can still cancel it.',
    CONFIRMED: anyOnWay ? 'Your seafood is on the way. When it arrives, weigh it and confirm what you received below.'
      : anyDelivered ? 'Delivered. Thank you!' : 'Confirmed. We are preparing your shipment.',
    COMPLETED: 'This order is complete. Thank you!',
    REJECTED: 'Sorry, we could not accept this order. Please contact us or place a new one.',
    CANCELLED: 'This order was cancelled.'
  }[o.status] : null;
  const back = customer ? '<a href="#/my-orders">← My orders</a>' : '<a href="#/sales">← Customer orders</a>';

  view.innerHTML = `
    <p>${back}</p>
    <h1>${soNo(o.so_id)} ${badge(o.status)}</h1>
    <p class="sub">${customer ? '' : `Buyer: <b>${esc(o.buyer)}</b>${o.buyer_phone ? ' · ' + esc(o.buyer_phone) : ''} · `}Placed ${esc(o.order_date)} by ${esc(o.placed_by_name)}
      <br>Deliver to: <b>${esc(o.delivery_address)}</b>${o.note ? ` · Note: “${esc(o.note)}”` : ''}</p>
    ${stopped ? '' : `<div class="steps">${steps.map((st, i) => `<div class="step ${i < at ? 'done' : i === at ? 'now' : ''}">${i + 1}. ${st}</div>`).join('')}</div>`}
    ${next ? `<p class="note">${next}</p>` : ''}
    <div class="card"><h2>What was ordered</h2>${table([
      { label: 'Product', key: 'product' },
      { label: 'Quantity', num: true, html: (l) => `${n(l.qty)} ${esc(l.unit)}` },
      { label: 'Unit price', num: true, html: (l) => tk(l.unit_price) },
      ...(customer ? [] : [{ label: 'In stock now', num: true, html: (l) => (l.in_stock < l.qty
        ? `<b style="color:var(--bad)">${n(l.in_stock)}</b>` : n(l.in_stock)) }]),
      { label: 'Line total', num: true, html: (l) => tk(l.qty * l.unit_price) }], o.lines)}
      <div class="total"><span>Order total <b>${tk(total)}</b></span></div></div>
    <div class="card"><h2>${customer ? 'Deliveries' : 'Shipments for this order'}</h2>
      ${table([
        { label: 'Shipment', html: (s) => (customer ? esc(s.shipment_no) : `<a href="#/shipments/${encodeURIComponent(s.shipment_no)}">${esc(s.shipment_no)}</a>`) },
        { label: 'Status', html: (s) => (customer ? badge(DELIVERY[s.status] || s.status) : badge(s.status)) },
        ...(customer ? [] : [{ label: 'Allocated', num: true, html: (s) => n(s.allocated_qty) }]),
        { label: 'Sent', num: true, html: (s) => n(s.sent_qty) },
        { label: 'Received', num: true, html: (s) => n(s.received_qty) },
        { label: 'Shortage', num: true, html: (s) => (s.shortage_qty > 0 ? `<b style="color:var(--bad)">${n(s.shortage_qty)}</b>` : n(s.shortage_qty)) }
      ], o.shipments, { empty: customer ? 'Nothing has been sent yet.' : 'No shipment yet.' })}
      <div id="ship-acts"></div></div>
    <div class="headacts" id="acts" style="margin-top:0"></div>`;

  const acts = document.getElementById('acts'), shipActs = document.getElementById('ship-acts');
  const setStatus = (status, msg) => async () => {
    try { await post(`/sales-orders/${o.so_id}/status`, { status }); toast(msg); route(); } catch (e) { toast(e.message, false); }
  };
  const button = (id, label, cls, onclick) => {
    acts.insertAdjacentHTML('beforeend', `<button class="${cls}" id="${id}">${label}</button>`);
    document.getElementById(id).onclick = onclick;
  };

  if (customer) {
    if (o.status === 'PLACED') button('cancel', 'Cancel this order', 'danger', async () => {
      if (!confirm(`Cancel order ${soNo(o.so_id)}?`)) return;
      try { await post(`/my/orders/${o.so_id}/cancel`); toast('Order cancelled.'); route(); } catch (e) { toast(e.message, false); }
    });
    // The customer's own count of what arrived
    o.shipments.filter((s) => s.status === 'DISPATCHED').forEach((s) => {
      shipActs.insertAdjacentHTML('beforeend', `
        <h2 style="margin-top:18px">Confirm delivery of ${esc(s.shipment_no)}</h2>
        <p class="muted" style="margin-top:0">We sent <b>${n(s.sent_qty)}</b>. Weigh what arrived and enter the amount you actually received.</p>
        <form class="row recv" data-no="${esc(s.shipment_no)}" data-sent="${s.sent_qty}">
          <label>Received<input name="received_qty" type="number" step="0.01" min="0" max="${s.sent_qty}" required></label>
          <button>Confirm delivery</button>
          <span class="live"></span>
        </form>`);
    });
    shipActs.querySelectorAll('form.recv').forEach((f) => {
      const live = f.querySelector('.live'), sent = Number(f.dataset.sent);
      f.received_qty.addEventListener('input', () => {
        const v = f.received_qty.value;
        const gap = sent - Number(v);
        live.textContent = v === '' ? '' : gap < 0 ? 'That is more than we sent. Please check.' : gap > 0 ? `Shortage: ${n(gap)}` : 'Matches what we sent.';
        live.className = 'live' + (v !== '' && gap !== 0 ? ' bad' : '');
      });
      onSubmit(f, (d) => post(`/my/shipments/${encodeURIComponent(f.dataset.no)}/receive`, d), 'Thank you. Delivery confirmed.');
    });
    return;
  }

  // Staff actions
  if (can('edit:sales')) {
    if (o.status === 'PLACED') {
      button('confirm', 'Confirm order', '', setStatus('CONFIRMED', 'Order confirmed. Now create a shipment for it.'));
      button('reject', 'Reject', 'danger', setStatus('REJECTED', 'Order rejected.'));
    }
    if (o.status === 'CONFIRMED' && !o.shipments.length) {
      button('cancel', 'Cancel order', 'danger', setStatus('CANCELLED', 'Order cancelled.'));
    }
    if (o.status === 'CONFIRMED' && anyDelivered) {
      button('complete', 'Mark completed', 'ghost', setStatus('COMPLETED', 'Order completed.'));
    }
  }
  if (can('delete:records') && !o.shipments.length) {
    button('delso', 'Delete order', 'danger small', () =>
      confirmDelete(`order ${soNo(o.so_id)}`, '/sales-orders/' + o.so_id, () => (location.hash = '#/sales')));
  }
  if (o.status === 'CONFIRMED' && can('edit:shipments')) {
    shipActs.innerHTML = `
      <h2 style="margin-top:18px">${o.shipments.length ? 'Send another shipment (only for a split delivery)' : 'Create a shipment for this order'}</h2>
      <p class="muted" style="margin-top:0">The buyer and delivery address are copied from the order. You'll allocate stock next.</p>
      <form class="row" id="fs">
        <label>Shipment number<input name="shipment_no" placeholder="SH-003" required></label>
        <button>Create shipment</button>
      </form>`;
    onSubmit(document.getElementById('fs'), async (d) => {
      await post(`/sales-orders/${o.so_id}/shipments`, d);
      location.hash = '#/shipments/' + encodeURIComponent(d.shipment_no);
    }, 'Shipment created. Now allocate stock.');
  }

  // Tell staff whose turn it is, so a role with no buttons here knows why
  const waitingFor = (() => {
    if (o.status === 'PLACED') return can('edit:sales') ? 'Confirm or reject this order. It can be shipped once confirmed.'
      : 'Waiting for a clerk or manager to confirm this order. Then a dispatcher can ship it.';
    if (o.status !== 'CONFIRMED') return null;
    if (!o.shipments.length) return can('edit:shipments') ? null : 'Confirmed. Waiting for a dispatcher to create a shipment.';
    if (o.shipments.some((s) => ['DRAFT', 'ALLOCATED'].includes(s.status))) {
      return 'A shipment is being prepared. ' + (can('edit:shipments', 'dispatch:shipments')
        ? 'Open it above to allocate stock and dispatch.' : 'Waiting for a dispatcher to allocate stock and dispatch.');
    }
    if (anyOnWay) return 'On the way. Waiting for the customer (or a receiver) to confirm what arrived.';
    if (anyDelivered) return can('edit:sales') ? 'Delivered. Mark the order completed when nothing more is to be sent.'
      : 'Delivered. Waiting for a clerk or manager to mark it completed.';
    return null;
  })();
  if (waitingFor) shipActs.insertAdjacentHTML('beforeend', `<p class="note" style="margin-top:14px">${waitingFor}</p>`);
}

// ---------- router ----------
// [hash pattern, page, permission needed to open it]
const routes = [
  [/^#?\/?$/, dashboard, 'view:dashboard'],
  [/^#\/parties$/, parties, 'view:parties'],
  [/^#\/catalog$/, catalog, 'view:catalog'],
  [/^#\/users$/, users, 'manage:users'],
  [/^#\/orders$/, orders, 'view:orders'],
  [/^#\/orders\/(.+)$/, (m) => orderDetail(decodeURIComponent(m[1])), 'view:orders'],
  [/^#\/stock$/, stock, 'view:stock'],
  [/^#\/shipments$/, shipments, 'view:shipments'],
  [/^#\/shipments\/(.+)$/, (m) => shipmentDetail(decodeURIComponent(m[1])), 'view:shipments'],
  [/^#\/inspections$/, inspections, 'view:inspections'],
  [/^#\/claims$/, claims, 'view:claims'],
  [/^#\/sales$/, salesOrders, 'view:sales'],
  [/^#\/sales\/(\d+)$/, (m) => orderView(m[1], false), 'view:sales'],
  [/^#\/shop$/, shop, 'place:orders'],
  [/^#\/my-orders$/, myOrders, 'place:orders'],
  [/^#\/my-orders\/(\d+)$/, (m) => orderView(m[1], true), 'place:orders']
];

async function route() {
  const hash = location.hash || '#/';
  const authHash = /^#\/(login|signup)$/.test(hash);

  // First load: ask the server whether this browser is already signed in.
  if (currentUser === undefined) {
    try { setUser(await api('/auth/me')); } catch { setUser(null); }
  }
  if (!currentUser) {
    if (!authHash) pendingHash = hash;
    return authPage(hash === '#/signup' ? 'signup' : 'login');
  }
  if (authHash) { location.hash = '#/'; return; }
  if (currentUser.role === 'PENDING') return pendingPage();
  // Customers have no dashboard: their home is the order page
  if (/^#?\/?$/.test(hash) && !can('view:dashboard') && can('place:orders')) { location.hash = '#/shop'; return; }

  document.querySelectorAll('#nav a').forEach((a) => {
    const base = a.getAttribute('href');
    a.classList.toggle('active', base === '#/' ? hash === '#/' : hash.startsWith(base));
  });
  for (const [re, page, perm] of routes) {
    const m = hash.match(re);
    if (m) {
      if (!can(perm)) return noAccess();
      try { await (page.length ? page(m) : page()); }
      catch (e) {
        // If the session ended mid-page, api() has already shown the sign-in screen
        if (currentUser) view.innerHTML = `<h1>Something went wrong</h1><p class="muted">${esc(e.message)}</p>`;
      }
      return;
    }
  }
  view.innerHTML = '<h1>Page not found</h1>';
}
window.addEventListener('hashchange', route);
route();
