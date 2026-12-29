'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const addDate = (date, days) => {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const state = {
  user: null,
  authMode: 'login',
  view: 'dashboard',
  dashboard: null,
  books: [],
  members: [],
  authors: [],
  issues: [],
  fines: null,
  reservations: [],
  activity: [],
  reports: null,
  memberPortal: null,
  selectedIssueId: null,
  inspectorTab: 'overview',
  trendDays: 7,
  issueDuration: 14,
  searchTimer: null,
  importType: 'books',
  importRows: null,
  returnDate: today(),
  currentDetail: null
};

const viewMeta = {
  dashboard: { title: 'Dashboard', sub: 'Library Desk' },
  catalog: { title: 'Books', sub: 'Catalog' },
  circulation: { title: 'Circulation', sub: 'Issues & Returns' },
  members: { title: 'Members', sub: 'Member Directory' },
  authors: { title: 'Authors', sub: 'Author Directory' },
  fines: { title: 'Fines', sub: 'Fines Ledger' },
  reservations: { title: 'Reservations', sub: 'Holds & Pickups' },
  reports: { title: 'Reports', sub: 'Analytics & SQL Reports' },
  activity: { title: 'Activity Log', sub: 'Desk History' }
};

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmtDate = v => v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtShortDate = v => v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
const money = v => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusPill = v => `<span class="status-pill status-${esc(String(v).toLowerCase())}">${esc(v)}</span>`;
const empty = (title, copy) => `<div class="empty-state"><strong>${esc(title)}</strong><p>${esc(copy)}</p></div>`;
const loanCode = id => `LN-${String(id).padStart(4, '0')}`;

const isMemberRole = () => state.user?.role === 'Member';

function syncRoleUI() {
  const member = isMemberRole();
  $$('.nav-item').forEach(btn => {
    const v = btn.dataset.view;
    const allowed = !member || v === 'dashboard' || v === 'catalog';
    btn.classList.toggle('hidden', !allowed);
  });
}

function updateGreeting() {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = state.user?.full_name ? state.user.full_name.trim().split(/\s+/)[0] : 'Librarian';
  const el = $('#greeting-title');
  if (el) el.textContent = `${part}, ${name}`;
  const avatar = $('#staff-avatar');
  if (avatar && state.user?.full_name) {
    const parts = state.user.full_name.trim().split(/\s+/);
    avatar.textContent = ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || 'LB';
  }
  const profileHead = $('#profile-head');
  if (profileHead && state.user) {
    profileHead.innerHTML = `<strong>${esc(state.user.full_name)}</strong><small>${esc(state.user.role || 'Librarian')} · ${esc(state.user.email)}</small>`;
  }
  syncRoleUI();
}

function calcEstimatedFine(dueDate, asOf = today()) {
  if (!dueDate) return { days: 0, amount: 0 };
  const days = Math.max(0, Math.floor((new Date(`${asOf}T00:00:00`) - new Date(`${String(dueDate).slice(0, 10)}T00:00:00`)) / 86400000));
  return { days, amount: Math.min(days * 5, 500) };
}

async function api(url, options = {}) {
  const opts = {
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  };
  if (opts.body && typeof opts.body !== 'string' && !(opts.body instanceof FormData)) {
    opts.body = JSON.stringify(opts.body);
  }
  const response = await fetch(url, opts);
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    if (response.status === 401 && !url.startsWith('/api/auth/')) {
      state.user = null;
      showAuthScreen(false, 'Your session expired. Please sign in again.');
    }
    const message = typeof payload === 'object' ? payload.message || 'Request failed.' : payload || 'Request failed.';
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function toast(message, type = 'success', detail = '') {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.innerHTML = `${esc(message)}${detail ? `<small>${esc(detail)}</small>` : ''}`;
  $('#toast-region').appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

function showError(error) {
  if (error.payload?.errors?.length) {
    const preview = $('#import-preview');
    if (preview) {
      preview.innerHTML = `<div class="validation-list"><strong>${esc(error.payload.message || 'Import validation failed')}</strong><br>${error.payload.errors.map(item => `Row ${item.row}: ${esc(item.message)}`).join('<br>')}</div>`;
    }
    const importButton = $('#run-import');
    if (importButton) {
      importButton.disabled = false;
      importButton.textContent = 'Validate & import';
    }
    toast(error.message, 'error', `${error.payload.errors.length} row error(s).`);
  } else {
    toast(error.message || 'Something went wrong.', 'error');
  }
}

function closeSidebar() {
  $('#sidebar')?.classList.remove('open');
  $('#sidebar-backdrop')?.classList.remove('open');
}

function setView(view) {
  if (!viewMeta[view]) return;
  state.view = view;
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const sub = $('#breadcrumb-current');
  if (sub) sub.textContent = viewMeta[view].sub;
  closeSidebar();
  return renderView();
}

async function loadData() {
  const [dashboard, books, members, authors, issues] = await Promise.all([
    api('/api/dashboard'),
    api('/api/books'),
    api('/api/members'),
    api('/api/authors'),
    api('/api/issues?status=All')
  ]);
  Object.assign(state, { dashboard, books, members, authors, issues });
  const activeLoans = issues.filter(i => !i.return_date);
  if (!activeLoans.some(i => String(i.issue_id) === String(state.selectedIssueId))) {
    state.selectedIssueId = activeLoans[0]?.issue_id ?? null;
  }
  updateAlertsIndicator();
}

function updateAlertsIndicator() {
  const overdue = state.issues.filter(i => !i.return_date && i.loan_status === 'Overdue');
  const dot = $('#alerts-dot');
  if (dot) dot.classList.toggle('hidden', overdue.length === 0);
}

function renderAlertsPopover() {
  const overdue = state.issues.filter(i => !i.return_date && i.loan_status === 'Overdue');
  const pop = $('#alerts-popover');
  if (!pop) return;
  if (!overdue.length) {
    pop.innerHTML = `<div class="popover-head"><strong>Overdue Alerts</strong><small>All active loans are on schedule</small></div><div class="popover-empty">No overdue returns right now.</div>`;
    return;
  }
  pop.innerHTML = `<div class="popover-head"><strong>${overdue.length} Overdue Loan${overdue.length === 1 ? '' : 's'}</strong><small>Select a loan to return</small></div>
    ${overdue.slice(0, 6).map(i => {
      const fine = calcEstimatedFine(i.due_date);
      return `<button class="popover-item" data-alert-issue="${i.issue_id}">
        <span><strong>${esc(i.book_title)}</strong><br><small style="color:var(--muted)">${esc(i.member_name)} · ${fine.days}d late</small></span>
        <span style="color:var(--coral);font-family:var(--mono);font-size:11.5px;font-weight:700">${money(fine.amount)}</span>
      </button>`;
    }).join('')}
    <div class="popover-sep"></div>
    <button class="popover-item" data-view-jump="circulation" style="justify-content:center;color:var(--coral)">View Circulation →</button>`;
}

function memberOptions() {
  return state.members.map(m => `<option value="${m.member_id} — ${esc(m.full_name)} · ${esc(m.status)} · ${m.active_loans} active"></option>`).join('');
}

function bookOptions() {
  return state.books.map(b => `<option value="${b.book_id} — ${esc(b.title)} · ${esc(b.isbn)} · ${b.available_copies} available · ${esc(b.shelf_location)}"></option>`).join('');
}

function buildTrendChart() {
  const days = Number(state.trendDays || 7);
  const buckets = [];
  const baseDate = today();
  for (let i = days - 1; i >= 0; i--) {
    const key = addDate(baseDate, -i);
    buckets.push({ date: key, label: fmtShortDate(key), count: 0 });
  }
  const map = new Map(buckets.map(b => [b.date, b]));
  state.issues.forEach(issue => {
    const k = String(issue.issue_date || '').slice(0, 10);
    if (map.has(k)) map.get(k).count++;
  });

  const totalInWindow = buckets.reduce((sum, b) => sum + b.count, 0);
  let series = buckets;
  if (totalInWindow === 0 && state.issues.length) {
    const byDate = new Map();
    state.issues.forEach(i => {
      const k = String(i.issue_date || '').slice(0, 10);
      if (k) byDate.set(k, (byDate.get(k) || 0) + 1);
    });
    const sortedDates = [...byDate.keys()].sort().slice(-7);
    if (sortedDates.length >= 2) {
      series = sortedDates.map(d => ({ date: d, label: fmtShortDate(d), count: byDate.get(d) }));
    }
  } else if (days === 30) {
    const grouped = [];
    for (let i = 0; i < buckets.length; i += 5) {
      const slice = buckets.slice(i, i + 5);
      grouped.push({
        date: slice[slice.length - 1].date,
        label: slice[slice.length - 1].label,
        count: slice.reduce((s, x) => s + x.count, 0)
      });
    }
    series = grouped;
  }

  const maxVal = Math.max(4, ...series.map(s => s.count));
  const yMax = Math.ceil(maxVal / 4) * 4;
  const W = 420, H = 185, padL = 32, padR = 16, padT = 30, padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const pts = series.map((s, idx) => {
    const x = padL + (series.length === 1 ? plotW / 2 : (idx / (series.length - 1)) * plotW);
    const y = padT + plotH - (s.count / yMax) * plotH;
    return { ...s, x, y };
  });

  let peak = pts[0];
  pts.forEach(p => { if (p.count >= peak.count) peak = p; });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const val = Math.round(yMax * ratio);
    const y = padT + plotH - ratio * plotH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#ECE4D9" stroke-width="1"/>
      <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#7B8C86">${val}</text>`;
  }).join('');

  const xLabels = pts.map(p => `<text x="${p.x.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#7B8C86">${esc(p.label)}</text>`).join('');
  const dots = pts.map(p => {
    const isPeak = p === peak;
    return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isPeak ? 4.5 : 3.5}" fill="#FFFFFF" stroke="${isPeak ? '#E8653F' : '#146352'}" stroke-width="2.2"><title>${esc(p.label)}: ${p.count} loan(s)</title></circle>`;
  }).join('');

  const pillW = 78;
  const pillX = Math.max(padL, Math.min(W - padR - pillW, peak.x - pillW / 2));
  const pillY = Math.max(2, peak.y - 28);
  const callout = `<g>
    <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="20" rx="6" fill="#E8653F"/>
    <text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 13.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#FFFFFF">${peak.count} loan${peak.count === 1 ? '' : 's'}</text>
  </g>`;

  return `<svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Circulation trend chart">
    <defs>
      <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#146352" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#146352" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    ${yTicks}
    <path d="${areaPath}" fill="url(#trendGrad)"/>
    <path d="${linePath}" fill="none" stroke="#146352" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}
    ${callout}
    ${xLabels}
  </svg>`;
}

function buildCategorySignals() {
  if (!state.books.length) return empty('No catalog categories', 'Add books to see collection breakdown.');
  const counts = new Map();
  let totalCopies = 0;
  state.books.forEach(b => {
    const cat = b.category || 'General';
    const copies = Math.max(1, Number(b.total_copies || 1));
    counts.set(cat, (counts.get(cat) || 0) + copies);
    totalCopies += copies;
  });
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return `<div class="signal-list">${top.map(([name, count]) => {
    const pct = Math.round((count / totalCopies) * 100);
    return `<div>
      <div class="signal-item-head"><span class="signal-name">${esc(name)}</span><span class="signal-pct">${pct}%</span></div>
      <div class="signal-track"><div class="signal-fill" style="width:${Math.max(6, pct)}%"></div></div>
    </div>`;
  }).join('')}</div>`;
}

function activityRows(rows, compact = false) {
  if (!rows?.length) return empty('Nothing logged yet', 'New issues, returns, and catalog entries will appear here.');
  const list = compact ? rows.slice(0, 5) : rows;
  return `<div class="activity-list">${list.map(a => {
    const t = String(a.action_type || '').toLowerCase();
    const dotClass = t.includes('fine') || t.includes('removed') || t.includes('cancel') ? 'coral'
      : t.includes('renew') || t.includes('reservation') ? 'amber' : '';
    const timeStr = new Date(a.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    const fullTime = new Date(a.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<div class="activity-row">
      <div class="activity-left">
        <span class="activity-dot ${dotClass}"></span>
        <div class="activity-text"><strong>${esc(a.action_type)}</strong>${esc(a.description)}</div>
      </div>
      <span class="activity-time">${compact ? timeStr : fullTime}</span>
    </div>`;
  }).join('')}</div>`;
}

function inspectorIssueForm() {
  return `<form id="inspector-issue-form" class="form-stack" data-form="issue">
    <div class="field">
      <label for="issue-member">Member Account</label>
      <input id="issue-member" name="member_choice" list="member-options" placeholder="Type name or member ID…" required autocomplete="off">
      <datalist id="member-options">${memberOptions()}</datalist>
    </div>
    <div class="field">
      <label for="issue-book">Book Title / ISBN</label>
      <input id="issue-book" name="book_choice" list="book-options" placeholder="Type title or ISBN…" required autocomplete="off">
      <datalist id="book-options">${bookOptions()}</datalist>
    </div>
    <div class="field">
      <label for="issue-date">Issue Date</label>
      <input type="date" id="issue-date" name="issue_date" value="${today()}" required>
    </div>
    <div class="field">
      <label>Loan Period</label>
      <div class="inline-options">${[7, 14, 21].map(n => `<button type="button" class="duration-option ${state.issueDuration === n ? 'active' : ''}" data-duration="${n}">${n} days</button>`).join('')}</div>
    </div>
    <div class="calculated-due"><span>Due date</span><strong id="issue-due-date">${fmtDate(addDate(today(), state.issueDuration))}</strong></div>
    <button class="btn btn-coral btn-full" type="submit">→ Issue Book</button>
  </form>`;
}

function inspectorReturnForm(selectedLoan) {
  const active = state.issues.filter(i => !i.return_date);
  const selectedId = selectedLoan?.issue_id || active[0]?.issue_id || '';
  const initialLoan = active.find(i => String(i.issue_id) === String(selectedId));
  const fine = initialLoan ? calcEstimatedFine(initialLoan.due_date, state.returnDate) : { days: 0, amount: 0 };
  return `<form id="inspector-return-form" class="form-stack" data-form="return">
    <div class="field">
      <label for="return-issue">Active Loan</label>
      <select id="return-issue" name="issue_id" required>
        <option value="">Choose an active loan…</option>
        ${active.map(i => `<option value="${i.issue_id}" data-due="${i.due_date}" ${String(i.issue_id) === String(selectedId) ? 'selected' : ''}>${loanCode(i.issue_id)} · ${esc(i.book_title)} — ${esc(i.member_name)}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label for="return-date">Return Date</label>
      <input type="date" id="return-date" name="return_date" value="${state.returnDate}" required>
    </div>
    <div class="fine-preview" id="return-fine-preview">
      <span>${initialLoan ? (fine.days ? `${fine.days} overdue day${fine.days === 1 ? '' : 's'} · ₹5/day` : 'No overdue fine') : 'Select a loan'}</span>
      <strong>${initialLoan ? money(fine.amount) : '—'}</strong>
    </div>
    <label class="checkbox-row"><input type="checkbox" name="pay_fine_now"> Mark assessed fine as paid now</label>
    <button class="btn btn-coral btn-full" type="submit" ${active.length ? '' : 'disabled'}>→ Record Return</button>
  </form>`;
}

function renderInspector() {
  const activeLoans = state.issues.filter(i => !i.return_date);
  const selected = activeLoans.find(i => String(i.issue_id) === String(state.selectedIssueId)) || activeLoans[0] || null;
  const est = selected ? calcEstimatedFine(selected.due_date) : { days: 0, amount: 0 };

  const hero = selected
    ? `<div class="inspector-hero">
        <div class="inspector-hero-top">
          <div class="inspector-id-group">
            <span class="inspector-id">${loanCode(selected.issue_id)}</span>
            ${statusPill(selected.loan_status)}
          </div>
          <button class="text-action" style="color:#E7F2EE" data-action="receipt" data-id="${selected.issue_id}">Slip ↗</button>
        </div>
        <div class="inspector-sub">Member: ${esc(selected.member_name)} (#${selected.member_id})</div>
      </div>`
    : `<div class="inspector-hero">
        <div class="inspector-hero-top">
          <div class="inspector-id-group"><span class="inspector-id">Desk Ready</span>${statusPill('Active')}</div>
        </div>
        <div class="inspector-sub">No active loans right now.</div>
      </div>`;

  const tabs = `<div class="inspector-tabs">
    ${[['overview', 'Overview'], ['return', 'Return'], ['issue', 'Issue']].map(([k, label]) =>
      `<button class="inspector-tab ${state.inspectorTab === k ? 'active' : ''}" data-inspector-tab="${k}">${label}</button>`
    ).join('')}
  </div>`;

  let body = '';
  if (state.inspectorTab === 'return') {
    body = `<div class="inspector-card"><h3>Record Return</h3><p class="inspector-summary-text">Fines are calculated at ₹5/day (capped at ₹500).</p>${inspectorReturnForm(selected)}</div>`;
  } else if (state.inspectorTab === 'issue') {
    body = `<div class="inspector-card"><h3>Issue a Book</h3><p class="inspector-summary-text">Choose an active member and an available copy.</p>${inspectorIssueForm()}</div>`;
  } else {
    body = selected
      ? `<div class="inspector-card">
          <h3>Loan Summary</h3>
          <p class="inspector-summary-text">${selected.loan_status === 'Overdue'
            ? `Overdue by ${est.days} day${est.days === 1 ? '' : 's'}.`
            : `Checked out and within its due date.`}</p>
          <div class="meta-list">
            <div class="meta-row"><span class="meta-key">Book</span><span class="meta-val" title="${esc(selected.book_title)}">${esc(selected.book_title)}</span></div>
            <div class="meta-row"><span class="meta-key">ISBN</span><span class="meta-val mono-id">${esc(selected.isbn)}</span></div>
            <div class="meta-row"><span class="meta-key">Shelf</span><span class="meta-val">${esc(selected.shelf_location)}</span></div>
            <div class="meta-row"><span class="meta-key">Issued</span><span class="meta-val">${fmtDate(selected.issue_date)}</span></div>
            <div class="meta-row"><span class="meta-key">Due Date</span><span class="meta-val">${fmtDate(selected.due_date)}</span></div>
            <div class="meta-row"><span class="meta-key">Est. Fine</span><span class="meta-val coral">${money(est.amount)}</span></div>
          </div>
          <div class="inspector-section-label">Next Action</div>
          <button class="btn btn-coral btn-full" data-inspector-tab="return">→ Record Return</button>
        </div>
        <div class="quick-action-list">
          <button class="quick-action-btn" data-action="renew" data-id="${selected.issue_id}"><span class="quick-action-left"><svg width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M16.5 10A6.5 6.5 0 1 1 14.5 5.3M16.5 3.5V6.5H13.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Renew Loan (+7 days)</span><span class="quick-action-chev">›</span></button>
          <button class="quick-action-btn" data-action="receipt" data-id="${selected.issue_id}"><span class="quick-action-left"><svg width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M5.5 3.5H14.5V16.5L12 15L10 16.5L8 15L5.5 16.5V3.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>Print Circulation Slip</span><span class="quick-action-chev">›</span></button>
        </div>`
      : `<div class="inspector-card">
          <h3>Circulation Ready</h3>
          <p class="inspector-summary-text">All issued books have been returned. Start a new loan when a member arrives.</p>
          <button class="btn btn-coral btn-full" data-inspector-tab="issue">→ Issue a Book</button>
        </div>`;
  }

  return `${hero}${tabs}${body}`;
}

function dashboardView() {
  const d = state.dashboard || {};
  const available = Math.max(0, Number(d.total_copies || 0) - Number(d.active_loans || 0));
  const activeLoans = state.issues
    .filter(i => !i.return_date)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  return `<div class="dashboard-shell">
    <div class="dashboard-main">
      <div class="page-heading">
        <div>
          <h1>Library Operations Overview</h1>
          <p>Catalog availability, active loans, and circulation at a glance.</p>
        </div>
        <div class="heading-actions">
          <div class="date-pill">
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none"><rect x="3" y="4.5" width="14" height="12.5" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M6.5 2.5V5.5M13.5 2.5V5.5M3 8.5H17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            <span>${fmtDate(today())}</span>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        <button class="kpi-card clickable" data-view="catalog">
          <div class="kpi-top">
            <div class="kpi-icon mint"><svg width="19" height="19" viewBox="0 0 20 20" fill="none"><path d="M4 3.5H13.5C14.6 3.5 15.5 4.4 15.5 5.5V16.5H6C4.9 16.5 4 15.6 4 14.5V3.5Z" stroke="currentColor" stroke-width="1.7"/><path d="M4 14C4 13.17 4.67 12.5 5.5 12.5H15.5" stroke="currentColor" stroke-width="1.7"/></svg></div>
            <div><div class="kpi-value">${Number(d.total_titles || 0).toLocaleString('en-IN')}</div><div class="kpi-label">Catalog Titles</div></div>
          </div>
          <div class="kpi-foot good">${available} of ${Number(d.total_copies || 0)} copies on shelf</div>
        </button>

        <button class="kpi-card clickable" data-view="circulation">
          <div class="kpi-top">
            <div class="kpi-icon amber"><svg width="19" height="19" viewBox="0 0 20 20" fill="none"><path d="M3.5 7H15.5M15.5 7L12.5 4M15.5 7L12.5 10M16.5 13H4.5M4.5 13L7.5 10M4.5 13L7.5 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
            <div><div class="kpi-value">${Number(d.active_loans || 0).toLocaleString('en-IN')}</div><div class="kpi-label">Active Loans</div></div>
          </div>
          <div class="kpi-foot muted">${Number(d.total_members || 0)} registered members</div>
        </button>

        <button class="kpi-card clickable" data-view="circulation">
          <div class="kpi-top">
            <div class="kpi-icon coral"><svg width="19" height="19" viewBox="0 0 20 20" fill="none"><path d="M10 3.5L17 16H3L10 3.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M10 8.2V11.6M10 14H10.01" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></div>
            <div><div class="kpi-value">${Number(d.overdue_returns || 0).toLocaleString('en-IN')}</div><div class="kpi-label">Overdue Returns</div></div>
          </div>
          <div class="kpi-foot ${Number(d.overdue_returns || 0) > 0 ? 'warn' : 'good'}">${Number(d.overdue_returns || 0) > 0 ? 'Needs follow-up' : 'All loans on schedule'}</div>
        </button>

        <button class="kpi-card clickable" data-view="fines">
          <div class="kpi-top">
            <div class="kpi-icon mint"><svg width="19" height="19" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.7"/><path d="M7.5 10L9.2 11.7L12.8 8.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
            <div><div class="kpi-value">${money(d.unpaid_fines)}</div><div class="kpi-label">Unpaid Fines</div></div>
          </div>
          <div class="kpi-foot ${Number(d.unpaid_fines || 0) > 0 ? 'warn' : 'good'}">${Number(d.unpaid_fines || 0) > 0 ? 'Open fines ledger →' : 'All balances settled'}</div>
        </button>
      </div>

      <div class="analytics-row">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Circulation Trend</h2>
            <select class="chart-select" id="trend-window" aria-label="Trend time window">
              <option value="7" ${state.trendDays === 7 ? 'selected' : ''}>Last 7 Days</option>
              <option value="30" ${state.trendDays === 30 ? 'selected' : ''}>Last 30 Days</option>
            </select>
          </div>
          <div class="panel-body">
            <div class="trend-chart-wrap">${buildTrendChart()}</div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Top Categories</h2>
            <span class="record-count">${state.books.length} titles</span>
          </div>
          <div class="panel-body">${buildCategorySignals()}</div>
        </section>
      </div>

      <section class="panel table-panel">
        <div class="panel-head">
          <h2 class="panel-title">Active Loans (${activeLoans.length})</h2>
          <button class="btn btn-coral btn-sm" data-action="new-issue">+ Issue Book</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Loan ID</th>
                <th>Member</th>
                <th>Book Title</th>
                <th>Due Date</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${activeLoans.length
                ? activeLoans.slice(0, 6).map(i => `<tr class="clickable-row ${String(i.issue_id) === String(state.selectedIssueId) ? 'selected-row' : ''}" data-select-issue="${i.issue_id}">
                    <td class="mono-id">${loanCode(i.issue_id)}</td>
                    <td><span class="primary-cell">${esc(i.member_name)}</span><span class="secondary-cell">#${i.member_id}</span></td>
                    <td><span class="primary-cell">${esc(i.book_title)}</span><span class="secondary-cell">${esc(i.shelf_location)}</span></td>
                    <td>${fmtDate(i.due_date)}</td>
                    <td>${statusPill(i.loan_status)}</td>
                    <td><div class="action-group">
                      <button class="text-action" data-action="quick-return" data-id="${i.issue_id}">Return</button>
                      <button class="text-action emerald" data-action="renew" data-id="${i.issue_id}">+7d</button>
                    </div></td>
                  </tr>`).join('')
                : `<tr><td colspan="6">${empty('No active loans', 'Click "+ Issue Book" to record a new checkout.')}</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Recent Activity</h2>
          <button class="panel-link" data-view="activity">View All →</button>
        </div>
        <div class="panel-body">${activityRows(d.recent_activity || [], true)}</div>
      </section>
    </div>

    <aside class="inspector-pane" id="inspector-pane" aria-label="Loan inspector">
      ${renderInspector()}
    </aside>
  </div>`;
}

function heading(title, copy, actions = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(copy)}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function toolbar(searchPlaceholder = 'Search records…', select = '', countText = '') {
  return `<div class="table-toolbar"><div class="toolbar-left"><input class="toolbar-search" id="view-search" placeholder="${esc(searchPlaceholder)}" type="search">${select}</div><div class="toolbar-right"><span class="record-count" id="view-count">${esc(countText)}</span></div></div>`;
}

function bookTable(rows) {
  if (!rows.length) return `<tr><td colspan="7">${empty('No books found', 'Add a title or adjust your search.')}</td></tr>`;
  return rows.map(b => `<tr class="clickable-row" data-open="book" data-id="${b.book_id}">
    <td><span class="primary-cell">${esc(b.title)}</span><span class="secondary-cell">${esc(b.isbn)}</span></td>
    <td>${esc(b.authors)}</td>
    <td>${esc(b.category)}</td>
    <td class="mono-id">${esc(b.shelf_location)}</td>
    <td><span class="availability ${b.available_copies <= 0 ? 'none' : ''}">${b.available_copies} / ${b.total_copies}</span></td>
    <td>${esc(b.publisher)}<span class="secondary-cell">${b.publication_year}</span></td>
    <td><button class="text-action" data-open="book" data-id="${b.book_id}">Details ↗</button></td>
  </tr>`).join('');
}

function catalogView() {
  return `<div class="page-wrap">
    ${heading('Books', 'Titles, authors, and live shelf availability.', `<button class="btn" data-action="import" data-type="books">Import CSV / JSON</button><button class="btn" data-action="template" data-type="books">CSV Template</button><button class="btn btn-coral" data-action="new-book">+ Add Book</button>`)}
    <section class="panel">
      ${toolbar('Search title, ISBN, author or shelf…', `<select class="toolbar-select" id="category-filter"><option value="">All categories</option>${[...new Set(state.books.map(b => b.category))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select>`, `${state.books.length} titles`)}
      <div class="table-wrap"><table><thead><tr><th>Title / ISBN</th><th>Authors</th><th>Category</th><th>Shelf</th><th>Available / Total</th><th>Publisher / Year</th><th></th></tr></thead><tbody id="book-table-body">${bookTable(state.books)}</tbody></table></div>
    </section>
  </div>`;
}

function memberTable(rows) {
  if (!rows.length) return `<tr><td colspan="7">${empty('No members found', 'Register a member or refine your search.')}</td></tr>`;
  return rows.map(m => `<tr class="clickable-row" data-open="member" data-id="${m.member_id}">
    <td><span class="primary-cell">${esc(m.full_name)}</span><span class="secondary-cell">Member #${m.member_id}</span></td>
    <td>${esc(m.email)}</td>
    <td>${esc(m.phone_no)}</td>
    <td>${fmtDate(m.joined_on)}</td>
    <td>${statusPill(m.status)}</td>
    <td>${m.active_loans} active</td>
    <td><button class="text-action" data-open="member" data-id="${m.member_id}">Details ↗</button></td>
  </tr>`).join('');
}

function membersView() {
  return `<div class="page-wrap">
    ${heading('Members', 'Accounts, standing, and borrowing history.', `<button class="btn" data-action="import" data-type="members">Import CSV / JSON</button><button class="btn" data-action="template" data-type="members">CSV Template</button><button class="btn btn-coral" data-action="new-member">+ Register Member</button>`)}
    <section class="panel">
      ${toolbar('Search member, ID, email or phone…', `<select class="toolbar-select" id="member-status-filter"><option value="">All statuses</option><option>Active</option><option>Suspended</option><option>Expired</option></select>`, `${state.members.length} members`)}
      <div class="table-wrap"><table><thead><tr><th>Member</th><th>Email</th><th>Phone</th><th>Joined</th><th>Status</th><th>Active Loans</th><th></th></tr></thead><tbody id="member-table-body">${memberTable(state.members)}</tbody></table></div>
    </section>
  </div>`;
}

function authorsTable(rows) {
  if (!rows.length) return `<tr><td colspan="4">${empty('No authors yet', 'Authors appear automatically when you add or import books.')}</td></tr>`;
  return rows.map(a => `<tr class="clickable-row" data-open="author" data-id="${a.author_id}">
    <td><span class="primary-cell">${esc(a.author_name)}</span></td>
    <td>${a.books_count} linked title${Number(a.books_count) === 1 ? '' : 's'}</td>
    <td class="mono-id">AU-${String(a.author_id).padStart(4, '0')}</td>
    <td><button class="text-action" data-open="author" data-id="${a.author_id}">Details ↗</button></td>
  </tr>`).join('');
}

function authorsView() {
  return `<div class="page-wrap">
    ${heading('Authors', 'Manage authors and linked catalog titles.', `<button class="btn btn-coral" data-action="new-author">+ Add Author</button>`)}
    <section class="panel">
      ${toolbar('Search author name or ID…', '', `${state.authors.length} authors`)}
      <div class="table-wrap"><table><thead><tr><th>Author</th><th>Linked Titles</th><th>Record ID</th><th></th></tr></thead><tbody id="author-table-body">${authorsTable(state.authors)}</tbody></table></div>
    </section>
  </div>`;
}

function issueRows(rows) {
  if (!rows.length) return `<tr><td colspan="8">${empty('No circulation records', 'Records appear once books are issued.')}</td></tr>`;
  return rows.map(i => `<tr>
    <td><span class="primary-cell">${esc(i.book_title)}</span><span class="secondary-cell">${esc(i.isbn)} · ${esc(i.shelf_location)}</span></td>
    <td><span class="primary-cell">${esc(i.member_name)}</span><span class="secondary-cell">#${i.member_id}</span></td>
    <td>${fmtDate(i.issue_date)}</td>
    <td>${fmtDate(i.due_date)}</td>
    <td>${fmtDate(i.return_date)}</td>
    <td>${statusPill(i.loan_status)}</td>
    <td>${i.fine_amount ? `<span class="money">${money(i.fine_amount)}</span><span class="secondary-cell">${esc(i.fine_status)}</span>` : '—'}</td>
    <td><div class="action-group">${!i.return_date ? `<button class="text-action" data-action="quick-return" data-id="${i.issue_id}">Return</button><button class="text-action emerald" data-action="renew" data-id="${i.issue_id}">+7d</button>` : ''}<button class="text-action emerald" data-action="receipt" data-id="${i.issue_id}">Slip</button></div></td>
  </tr>`).join('');
}

function circulationView() {
  return `<div class="page-wrap">
    ${heading('Circulation', 'Loans, due dates, returns, and assessed fines.', `<button class="btn btn-coral" data-action="new-issue">+ Issue Book</button>`)}
    <section class="panel">
      ${toolbar('Search book, member or ISBN…', `<select class="toolbar-select" id="issue-status-filter"><option>All</option><option>Active</option><option>Overdue</option><option>Returned</option></select>`, `${state.issues.length} records`)}
      <div class="table-wrap"><table><thead><tr><th>Book</th><th>Member</th><th>Issued</th><th>Due Date</th><th>Returned</th><th>Status</th><th>Fine</th><th>Actions</th></tr></thead><tbody id="issue-table-body">${issueRows(state.issues)}</tbody></table></div>
    </section>
  </div>`;
}

function fineRows(rows) {
  if (!rows.length) return `<tr><td colspan="8">${empty('No fines in this view', 'Fines are assessed when a book is returned late.')}</td></tr>`;
  return rows.map(f => `<tr>
    <td><span class="primary-cell">${esc(f.member_name)}</span><span class="secondary-cell">#${f.member_id}</span></td>
    <td><span class="primary-cell">${esc(f.book_title)}</span><span class="secondary-cell">${esc(f.isbn)}</span></td>
    <td>${f.overdue_days}d</td>
    <td><span class="money">${money(f.amount)}</span></td>
    <td>${fmtDate(f.assessed_on)}</td>
    <td>${statusPill(f.status)}</td>
    <td>${fmtDate(f.payment_date)}</td>
    <td><div class="action-group">${f.status === 'Unpaid' ? `<button class="text-action emerald" data-action="pay-fine" data-id="${f.fine_id}">Mark Paid</button><button class="text-action danger" data-action="waive-fine" data-id="${f.fine_id}">Waive</button>` : ''}<button class="text-action" data-action="fine-receipt" data-issue-id="${f.issue_id}">Slip</button></div></td>
  </tr>`).join('');
}

function finesView() {
  const data = state.fines || { rows: [], summary: {} };
  return `<div class="page-wrap">
    ${heading('Fines', 'Late-return assessments, payments, and waivers (₹5/day, max ₹500).')}
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon coral">₹</div><div><div class="kpi-value">${money(data.summary.unpaid)}</div><div class="kpi-label">Unpaid Balance</div></div></div><div class="kpi-foot warn">Pending collection</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon mint">✓</div><div><div class="kpi-value">${money(data.summary.paid)}</div><div class="kpi-label">Payments Received</div></div></div><div class="kpi-foot good">Settled fines</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon amber">—</div><div><div class="kpi-value">${money(data.summary.waived)}</div><div class="kpi-label">Fines Waived</div></div></div><div class="kpi-foot muted">Approved waivers</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon mint">5</div><div><div class="kpi-value">₹5 / day</div><div class="kpi-label">Fine Rule</div></div></div><div class="kpi-foot muted">Capped at ₹500</div></div>
    </div>
    <section class="panel">
      ${toolbar('Search member, title or ISBN…', `<select class="toolbar-select" id="fine-status-filter"><option>All</option><option>Unpaid</option><option>Paid</option><option>Waived</option></select>`, `${data.rows.length} fines`)}
      <div class="table-wrap"><table><thead><tr><th>Member</th><th>Book</th><th>Overdue</th><th>Amount</th><th>Assessed</th><th>Status</th><th>Paid On</th><th>Actions</th></tr></thead><tbody id="fine-table-body">${fineRows(data.rows)}</tbody></table></div>
    </section>
  </div>`;
}

function reservationRows(rows) {
  if (!rows.length) return `<tr><td colspan="8">${empty('No reservations yet', 'Create a hold for any active member.')}</td></tr>`;
  return rows.map(r => `<tr>
    <td><span class="primary-cell">${esc(r.book_title)}</span><span class="secondary-cell">${esc(r.isbn)}</span></td>
    <td><span class="primary-cell">${esc(r.member_name)}</span><span class="secondary-cell">#${r.member_id}</span></td>
    <td>${fmtDate(r.reservation_date)}</td>
    <td>${fmtDate(r.pickup_deadline)}</td>
    <td>${fmtDate(r.expiry_date)}</td>
    <td><span class="availability ${r.available_copies <= 0 ? 'none' : ''}">${r.available_copies} available</span></td>
    <td>${statusPill(r.status)}</td>
    <td>${r.status === 'Pending' ? `<div class="action-group"><button class="text-action emerald" data-action="fulfil-reservation" data-id="${r.reservation_id}">Issue ↗</button><button class="text-action danger" data-action="cancel-reservation" data-id="${r.reservation_id}">Cancel</button></div>` : '—'}</td>
  </tr>`).join('');
}

function reservationsView() {
  return `<div class="page-wrap">
    ${heading('Reservations', 'Track holds, pickup deadlines, and convert pending requests into loans.', `<button class="btn btn-coral" data-action="new-reservation">+ New Reservation</button>`)}
    <section class="panel">
      ${toolbar('Search member, book or ISBN…', `<select class="toolbar-select" id="reservation-status-filter"><option>All</option><option>Pending</option><option>Fulfilled</option><option>Cancelled</option><option>Expired</option></select>`, `${state.reservations.length} holds`)}
      <div class="table-wrap"><table><thead><tr><th>Book</th><th>Member</th><th>Reserved</th><th>Pickup By</th><th>Expires</th><th>Availability</th><th>Status</th><th>Actions</th></tr></thead><tbody id="reservation-table-body">${reservationRows(state.reservations)}</tbody></table></div>
    </section>
  </div>`;
}

function reportsView() {
  const r = state.reports || { categories: [], top_borrowers: [], fine_breakdown: [], prolific_authors: [] };
  return `<div class="page-wrap">
    ${heading('Reports & Analytics', 'Aggregate library statistics powered by SQL GROUP BY and HAVING queries.', `<a class="btn" href="/api/export/json">Export JSON</a><a class="btn btn-coral" href="/api/export/sql">Export SQL</a>`)}
    <div class="analytics-row">
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Category Circulation Report</h2><span class="record-count">${r.categories.length} categories</span></div>
        <div class="table-wrap"><table><thead><tr><th>Category</th><th>Titles</th><th>Total Copies</th><th>Total Issues</th></tr></thead><tbody>
          ${r.categories.length ? r.categories.map(c => `<tr><td><strong>${esc(c.category)}</strong></td><td>${c.title_count}</td><td>${c.total_copies}</td><td>${c.total_issues}</td></tr>`).join('') : `<tr><td colspan="4">${empty('No category data', 'Add books to populate category analytics.')}</td></tr>`}
        </tbody></table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Fine Collection Summary</h2><span class="record-count">${r.fine_breakdown.length} statuses</span></div>
        <div class="table-wrap"><table><thead><tr><th>Status</th><th>Count</th><th>Total Amount</th><th>Avg Overdue Days</th></tr></thead><tbody>
          ${r.fine_breakdown.length ? r.fine_breakdown.map(f => `<tr><td>${statusPill(f.status)}</td><td>${f.fine_count}</td><td class="money">${money(f.total_amount)}</td><td>${f.avg_overdue_days}d</td></tr>`).join('') : `<tr><td colspan="4">${empty('No fines recorded', 'Fines appear when late returns are processed.')}</td></tr>`}
        </tbody></table></div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Top Borrowers Report</h2><span class="record-count">${r.top_borrowers.length} members</span></div>
      <div class="table-wrap"><table><thead><tr><th>Member</th><th>Status</th><th>Total Loans</th><th>Active Loans</th><th>Total Fines</th></tr></thead><tbody>
        ${r.top_borrowers.length ? r.top_borrowers.map(m => `<tr><td><strong>${esc(m.full_name)}</strong> <span class="secondary-cell">#${m.member_id}</span></td><td>${statusPill(m.status)}</td><td>${m.total_loans}</td><td>${m.active_loans}</td><td class="money">${money(m.total_fines)}</td></tr>`).join('') : `<tr><td colspan="5">${empty('No borrowing history', 'Issue books to view borrower analytics.')}</td></tr>`}
      </tbody></table></div>
    </section>
  </div>`;
}

function memberDashboardView() {
  const p = state.memberPortal || { member: null, loans: [], reservations: [], fines: [], books: [] };
  const activeLoans = p.loans.filter(l => !l.return_date);
  const unpaidTotal = p.fines.filter(f => f.status === 'Unpaid').reduce((s, f) => s + Number(f.amount || 0), 0);
  return `<div class="page-wrap">
    ${heading('Member Dashboard', p.member ? `Member #${p.member.member_id} · Status: ${p.member.status}` : 'Browse catalog availability and track your borrowing account.')}
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon mint">📚</div><div><div class="kpi-value">${p.books.length}</div><div class="kpi-label">Catalog Titles</div></div></div><div class="kpi-foot good">Browse &amp; reserve online</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon amber">⇄</div><div><div class="kpi-value">${activeLoans.length}</div><div class="kpi-label">My Active Loans</div></div></div><div class="kpi-foot muted">${p.loans.length} total loans</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon mint">⚑</div><div><div class="kpi-value">${p.reservations.filter(r => r.status === 'Pending').length}</div><div class="kpi-label">Pending Holds</div></div></div><div class="kpi-foot muted">${p.reservations.length} total holds</div></div>
      <div class="kpi-card"><div class="kpi-top"><div class="kpi-icon coral">₹</div><div><div class="kpi-value">${money(unpaidTotal)}</div><div class="kpi-label">Unpaid Fines</div></div></div><div class="kpi-foot ${unpaidTotal > 0 ? 'warn' : 'good'}">${unpaidTotal > 0 ? 'Settle at library desk' : 'All clear'}</div></div>
    </div>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">My Loans</h2><span class="record-count">${p.loans.length} records</span></div>
      <div class="table-wrap"><table><thead><tr><th>Book</th><th>Issued</th><th>Due Date</th><th>Returned</th><th>Status</th></tr></thead><tbody>
        ${p.loans.length ? p.loans.map(l => `<tr><td><strong>${esc(l.book_title)}</strong><span class="secondary-cell">${esc(l.isbn)}</span></td><td>${fmtDate(l.issue_date)}</td><td>${fmtDate(l.due_date)}</td><td>${fmtDate(l.return_date)}</td><td>${statusPill(l.loan_status)}</td></tr>`).join('') : `<tr><td colspan="5">${empty('No loans yet', 'Visit the library desk or reserve an available title below.')}</td></tr>`}
      </tbody></table></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Available Catalog</h2><span class="record-count">${p.books.length} titles</span></div>
      <div class="table-wrap"><table><thead><tr><th>Title / ISBN</th><th>Authors</th><th>Category</th><th>Shelf</th><th>Availability</th><th>Action</th></tr></thead><tbody>
        ${p.books.map(b => `<tr><td><strong>${esc(b.title)}</strong><span class="secondary-cell">${esc(b.isbn)}</span></td><td>${esc(b.authors)}</td><td>${esc(b.category)}</td><td class="mono-id">${esc(b.shelf_location)}</td><td><span class="availability ${b.available_copies <= 0 ? 'none' : ''}">${b.available_copies} / ${b.total_copies}</span></td><td><button class="text-action emerald" data-action="member-reserve" data-id="${b.book_id}">Reserve</button></td></tr>`).join('')}
      </tbody></table></div>
    </section>
  </div>`;
}

function activityView() {
  return `<div class="page-wrap">
    ${heading('Activity Log', 'Chronological record of actions taken at the desk.', `<button class="btn" data-action="refresh">Refresh</button>`)}
    <section class="panel">
      <div class="panel-body">${activityRows(state.activity, false)}</div>
    </section>
  </div>`;
}

async function renderView() {
  const page = $('#page-content');
  page.innerHTML = '<div class="loading-state">Loading library records…</div>';
  try {
    if (isMemberRole() && state.view === 'dashboard') { state.memberPortal = await api('/api/member/dashboard'); page.innerHTML = memberDashboardView(); }
    else if (state.view === 'dashboard') { await loadData(); page.innerHTML = dashboardView(); }
    else if (state.view === 'catalog') { state.books = await api('/api/books'); page.innerHTML = catalogView(); }
    else if (state.view === 'members') { state.members = await api('/api/members'); page.innerHTML = membersView(); }
    else if (state.view === 'authors') { state.authors = await api('/api/authors'); page.innerHTML = authorsView(); }
    else if (state.view === 'circulation') { state.issues = await api('/api/issues?status=All'); updateAlertsIndicator(); page.innerHTML = circulationView(); }
    else if (state.view === 'fines') { state.fines = await api('/api/fines'); page.innerHTML = finesView(); }
    else if (state.view === 'reservations') { state.reservations = await api('/api/reservations'); page.innerHTML = reservationsView(); }
    else if (state.view === 'reports') { state.reports = await api('/api/reports'); page.innerHTML = reportsView(); }
    else if (state.view === 'activity') { state.activity = await api('/api/activity'); page.innerHTML = activityView(); }
  } catch (error) {
    page.innerHTML = `<div class="page-wrap"><div class="panel">${empty('Could not load this section', error.message)}<div style="text-align:center;padding:0 0 24px"><button class="btn btn-coral" data-action="refresh">Try Again</button></div></div></div>`;
  }
}

function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
function parseChoice(value) { const match = String(value || '').trim().match(/^(\d+)\s*[—-]/); return match ? Number(match[1]) : NaN; }

function updateReturnPreview(root = document) {
  const select = $('#return-issue', root);
  const preview = $('#return-fine-preview', root);
  if (!select || !preview) return;
  const option = select.selectedOptions[0];
  if (!option?.value) {
    preview.innerHTML = '<span>Select a loan to calculate any fine</span><strong>—</strong>';
    return;
  }
  const date = $('#return-date', root)?.value || today();
  const fine = calcEstimatedFine(option.dataset.due, date);
  preview.innerHTML = `<span>${fine.days ? `${fine.days} overdue day${fine.days === 1 ? '' : 's'} · ₹5/day` : 'No overdue fine'}</span><strong>${money(fine.amount)}</strong>`;
}

function openModal(title, subtitle, body, buttons = '') {
  $('#modal-root').innerHTML = `<div class="modal-backdrop" data-close-backdrop>
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head"><div><h2>${esc(title)}</h2><p>${esc(subtitle || '')}</p></div><button class="modal-close" data-action="close-modal" aria-label="Close">×</button></div>
      <div class="modal-body">${body}</div>
      ${buttons ? `<div class="modal-foot">${buttons}</div>` : ''}
    </div>
  </div>`;
}
function closeModal() { $('#modal-root').innerHTML = ''; }

async function ensureCatalogAndMembers() {
  const tasks = [];
  if (!state.books.length) tasks.push(api('/api/books').then(r => { state.books = r; }));
  if (!state.members.length) tasks.push(api('/api/members').then(r => { state.members = r; }));
  if (tasks.length) await Promise.all(tasks);
}

async function newIssueModal(prefillBook = null, prefillMember = null) {
  await ensureCatalogAndMembers();
  const bookVal = prefillBook ? `${prefillBook.book_id} — ${prefillBook.title} · ${prefillBook.isbn} · ${prefillBook.available_copies} available · ${prefillBook.shelf_location}` : '';
  const memberVal = prefillMember ? `${prefillMember.member_id} — ${prefillMember.full_name} · ${prefillMember.status} · ${prefillMember.active_loans} active` : '';
  openModal('Issue a Book', 'Only active members and available copies can be checked out.', `<form id="issue-modal-form" data-form="issue" class="form-grid">
    <div class="field full"><label>Member Account</label><input name="member_choice" list="modal-member-options" value="${esc(memberVal)}" placeholder="Type member name or ID…" required autocomplete="off"><datalist id="modal-member-options">${memberOptions()}</datalist></div>
    <div class="field full"><label>Book Title / ISBN</label><input name="book_choice" list="modal-book-options" value="${esc(bookVal)}" placeholder="Type book title or ISBN…" required autocomplete="off"><datalist id="modal-book-options">${bookOptions()}</datalist></div>
    <div class="field"><label>Issue Date</label><input type="date" id="modal-issue-date" name="issue_date" value="${today()}" required></div>
    <div class="field"><label>Loan Period</label><div class="inline-options">${[7, 14, 21].map(n => `<button type="button" class="duration-option ${state.issueDuration === n ? 'active' : ''}" data-modal-duration="${n}">${n} days</button>`).join('')}</div></div>
    <div class="field full"><div class="calculated-due"><span>Calculated due date</span><strong id="modal-issue-due-date">${fmtDate(addDate(today(), state.issueDuration))}</strong></div></div>
  </form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="issue-modal-form">Issue Book</button>`);
}

function newBookModal(book = null) {
  openModal(book ? 'Edit Book' : 'Add a Book', 'Existing author names are reused automatically.', `<form id="book-modal-form" data-form="book" data-id="${book?.book_id || ''}" class="form-grid">
    <div class="field full"><label>Title</label><input name="title" required value="${esc(book?.title || '')}"></div>
    <div class="field"><label>ISBN (unique)</label><input name="isbn" required value="${esc(book?.isbn || '')}"></div>
    <div class="field"><label>Publisher</label><input name="publisher" required value="${esc(book?.publisher || '')}"></div>
    <div class="field"><label>Publication Year</label><input name="publication_year" type="number" min="1000" max="2150" required value="${book?.publication_year || new Date().getFullYear()}"></div>
    <div class="field"><label>Category</label><input name="category" required value="${esc(book?.category || '')}"></div>
    <div class="field"><label>Shelf Location</label><input name="shelf_location" required value="${esc(book?.shelf_location || '')}"></div>
    <div class="field"><label>Total Copies</label><input name="total_copies" type="number" min="0" required value="${book?.total_copies ?? 1}"></div>
    <div class="field full"><label>Authors (comma-separated)</label><input name="authors" required value="${esc(book?.author_list?.map(a => a.author_name).join(', ') || book?.authors || '')}"></div>
  </form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="book-modal-form">Save Book</button>`);
}

function newMemberModal(member = null) {
  openModal(member ? 'Edit Member' : 'Register Member', 'Member email addresses must be unique.', `<form id="member-modal-form" data-form="member" data-id="${member?.member_id || ''}" class="form-grid">
    <div class="field full"><label>Full Name</label><input name="full_name" required value="${esc(member?.full_name || '')}"></div>
    <div class="field"><label>Email Address</label><input name="email" type="email" required value="${esc(member?.email || '')}"></div>
    <div class="field"><label>Phone Number</label><input name="phone_no" type="tel" inputmode="numeric" maxlength="10" minlength="10" pattern="[0-9]{10}" placeholder="10-digit mobile number" title="Enter exactly 10 digits" required value="${esc(member?.phone_no || '')}"></div>
    <div class="field full"><label>Address</label><input name="address" required value="${esc(member?.address || '')}"></div>
    <div class="field"><label>Joined On</label><input name="joined_on" type="date" required value="${esc(String(member?.joined_on || today()).slice(0, 10))}"></div>
    <div class="field"><label>Account Status</label><select name="status"><option ${!member || member.status === 'Active' ? 'selected' : ''}>Active</option><option ${member?.status === 'Suspended' ? 'selected' : ''}>Suspended</option><option ${member?.status === 'Expired' ? 'selected' : ''}>Expired</option></select></div>
  </form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="member-modal-form">Save Member</button>`);
}

function newAuthorModal(author = null) {
  openModal(author ? 'Edit Author' : 'Add Author', 'Authors can be linked to multiple catalog titles.', `<form id="author-modal-form" data-form="author" data-id="${author?.author_id || ''}">
    <div class="field"><label>Author Name</label><input name="author_name" required maxlength="180" value="${esc(author?.author_name || '')}"></div>
  </form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="author-modal-form">Save Author</button>`);
}

async function newReservationModal() {
  await ensureCatalogAndMembers();
  openModal('New Reservation', 'Only active members can place a hold.', `<form id="reservation-modal-form" data-form="reservation" class="form-grid">
    <div class="field full"><label>Member</label><input name="member_choice" list="member-modal-options" placeholder="Type member name or ID" required><datalist id="member-modal-options">${memberOptions()}</datalist></div>
    <div class="field full"><label>Book</label><input name="book_choice" list="book-modal-options" placeholder="Type book title or ISBN" required><datalist id="book-modal-options">${bookOptions()}</datalist></div>
    <div class="field"><label>Reservation Date</label><input name="reservation_date" type="date" value="${today()}" required></div>
    <div class="field"><label>Pickup Deadline</label><input name="pickup_deadline" type="date" value="${addDate(today(), 2)}" required></div>
    <div class="field"><label>Expiry Date</label><input name="expiry_date" type="date" value="${addDate(today(), 7)}" required></div>
  </form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="reservation-modal-form">Create Reservation</button>`);
}

function linkBookModal(author) {
  const linked = new Set(author.books.map(book => Number(book.book_id)));
  const choices = state.books.filter(book => !linked.has(Number(book.book_id)));
  openModal('Link Existing Book', `Link a catalog title to ${author.author_name}.`, choices.length
    ? `<form id="link-book-form" data-form="link-book" data-id="${author.author_id}"><div class="field"><label>Catalog Book</label><select name="book_id" required><option value="">Choose a title…</option>${choices.map(book => `<option value="${book.book_id}">${esc(book.title)} · ${esc(book.isbn)}</option>`).join('')}</select></div></form>`
    : empty('Everything is linked', 'There are no unlinked catalog books for this author.'), `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-submit-form="link-book-form" ${choices.length ? '' : 'disabled'}>Link Book</button>`);
}

function importModal(type) {
  state.importType = type;
  state.importRows = null;
  openModal(`Import ${type}`, 'All-or-nothing validation: every row must be valid before saving.', `<div class="import-box">
    <p style="font:700 16px var(--serif);margin:0 0 6px">Choose a CSV or JSON file</p>
    <p class="subtle-note" style="margin:0 0 14px">${type === 'books' ? 'Required: isbn, title, publisher, publication_year, category, shelf_location, total_copies, authors.' : 'Required: full_name, email, phone_no, address, joined_on, status.'}</p>
    <input id="import-file" type="file" accept=".csv,.json,application/json,text/csv">
  </div><div id="import-preview" class="subtle-note" style="margin-top:12px">No file selected.</div>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-coral" data-action="run-import" disabled id="run-import">Validate &amp; Import</button>`);
}

function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (quoted) {
      if (c === '"' && next === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); if (row.some(x => x.trim())) rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  row.push(field);
  if (row.some(x => x.trim())) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift().map(h => h.trim());
  return rows.map(values => Object.fromEntries(headers.map((h, i) => [h, (values[i] ?? '').trim()])));
}

function downloadTemplate(type) {
  const headers = type === 'books'
    ? ['isbn', 'title', 'publisher', 'publication_year', 'category', 'shelf_location', 'total_copies', 'authors']
    : ['full_name', 'email', 'phone_no', 'address', 'joined_on', 'status'];
  const sample = type === 'books'
    ? '9780000000001,Example Title,Example Publisher,2024,Fiction,A-01,2,"Author One; Author Two"'
    : 'Example Member,member@example.com,9876543210,"Bengaluru, Karnataka",2026-12-09,Active';
  const blob = new Blob([headers.join(',') + '\n' + sample + '\n'], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${type}-import-template.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function showReceipt(issue) {
  openModal('Circulation Slip', 'Print-ready issue & return receipt', `<div class="receipt">
    <div class="receipt-brand">Fieldnote</div>
    <div class="receipt-kicker">LIBRARY CIRCULATION SLIP</div>
    <div class="receipt-rule"></div>
    <div class="receipt-row"><span>Slip Number</span><strong>${loanCode(issue.issue_id)}</strong></div>
    <div class="receipt-row"><span>Member</span><strong>${esc(issue.member_name)}</strong></div>
    <div class="receipt-row"><span>Member ID</span><strong>#${issue.member_id}</strong></div>
    <div class="receipt-row"><span>Email</span><strong>${esc(issue.email || '—')}</strong></div>
    <div class="receipt-rule"></div>
    <div class="receipt-row"><span>Book</span><strong>${esc(issue.book_title)}</strong></div>
    <div class="receipt-row"><span>ISBN</span><strong>${esc(issue.isbn)}</strong></div>
    <div class="receipt-row"><span>Shelf</span><strong>${esc(issue.shelf_location)}</strong></div>
    <div class="receipt-rule"></div>
    <div class="receipt-row"><span>Issue Date</span><strong>${fmtDate(issue.issue_date)}</strong></div>
    <div class="receipt-row"><span>Due Date</span><strong>${fmtDate(issue.due_date)}</strong></div>
    <div class="receipt-row"><span>Return Date</span><strong>${fmtDate(issue.return_date)}</strong></div>
    ${issue.fine_amount ? `<div class="receipt-rule"></div>
      <div class="receipt-row"><span>Overdue Days</span><strong>${issue.overdue_days}</strong></div>
      <div class="receipt-row"><span>Fine (₹5/day, max ₹500)</span><strong>${money(issue.fine_amount)}</strong></div>
      <div class="receipt-row"><span>Fine Status</span><strong>${esc(issue.fine_status)}</strong></div>
      <div class="receipt-row"><span>Payment Date</span><strong>${fmtDate(issue.payment_date)}</strong></div>` : ''}
    <div class="receipt-rule"></div>
    <div class="receipt-note">Keep this slip for your records.</div>
  </div>`, `<button class="btn" data-action="close-modal">Close</button><button class="btn btn-coral" data-action="print-receipt">Print Slip</button>`);
  $('.modal')?.classList.add('receipt-modal');
}

async function openDetail(type, id) {
  try {
    const record = await api(`/api/${type === 'book' ? 'books' : type === 'member' ? 'members' : 'authors'}/${id}`);
    if (type === 'author') state.books = await api('/api/books');
    state.currentDetail = { type, record };
    $('#modal-root').innerHTML = `<div class="drawer-backdrop" data-close-drawer>
      <aside class="drawer">
        <div class="drawer-head">
          <div>
            <div class="drawer-kicker">${type.toUpperCase()} · #${id}</div>
            <h2>${esc(type === 'book' ? record.title : type === 'member' ? record.full_name : record.author_name)}</h2>
          </div>
          <button class="drawer-close" data-action="close-drawer" aria-label="Close">×</button>
        </div>
        ${detailContent(type, record)}
      </aside>
    </div>`;
  } catch (e) { showError(e); }
}

function detailContent(type, r) {
  if (type === 'book') {
    return `<div class="detail-grid">
      <div class="detail-item"><label>ISBN</label><strong>${esc(r.isbn)}</strong></div>
      <div class="detail-item"><label>Availability</label><strong>${r.available_copies} / ${r.total_copies}</strong></div>
      <div class="detail-item"><label>Category</label><strong>${esc(r.category)}</strong></div>
      <div class="detail-item"><label>Shelf Location</label><strong>${esc(r.shelf_location)}</strong></div>
      <div class="detail-item"><label>Publisher</label><strong>${esc(r.publisher)} (${r.publication_year})</strong></div>
      <div class="detail-item"><label>Active Loans</label><strong>${r.active_loans}</strong></div>
      <div class="detail-item" style="grid-column:1/-1"><label>Authors</label><strong>${esc(r.author_list.map(a => a.author_name).join(', '))}</strong></div>
    </div>
    <div class="heading-actions">
      <button class="btn btn-coral" data-action="start-issue-book" data-id="${r.book_id}" ${r.available_copies <= 0 ? 'disabled' : ''}>Issue This Title</button>
      <button class="btn" data-action="edit-book" data-id="${r.book_id}">Edit</button>
      <button class="btn btn-danger" data-action="delete-book" data-id="${r.book_id}">Delete</button>
    </div>
    <div class="drawer-section"><h3>Circulation History</h3>${r.history.length ? `<div class="table-wrap"><table><thead><tr><th>Member</th><th>Issued</th><th>Due</th><th>Status</th></tr></thead><tbody>${r.history.map(i => `<tr><td>${esc(i.member_name)}</td><td>${fmtDate(i.issue_date)}</td><td>${fmtDate(i.due_date)}</td><td>${statusPill(i.loan_status)}</td></tr>`).join('')}</tbody></table></div>` : empty('No issues recorded', 'This title has not been checked out yet.')}</div>`;
  }
  if (type === 'member') {
    return `<div class="detail-grid">
      <div class="detail-item"><label>Member ID</label><strong>#${r.member_id}</strong></div>
      <div class="detail-item"><label>Status</label><strong>${statusPill(r.status)}</strong></div>
      <div class="detail-item"><label>Email</label><strong>${esc(r.email)}</strong></div>
      <div class="detail-item"><label>Phone</label><strong>${esc(r.phone_no)}</strong></div>
      <div class="detail-item"><label>Joined On</label><strong>${fmtDate(r.joined_on)}</strong></div>
      <div class="detail-item"><label>Active Loans</label><strong>${r.active_loans}</strong></div>
      <div class="detail-item" style="grid-column:1/-1"><label>Address</label><strong>${esc(r.address)}</strong></div>
    </div>
    <div class="heading-actions">
      <button class="btn btn-coral" data-action="start-issue-member" data-id="${r.member_id}" ${r.status !== 'Active' ? 'disabled' : ''}>Issue a Book</button>
      <button class="btn" data-action="edit-member" data-id="${r.member_id}">Edit</button>
      <button class="btn btn-danger" data-action="delete-member" data-id="${r.member_id}">Delete</button>
    </div>
    <div class="drawer-section"><h3>Borrowing History</h3>${r.history.length ? `<div class="table-wrap"><table><thead><tr><th>Book</th><th>Issued</th><th>Due</th><th>Status</th></tr></thead><tbody>${r.history.map(i => `<tr><td>${esc(i.book_title)}</td><td>${fmtDate(i.issue_date)}</td><td>${fmtDate(i.due_date)}</td><td>${statusPill(i.loan_status)}</td></tr>`).join('')}</tbody></table></div>` : empty('No borrowing history', 'This member has not borrowed a book yet.')}</div>`;
  }
  return `<div class="detail-grid">
    <div class="detail-item"><label>Author ID</label><strong>AU-${String(r.author_id).padStart(4, '0')}</strong></div>
    <div class="detail-item"><label>Linked Titles</label><strong>${r.books.length}</strong></div>
  </div>
  <div class="heading-actions">
    <button class="btn btn-coral" data-action="link-book" data-id="${r.author_id}">Link Existing Book</button>
    <button class="btn" data-action="edit-author" data-id="${r.author_id}">Edit</button>
    <button class="btn btn-danger" data-action="delete-author" data-id="${r.author_id}">Delete</button>
  </div>
  <div class="drawer-section"><h3>Books by ${esc(r.author_name)}</h3>${r.books.length ? `<div class="activity-list">${r.books.map(b => `<div class="activity-row"><div class="activity-left"><span class="activity-dot"></span><div class="activity-text"><strong>${esc(b.title)}</strong>${esc(b.isbn)} · Shelf ${esc(b.shelf_location)}</div></div><span class="availability ${b.available_copies <= 0 ? 'none' : ''}">${b.available_copies}/${b.total_copies}</span></div>`).join('')}</div>` : empty('No titles linked', 'Link this author when adding or editing a book.')}</div>`;
}

function filterCurrentTable() {
  const query = ($('#view-search')?.value || '').toLowerCase();
  if (state.view === 'catalog') {
    const category = $('#category-filter')?.value || '';
    const rows = state.books.filter(b => (!category || b.category === category) && [b.title, b.isbn, b.authors, b.shelf_location, b.category].join(' ').toLowerCase().includes(query));
    $('#book-table-body').innerHTML = bookTable(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  } else if (state.view === 'members') {
    const status = $('#member-status-filter')?.value || '';
    const rows = state.members.filter(m => (!status || m.status === status) && [m.full_name, m.email, m.phone_no, m.member_id].join(' ').toLowerCase().includes(query));
    $('#member-table-body').innerHTML = memberTable(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  } else if (state.view === 'authors') {
    const rows = state.authors.filter(a => [a.author_name, a.author_id].join(' ').toLowerCase().includes(query));
    $('#author-table-body').innerHTML = authorsTable(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  } else if (state.view === 'circulation') {
    const filter = $('#issue-status-filter')?.value || 'All';
    const rows = state.issues.filter(i => (filter === 'All' || i.loan_status === filter) && [i.book_title, i.member_name, i.isbn, i.member_id].join(' ').toLowerCase().includes(query));
    $('#issue-table-body').innerHTML = issueRows(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  } else if (state.view === 'fines') {
    const filter = $('#fine-status-filter')?.value || 'All';
    const rows = state.fines.rows.filter(f => (filter === 'All' || f.status === filter) && [f.member_name, f.book_title, f.isbn, f.member_id].join(' ').toLowerCase().includes(query));
    $('#fine-table-body').innerHTML = fineRows(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  } else if (state.view === 'reservations') {
    const filter = $('#reservation-status-filter')?.value || 'All';
    const rows = state.reservations.filter(r => (filter === 'All' || r.status === filter) && [r.member_name, r.book_title, r.isbn, r.member_id].join(' ').toLowerCase().includes(query));
    $('#reservation-table-body').innerHTML = reservationRows(rows);
    $('#view-count').textContent = `${rows.length} shown`;
  }
}

// Delegated form submissions (inspector)
$('#page-content').addEventListener('submit', async event => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const type = form.dataset.form;
  const data = formData(form);
  try {
    if (type === 'issue') {
      const member_id = parseChoice(data.member_choice), book_id = parseChoice(data.book_choice);
      if (!Number.isInteger(member_id) || !Number.isInteger(book_id)) throw new Error('Choose a member and a book from the suggestion list.');
      const res = await api('/api/issues', { method: 'POST', body: { member_id, book_id, issue_date: data.issue_date, duration_days: state.issueDuration } });
      state.selectedIssueId = res.issue_id;
      state.inspectorTab = 'overview';
      toast('Book issued successfully.');
      await renderView();
    } else if (type === 'return') {
      await api(`/api/issues/${data.issue_id}/return`, { method: 'POST', body: { return_date: data.return_date, pay_fine_now: Boolean(form.elements.pay_fine_now?.checked) } });
      state.inspectorTab = 'overview';
      toast('Book return recorded.');
      await renderView();
    }
  } catch (error) { showError(error); }
});

// Modal form submissions
$('#modal-root').addEventListener('input', event => {
  if (event.target.matches('input[name="phone_no"]')) {
    event.target.value = event.target.value.replace(/\D/g, '').slice(0, 10);
  }
});
$('#modal-root').addEventListener('submit', async event => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const type = form.dataset.form, id = form.dataset.id, data = formData(form);
  try {
    if (type === 'issue') {
      const member_id = parseChoice(data.member_choice), book_id = parseChoice(data.book_choice);
      if (!Number.isInteger(member_id) || !Number.isInteger(book_id)) throw new Error('Choose a member and a book from the suggestion list.');
      const res = await api('/api/issues', { method: 'POST', body: { member_id, book_id, issue_date: data.issue_date, duration_days: state.issueDuration } });
      state.selectedIssueId = res.issue_id;
      toast('Book issued successfully.');
      closeModal();
      await renderView();
    } else if (type === 'book') {
      data.authors = data.authors.split(',').map(x => x.trim()).filter(Boolean);
      await api(id ? `/api/books/${id}` : '/api/books', { method: id ? 'PUT' : 'POST', body: data });
      toast(id ? 'Book updated.' : 'Book added.');
      closeModal();
      await renderView();
    } else if (type === 'member') {
      await api(id ? `/api/members/${id}` : '/api/members', { method: id ? 'PUT' : 'POST', body: data });
      toast(id ? 'Member updated.' : 'Member registered.');
      closeModal();
      await renderView();
    } else if (type === 'author') {
      await api(id ? `/api/authors/${id}` : '/api/authors', { method: id ? 'PUT' : 'POST', body: data });
      toast(id ? 'Author updated.' : 'Author added.');
      closeModal();
      await renderView();
    } else if (type === 'link-book') {
      await api(`/api/authors/${id}/books`, { method: 'POST', body: { book_id: Number(data.book_id) } });
      toast('Book linked to author.');
      closeModal();
      await openDetail('author', id);
    } else if (type === 'reservation') {
      const member_id = parseChoice(data.member_choice), book_id = parseChoice(data.book_choice);
      if (!Number.isInteger(member_id) || !Number.isInteger(book_id)) throw new Error('Choose a member and a book from the suggestion list.');
      await api('/api/reservations', { method: 'POST', body: { member_id, book_id, reservation_date: data.reservation_date, pickup_deadline: data.pickup_deadline, expiry_date: data.expiry_date } });
      toast('Reservation created.');
      closeModal();
      await renderView();
    }
  } catch (error) { showError(error); }
});

// Input & change listeners
$('#page-content').addEventListener('input', event => {
  if (event.target.id === 'issue-date') {
    const due = $('#issue-due-date');
    if (due) due.textContent = fmtDate(addDate(event.target.value, state.issueDuration));
  }
  if (event.target.id === 'return-date') { state.returnDate = event.target.value; updateReturnPreview($('#inspector-pane') || document); }
  if (event.target.id === 'return-issue') updateReturnPreview($('#inspector-pane') || document);
  if (event.target.id === 'view-search') filterCurrentTable();
});

$('#page-content').addEventListener('change', event => {
  if (event.target.id === 'trend-window') {
    state.trendDays = Number(event.target.value);
    const wrap = $('.trend-chart-wrap');
    if (wrap) wrap.innerHTML = buildTrendChart();
  }
  if (['category-filter', 'member-status-filter', 'issue-status-filter', 'fine-status-filter', 'reservation-status-filter'].includes(event.target.id)) {
    filterCurrentTable();
  }
  if (event.target.id === 'return-issue' || event.target.id === 'return-date') {
    updateReturnPreview($('#inspector-pane') || document);
  }
});

$('#modal-root').addEventListener('input', event => {
  if (event.target.id === 'modal-issue-date') {
    const el = $('#modal-issue-due-date');
    if (el) el.textContent = fmtDate(addDate(event.target.value, state.issueDuration));
  }
});

$('#modal-root').addEventListener('change', async event => {
  if (event.target.id === 'import-file') {
    const file = event.target.files?.[0];
    const target = $('#import-preview');
    if (!file || !target) return;
    try {
      let rows;
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : null;
      } else if (file.name.toLowerCase().endsWith('.csv')) {
        rows = parseCSV(await file.text());
      } else throw new Error('Choose a .csv or .json file.');
      if (!rows?.length) throw new Error('No records were found in the file.');
      state.importRows = rows;
      target.innerHTML = `<strong style="color:var(--emerald-text)">${rows.length} row(s) ready.</strong> Every row will be validated before anything is saved.`;
      $('#run-import').disabled = false;
    } catch (error) {
      state.importRows = null;
      target.textContent = error.message;
      $('#run-import').disabled = true;
    }
  }
});

// Page click delegation
$('#page-content').addEventListener('click', async event => {
  const actionBtn = event.target.closest('[data-action]');
  if (actionBtn) {
    event.stopPropagation();
    const action = actionBtn.dataset.action, id = actionBtn.dataset.id;
    try {
      if (action === 'refresh') await renderView();
      else if (action === 'new-issue') await newIssueModal();
      else if (action === 'new-book') newBookModal();
      else if (action === 'new-member') newMemberModal();
      else if (action === 'new-author') newAuthorModal();
      else if (action === 'new-reservation') await newReservationModal();
      else if (action === 'import') importModal(actionBtn.dataset.type);
      else if (action === 'template') downloadTemplate(actionBtn.dataset.type);
      else if (action === 'quick-return') {
        state.selectedIssueId = Number(id);
        state.inspectorTab = 'return';
        if (state.view === 'dashboard') {
          const pane = $('#inspector-pane');
          if (pane) pane.innerHTML = renderInspector();
          $$('[data-select-issue]').forEach(r => r.classList.toggle('selected-row', r.dataset.selectIssue === String(id)));
          pane?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
          await setView('dashboard');
        }
      } else if (action === 'renew') {
        const result = await api(`/api/issues/${id}/renew`, { method: 'POST', body: {} });
        toast(`Renewed. New due date: ${fmtDate(result.due_date)}.`);
        await renderView();
      } else if (action === 'receipt') {
        const issue = await api(`/api/issues/${id}`);
        showReceipt(issue);
      } else if (action === 'fine-receipt') {
        const issue = await api(`/api/issues/${actionBtn.dataset.issueId}`);
        showReceipt(issue);
      } else if (action === 'pay-fine' || action === 'waive-fine') {
        const status = action === 'pay-fine' ? 'Paid' : 'Waived';
        if (!confirm(`Mark fine #${id} as ${status}?`)) return;
        await api(`/api/fines/${id}`, { method: 'PATCH', body: { status, payment_date: today() } });
        toast(status === 'Paid' ? 'Fine marked as paid.' : 'Fine waived.');
        await renderView();
      } else if (action === 'fulfil-reservation') {
        if (!confirm('Convert this pending reservation into an active loan?')) return;
        await api(`/api/reservations/${id}/fulfil`, { method: 'POST', body: { issue_date: today(), duration_days: 14 } });
        toast('Reservation fulfilled and book issued.');
        await renderView();
      } else if (action === 'cancel-reservation') {
        if (!confirm('Cancel this reservation?')) return;
        await api(`/api/reservations/${id}`, { method: 'PATCH', body: { status: 'Cancelled' } });
        toast('Reservation cancelled.');
        await renderView();
      } else if (action === 'member-reserve') {
        await api('/api/member/reservations', { method: 'POST', body: { book_id: Number(id) } });
        toast('Book reserved! Pick it up within 2 days.');
        await renderView();
      }
    } catch (error) { showError(error); }
    return;
  }

  const inspectorTab = event.target.closest('[data-inspector-tab]');
  if (inspectorTab) {
    state.inspectorTab = inspectorTab.dataset.inspectorTab;
    const pane = $('#inspector-pane');
    if (pane) pane.innerHTML = renderInspector();
    return;
  }

  const duration = event.target.closest('[data-duration]');
  if (duration) {
    state.issueDuration = Number(duration.dataset.duration);
    $$('[data-duration]').forEach(x => x.classList.toggle('active', x === duration));
    const date = $('#issue-date')?.value || today();
    const due = $('#issue-due-date');
    if (due) due.textContent = fmtDate(addDate(date, state.issueDuration));
    return;
  }

  const selectRow = event.target.closest('[data-select-issue]');
  if (selectRow) {
    state.selectedIssueId = Number(selectRow.dataset.selectIssue);
    $$('[data-select-issue]').forEach(r => r.classList.toggle('selected-row', r === selectRow));
    const pane = $('#inspector-pane');
    if (pane) pane.innerHTML = renderInspector();
    return;
  }

  const open = event.target.closest('[data-open]');
  if (open) { openDetail(open.dataset.open, open.dataset.id); return; }

  const viewBtn = event.target.closest('[data-view]');
  if (viewBtn) { setView(viewBtn.dataset.view); }
});

// Modal & drawer clicks
$('#modal-root').addEventListener('click', async event => {
  if (event.target.matches('[data-close-backdrop]') || event.target.matches('[data-close-drawer]')) {
    closeModal();
    return;
  }
  const modalDuration = event.target.closest('[data-modal-duration]');
  if (modalDuration) {
    state.issueDuration = Number(modalDuration.dataset.modalDuration);
    $$('[data-modal-duration]').forEach(x => x.classList.toggle('active', x === modalDuration));
    const date = $('#modal-issue-date')?.value || today();
    const due = $('#modal-issue-due-date');
    if (due) due.textContent = fmtDate(addDate(date, state.issueDuration));
    return;
  }
  const submit = event.target.closest('[data-submit-form]');
  if (submit) {
    const form = $(`#${submit.dataset.submitForm}`);
    if (form?.reportValidity()) form.requestSubmit();
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action, id = button.dataset.id;
  try {
    if (action === 'close-modal' || action === 'close-drawer') { closeModal(); return; }
    if (action === 'print-receipt') { window.print(); return; }
    if (action === 'start-issue-book' || action === 'start-issue-member') {
      const detail = state.currentDetail?.record;
      if (!detail) return;
      closeModal();
      await newIssueModal(action === 'start-issue-book' ? detail : null, action === 'start-issue-member' ? detail : null);
      return;
    }
    if (action === 'run-import') {
      if (!state.importRows?.length) return;
      button.disabled = true;
      button.textContent = 'Importing…';
      const result = await api(`/api/import/${state.importType}`, { method: 'POST', body: { records: state.importRows } });
      toast(result.message);
      closeModal();
      await renderView();
      return;
    }
    if (action === 'link-book') {
      const r = state.currentDetail?.record;
      if (r && String(r.author_id) === String(id)) linkBookModal(r);
      return;
    }
    if (action === 'edit-book' || action === 'edit-member' || action === 'edit-author') {
      const type = action.split('-')[1];
      const r = state.currentDetail?.record;
      if (!r || String(r[`${type}_id`]) !== String(id)) return;
      closeModal();
      if (type === 'book') newBookModal(r);
      if (type === 'member') newMemberModal(r);
      if (type === 'author') newAuthorModal(r);
      return;
    }
    if (action === 'delete-book' || action === 'delete-member' || action === 'delete-author') {
      const type = action.split('-')[1];
      if (!confirm(`Delete this ${type} record? This cannot be undone.`)) return;
      await api(`/api/${type === 'book' ? 'books' : type === 'member' ? 'members' : 'authors'}/${id}`, { method: 'DELETE' });
      toast(`${type[0].toUpperCase() + type.slice(1)} deleted.`);
      closeModal();
      await renderView();
    }
  } catch (error) { showError(error); }
});

// Topbar & Sidebar interactions
$('#sidebar').addEventListener('click', event => {
  const nav = event.target.closest('[data-view]');
  if (nav) setView(nav.dataset.view);
});

$('#mobile-menu').addEventListener('click', () => {
  $('#sidebar').classList.toggle('open');
  $('#sidebar-backdrop').classList.toggle('open');
});
$('#sidebar-backdrop').addEventListener('click', closeSidebar);

$('#alerts-btn').addEventListener('click', event => {
  event.stopPropagation();
  $('#profile-popover').classList.add('hidden');
  renderAlertsPopover();
  $('#alerts-popover').classList.toggle('hidden');
});

$('#alerts-popover').addEventListener('click', async event => {
  const issueBtn = event.target.closest('[data-alert-issue]');
  if (issueBtn) {
    $('#alerts-popover').classList.add('hidden');
    state.selectedIssueId = Number(issueBtn.dataset.alertIssue);
    state.inspectorTab = 'return';
    await setView('dashboard');
    return;
  }
  const jump = event.target.closest('[data-view-jump]');
  if (jump) {
    $('#alerts-popover').classList.add('hidden');
    await setView(jump.dataset.viewJump);
  }
});

$('#profile-btn').addEventListener('click', event => {
  event.stopPropagation();
  $('#alerts-popover').classList.add('hidden');
  $('#profile-popover').classList.toggle('hidden');
});

// Global Search
$('#global-search').addEventListener('input', () => {
  clearTimeout(state.searchTimer);
  const value = $('#global-search').value.trim();
  const result = $('#search-results');
  if (value.length < 2) { result.classList.add('hidden'); return; }
  state.searchTimer = setTimeout(async () => {
    try {
      const data = await api(`/api/search?q=${encodeURIComponent(value)}`);
      let html = '';
      if (data.books.length) html += `<div class="search-result-group">Books</div>${data.books.map(b => `<button class="search-result" data-global-open="book" data-id="${b.book_id}"><span>${esc(b.title)} <small>· ${esc(b.isbn)}</small></span><small>${b.available_copies} avail</small></button>`).join('')}`;
      if (data.members.length) html += `<div class="search-result-group">Members</div>${data.members.map(m => `<button class="search-result" data-global-open="member" data-id="${m.member_id}"><span>${esc(m.full_name)}</span><small>#${m.member_id}</small></button>`).join('')}`;
      if (data.authors.length) html += `<div class="search-result-group">Authors</div>${data.authors.map(a => `<button class="search-result" data-global-open="author" data-id="${a.author_id}"><span>${esc(a.author_name)}</span><small>${a.books_count} books</small></button>`).join('')}`;
      result.innerHTML = html || '<div class="popover-empty">No matching records.</div>';
      result.classList.remove('hidden');
    } catch {
      result.innerHTML = '<div class="popover-empty">Search is unavailable.</div>';
      result.classList.remove('hidden');
    }
  }, 180);
});

$('#search-results').addEventListener('click', event => {
  const item = event.target.closest('[data-global-open]');
  if (!item) return;
  openDetail(item.dataset.globalOpen, item.dataset.id);
  $('#search-results').classList.add('hidden');
  $('#global-search').value = '';
});

document.addEventListener('click', event => {
  if (!event.target.closest('.global-search-wrap')) $('#search-results').classList.add('hidden');
  if (!event.target.closest('.topbar-popover-wrap')) {
    $('#alerts-popover').classList.add('hidden');
    $('#profile-popover').classList.add('hidden');
  }
});

document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('#global-search').focus();
  }
  if (event.key === 'Escape') {
    closeModal();
    $('#search-results').classList.add('hidden');
    $('#alerts-popover').classList.add('hidden');
    $('#profile-popover').classList.add('hidden');
  }
});

function showAuthScreen(needsSetup = false, errorMsg = '') {
  if (needsSetup) state.authMode = 'register';
  const screen = $('#auth-screen');
  const shell = $('#app-shell');
  shell?.classList.add('hidden');
  screen?.classList.remove('hidden');

  const isReg = state.authMode === 'register';
  screen.innerHTML = `<div class="auth-card">
    <div class="auth-brand">
      <div class="auth-brand-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none">
          <path d="M14 2.5L24 6.5V13.8C24 19.6 19.8 24.3 14 26C8.2 24.3 4 19.6 4 13.8V6.5L14 2.5Z" stroke="#E8653F" stroke-width="2.1" fill="rgba(232,101,63,0.16)"/>
          <path d="M9.5 11.2L14 14.5L18.5 11.2M14 14.5V20.5" stroke="#F7B39B" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div>
        <h1>Fieldnote</h1>
        <small>Library Staff Access</small>
      </div>
    </div>

    <div class="auth-tabs">
      <button type="button" class="auth-tab ${!isReg ? 'active' : ''}" data-auth-mode="login">Sign In</button>
      <button type="button" class="auth-tab ${isReg ? 'active' : ''}" data-auth-mode="register">Create Account</button>
    </div>

    ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}

    <form id="auth-form" class="form-stack">
      ${isReg ? `<div class="field"><label for="auth-name">Full Name</label><input id="auth-name" name="full_name" required placeholder="e.g. Rahul V P" autocomplete="name"></div>
      <div class="field"><label for="auth-role">Account Role</label><select id="auth-role" name="role"><option value="Librarian">Librarian (Admin)</option><option value="Member">Member (User)</option></select></div>` : ''}
      <div class="field"><label for="auth-email">Email</label><input id="auth-email" name="email" type="email" required placeholder="librarian@fieldnote.org" autocomplete="email"></div>
      <div class="field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" required minlength="6" placeholder="At least 6 characters" autocomplete="${isReg ? 'new-password' : 'current-password'}"></div>
      <button class="btn btn-coral btn-full" type="submit" id="auth-submit">${isReg ? 'Create Account & Enter Desk' : 'Sign In to Desk'}</button>
    </form>

    <p class="auth-note">${needsSetup ? 'No staff accounts exist yet. Create the first librarian account to get started.' : 'Secured with Supabase PostgreSQL session authentication.'}</p>
  </div>`;
}

function hideAuthScreen() {
  $('#auth-screen')?.classList.add('hidden');
  $('#app-shell')?.classList.remove('hidden');
}

$('#auth-screen').addEventListener('click', event => {
  const tab = event.target.closest('[data-auth-mode]');
  if (!tab) return;
  state.authMode = tab.dataset.authMode;
  showAuthScreen(false);
});

$('#auth-screen').addEventListener('submit', async event => {
  const form = event.target.closest('#auth-form');
  if (!form) return;
  event.preventDefault();
  const btn = $('#auth-submit');
  btn.disabled = true;
  btn.textContent = state.authMode === 'register' ? 'Creating account…' : 'Signing in…';
  try {
    const data = formData(form);
    const endpoint = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const res = await api(endpoint, { method: 'POST', body: data });
    state.user = res.user;
    updateGreeting();
    hideAuthScreen();
    await setView('dashboard');
  } catch (err) {
    showAuthScreen(false, err.message);
  }
});

$('#logout-btn')?.addEventListener('click', async () => {
  $('#profile-popover')?.classList.add('hidden');
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
  } catch { /* ignore */ }
  state.user = null;
  state.authMode = 'login';
  showAuthScreen(false);
});

// Boot
(async () => {
  updateGreeting();
  try {
    await api('/api/health');
    const session = await api('/api/auth/me');
    if (session.authenticated && session.user) {
      state.user = session.user;
      updateGreeting();
      hideAuthScreen();
      await setView('dashboard');
    } else {
      showAuthScreen(Boolean(session.needs_setup));
    }
  } catch (error) {
    hideAuthScreen();
    $('#page-content').innerHTML = `<div class="page-wrap"><div class="panel">${empty('Supabase connection needed', 'Paste your Supabase DATABASE_URL in .env, run db/schema.sql in the Supabase SQL Editor, and restart the server.')}<div style="text-align:center;padding:0 0 24px"><p class="subtle-note">${esc(error.message)}</p><button class="btn btn-coral" data-action="refresh">Retry Connection</button></div></div></div>`;
  }
})();
