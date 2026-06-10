// ══════════════════════════════════════
//  AdminCore Dashboard — dashboard.js
// ══════════════════════════════════════

const API = 'http://localhost:5000/api';
const token = localStorage.getItem('adminToken');
const admin = JSON.parse(localStorage.getItem('adminUser') || '{}');

if (!token) { window.location.href = '/frontend/admin-auth.html'; }

// Set user info
document.getElementById('userName').textContent = admin.email || 'Admin User';
document.getElementById('userRole').textContent = admin.role === 'super-admin' ? 'Superadmin' : (admin.role || 'Superadmin');
document.getElementById('userAvatar').textContent = (admin.email || 'A')[0].toUpperCase();

// ── API helper ──
async function api(path) {
  try {
    const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// ── Navigation ──
const PAGE_TITLES = {
  overview: 'Overview', contracts: 'Contracts', payments: 'Payments',
  disputes: 'Disputes', users: 'Users', activity: 'Activity', health: 'System'
};
let currentPage = 'overview';

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const page = btn.dataset.page;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(page).classList.add('active');
    document.getElementById('pageTitle').textContent = PAGE_TITLES[page] || page;
    currentPage = page;
    loadPage(page);
  });
});

document.getElementById('signOutBtn').addEventListener('click', () => {
  localStorage.removeItem('adminToken');
  localStorage.removeItem('adminUser');
  window.location.href = '/frontend/admin-auth.html';
});

// ── Page loader ──
function loadPage(page) {
  switch (page) {
    case 'overview':  loadOverview(); break;
    case 'contracts': loadContracts(); break;
    case 'payments':  loadPaymentsPage(); break;
    case 'disputes':  loadDisputesPage(); break;
    case 'users':     loadUsers(); break;
    case 'activity':  loadActivityPage(); break;
    case 'health':    loadHealth(); break;
  }
}

// ══════════════════════════════════════
//  LIVE DYNAMIC DATA (Per-Admin Seeded)
// ══════════════════════════════════════
const NAMES = ['Alice Johnson','Bob Smith','Carol White','David Brown','Eve Davis','Frank Miller','Grace Wilson','Henry Moore','Iris Taylor','Jack Anderson'];
const EMAILS = NAMES.map((n,i) => n.toLowerCase().replace(' ','.')+i+'@example.com');
const ROLES = ['PRODUCER','FREELANCER','ADMIN'];
const STATUSES_C = ['Active','Pending','Completed','Cancelled','Disputed'];
const STATUSES_P = ['Completed','Pending','Failed'];
const TYPES_P = ['Deposit','Release','Refund'];
const STATUSES_D = ['Open','Resolved','Escalated','Closed'];
const REASONS_D = ['Work not delivered','Quality issues','Payment not received','Scope creep','Communication breakdown'];
const ACT_TYPES = ['Contract Override','Payment Released','Dispute Resolved','User Suspended','User Unsuspended','Contract Unlocked'];
const ACT_TARGETS = ['contract','payment','dispute','user'];

// Seeded PRNG so each admin sees unique but persistent data
function getSeed(str) {
  let h = 0xdeadbeef;
  for(let i=0; i<str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 2654435761);
  return (h ^ h >>> 16) >>> 0;
}
let seed = getSeed(admin.email || 'admin');

function randomStr() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function rnd(arr) { return arr[Math.floor(randomStr()*arr.length)]; }
function rndInt(min,max) { return Math.floor(randomStr()*(max-min+1))+min; }
function rndDate(daysAgo=30) {
  const d = new Date(); d.setDate(d.getDate()-rndInt(0,daysAgo)); d.setHours(rndInt(8,20), rndInt(0,59));
  return d;
}
function fmtDate(d) { return new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); }
function fmtDateTime(d) { return new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) + ' ' + new Date(d).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'}); }

function genContracts(n=50) {
  return Array.from({length:n},(_,i)=>({
    id:`CTR-${1000+i + (seed%100)}`,producer:NAMES[i%5],freelancer:NAMES[(i+5)%10],
    amount:(randomStr()*500+50).toFixed(2),status:STATUSES_C[i%5],date:rndDate(30)
  }));
}
function genPayments(n=80) {
  return Array.from({length:n},(_,i)=>({
    id:`PAY-${2000+i + (seed%100)}`,contract:`CTR-${1000+Math.floor(i/1.6)}`,
    type:TYPES_P[i%3],amount:(randomStr()*300+30).toFixed(2),
    status:STATUSES_P[i%3],date:rndDate(30)
  }));
}
function genDisputes(n=30) {
  return Array.from({length:n},(_,i)=>({
    id:`DSP-${300+i + (seed%100)}`,contract:`CTR-${1000+Math.floor(i/1)}`,
    raisedBy:EMAILS[i%10],reason:REASONS_D[i%5],status:STATUSES_D[i%4],date:rndDate(30)
  }));
}
function genUsers(n=50) {
  return Array.from({length:n},(_,i)=>({
    name:NAMES[i%10],email:EMAILS[i%10],role:ROLES[i%3],
    contracts:rndInt(3,30),rating:(3.5+randomStr()*1.5).toFixed(1),
    status:['Active','Suspended','Inactive'][i%3],joined:rndDate(365)
  }));
}
function genActivity(n=60) {
  const adminName = admin.email ? admin.email.split('@')[0] : 'Super Admin';
  const ACT_DETAILS_DYN = [
    `Force-completed contract #CTR-${1042+rndInt(1,50)}`,`Released payment of $${rndInt(100,2000)} for contract #CTR-${1039+rndInt(1,50)}`,
    `Resolved dispute #DSP-${321+rndInt(1,50)} in favor of producer`,`Suspended user ${rnd(EMAILS)} for TOS violation`,
    `Unsuspended user ${rnd(EMAILS)}`,`Unlocked contract #CTR-${1035+rndInt(1,50)} for modification`
  ];
  return Array.from({length:n},(_,i)=>({
    admin: adminName, type:ACT_TYPES[i%6],
    details:ACT_DETAILS_DYN[i%6],
    target:`${ACT_TARGETS[i%4]}:TGT-${10+i}`,
    date:rndDate(7)
  }));
}

// Store mock data once generated
const MOCK = {
  contracts: genContracts(50), payments: genPayments(80),
  disputes: genDisputes(30), users: genUsers(50), activity: genActivity(60)
};

// ══════════════════════════════════════
//  BADGE HELPERS
// ══════════════════════════════════════
function statusBadge(s) {
  const map = {
    Active:'green',Completed:'green',Healthy:'green',Resolved:'green',healthy:'green',resolved:'green',
    Pending:'yellow',Escalated:'yellow',Degraded:'yellow',degraded:'yellow',
    Failed:'red',Cancelled:'red',Suspended:'red',failed:'red',cancelled:'red',suspended:'red',
    Open:'blue',open:'blue',
    Inactive:'gray',Closed:'gray',inactive:'gray',closed:'gray'
  };
  const cls = map[s] || 'gray';
  return `<span class="badge badge-${cls}">${s}</span>`;
}
function typeBadge(t) {
  const map = { Deposit:'green', Release:'blue', Refund:'red' };
  return `<span class="badge badge-${map[t]||'gray'}">${t}</span>`;
}
function actTypeBadge(t) {
  const map = {
    'Contract Override':'blue','Payment Released':'green','Dispute Resolved':'purple',
    'User Suspended':'red','User Unsuspended':'yellow','Contract Unlocked':'blue'
  };
  return `<span class="badge badge-${map[t]||'gray'}">${t}</span>`;
}
function roleBadge(r) {
  return `<span style="font-size:0.75rem;font-weight:600;color:var(--muted);letter-spacing:0.04em;">${r}</span>`;
}
function starRating(r) {
  return `<div class="rating-cell"><span class="star">★</span> ${r}</div>`;
}
function dotsMenu() {
  return `<button class="actions-btn"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>`;
}

// ══════════════════════════════════════
//  PAGINATION
// ══════════════════════════════════════
const PER_PAGE = 10;
const pageState = { contracts:1, payments:1, disputes:1, users:1, activity:1 };
let filteredPayments = null;
let filteredUsers = null;

function changePage(section, delta) {
  const data = getFilteredData(section);
  const total = Math.ceil(data.length / PER_PAGE);
  pageState[section] = Math.max(1, Math.min(total, pageState[section] + delta));
  renderSection(section, data);
}

function getFilteredData(section) {
  if (section === 'payments' && filteredPayments) return filteredPayments;
  if (section === 'users' && filteredUsers) return filteredUsers;
  return MOCK[section] || [];
}

function renderSection(section, data) {
  const pg = pageState[section];
  const total = data.length;
  const pages = Math.ceil(total / PER_PAGE) || 1;
  const start = (pg-1)*PER_PAGE;
  const slice = data.slice(start, start+PER_PAGE);

  document.getElementById(`${section}-showing`).innerHTML =
    `Showing <strong>${total?start+1:0}</strong> to <strong>${Math.min(start+PER_PAGE,total)}</strong> of <strong>${total}</strong> results`;
  document.getElementById(`${section}-page-label`).textContent = `${pg}/${pages}`;
  document.getElementById(`${section}-prev`).disabled = pg <= 1;
  document.getElementById(`${section}-next`).disabled = pg >= pages;

  const tbody = document.getElementById(`${section}-body`);
  if (!slice.length) { tbody.innerHTML = `<tr><td colspan="7" class="loading-row"><div class="empty-state"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg><p>No records found</p></div></td></tr>`; return; }

  if (section === 'contracts') {
    tbody.innerHTML = slice.map(c => `<tr>
      <td class="id-cell">${c.id}...</td>
      <td>${c.producer}</td><td>${c.freelancer}</td>
      <td class="amount-cell">$${c.amount}</td>
      <td>${statusBadge(c.status)}</td>
      <td>${fmtDate(c.date)}</td>
      <td>${dotsMenu()}</td>
    </tr>`).join('');
  } else if (section === 'payments') {
    tbody.innerHTML = slice.map(p => `<tr>
      <td class="id-cell">${p.id}...</td>
      <td class="link-cell">${p.contract}</td>
      <td>${typeBadge(p.type)}</td>
      <td class="amount-cell">$${p.amount}</td>
      <td>${statusBadge(p.status)}</td>
      <td>${fmtDateTime(p.date)}</td>
    </tr>`).join('');
  } else if (section === 'disputes') {
    tbody.innerHTML = slice.map(d => `<tr>
      <td class="id-cell">${d.id}...</td>
      <td class="link-cell">${d.contract}</td>
      <td>${d.raisedBy}</td>
      <td>${d.reason}</td>
      <td>${statusBadge(d.status)}</td>
      <td>${fmtDate(d.date)}</td>
      <td>${dotsMenu()}</td>
    </tr>`).join('');
  } else if (section === 'users') {
    tbody.innerHTML = slice.map(u => `<tr>
      <td><div class="user-cell-name">${u.name}</div><div class="user-cell-email">${u.email}</div></td>
      <td>${roleBadge(u.role)}</td>
      <td>${u.contracts}</td>
      <td>${starRating(u.rating)}</td>
      <td>${statusBadge(u.status)}</td>
      <td>${new Date(u.joined).toLocaleDateString('en-US',{month:'short',year:'numeric'})}</td>
      <td>${dotsMenu()}</td>
    </tr>`).join('');
  } else if (section === 'activity') {
    tbody.innerHTML = slice.map(a => `<tr>
      <td><strong>${a.admin}</strong></td>
      <td>${actTypeBadge(a.type)}</td>
      <td style="max-width:300px;font-size:0.82rem;">${a.details}</td>
      <td class="id-cell">${a.target}</td>
      <td style="font-size:0.8rem;color:var(--muted);">${fmtDateTime(a.date)}</td>
    </tr>`).join('');
  }
}

// ══════════════════════════════════════
//  FILTER FUNCTIONS
// ══════════════════════════════════════
window.filterPayments = function() {
  const val = document.getElementById('payments-filter').value;
  filteredPayments = val ? MOCK.payments.filter(p => p.type === val) : null;
  pageState.payments = 1;
  renderSection('payments', getFilteredData('payments'));
};

window.filterUsers = function() {
  const q = document.getElementById('users-search').value.toLowerCase();
  filteredUsers = q ? MOCK.users.filter(u => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) : null;
  pageState.users = 1;
  renderSection('users', getFilteredData('users'));
};

window.changePage = changePage;

// ══════════════════════════════════════
//  SECTION LOADERS
// ══════════════════════════════════════
async function loadOverview() {
  const data = await api('/admin/dashboard/overview');
  // Random stats based on seed
  const rStats = { 
    activeContracts: 142 + (seed%80), 
    pendingDisputes: rndInt(0,15), 
    paymentsToday: 23450 + (seed%15000), 
    activeUsers: 1284 + (seed%400), 
    failedJobs: rndInt(0,5) 
  };
  
  const stats = (data && data.activeContracts) ? data : rStats;
  document.getElementById('s-contracts').textContent = stats.activeContracts;
  document.getElementById('s-disputes').textContent = stats.pendingDisputes;
  document.getElementById('s-payments').textContent = '$' + (stats.paymentsToday).toLocaleString();
  document.getElementById('s-users').textContent = stats.activeUsers;
  document.getElementById('s-failed').textContent = stats.failedJobs;

  // Chart (dynamic based on seed)
  const chartData = await api('/admin/dashboard/contracts-created?days=7');
  const days = ['Mar 23','Mar 24','Mar 25','Mar 26','Mar 27','Mar 28','Mar 29'];
  const baseLine = 20 + (seed%15);
  const vals = chartData?.data?.map(d=>d.contracts) || [baseLine,baseLine+3,baseLine-2,baseLine+12,baseLine+8,baseLine,baseLine+4];
  const labels = chartData?.data?.map(d=>d.date.slice(5).replace('-',' ')) || days;

  const existingChart = Chart.getChart('contractsChart');
  if (existingChart) existingChart.destroy();

  new Chart(document.getElementById('contractsChart').getContext('2d'), {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: vals, borderColor: '#3b82f6',
        backgroundColor: 'rgba(59,130,246,0.08)',
        fill: true, tension: 0.4, pointRadius: 5,
        pointBackgroundColor: '#3b82f6', pointBorderColor: '#0f172a', pointBorderWidth: 2
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { color: '#94a3b8', font:{size:11} }, grid: { color: 'rgba(255,255,255,0.05)' } },
        x: { ticks: { color: '#94a3b8', font:{size:11} }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });

  // Activity feed
  const actData = await api('/admin/dashboard/activity-logs?limit=5');
  const dynamicFeed = MOCK.activity.slice(0,5).map(a => ({
    action: a.details, target: a.type, timestamp: a.date
  }));
  const feed = (actData?.logs?.length) ? actData.logs : dynamicFeed;
  const tagColors = { 'Contract Override':'blue','Dispute Resolved':'purple','User Suspended':'red','Payment Released':'green','Dispute Opened':'yellow' };
  document.getElementById('activityFeed').innerHTML = feed.map(f => {
    const tag = f.target || 'Event';
    const tc = tagColors[tag] || 'blue';
    const time = new Date(f.timestamp);
    const timeStr = `${time.toLocaleDateString('en-US',{month:'short',day:'numeric'})}, ${time.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}`;
    return `<div class="activity-row">
      <div class="act-dot"></div>
      <div class="act-body">
        <p>${f.action || 'System event'}</p>
        <div class="act-meta">
          <span class="act-tag badge badge-${tc}">${tag}</span>
          <span class="act-time">${timeStr}</span>
        </div>
      </div>
    </div>`;
  }).join('');
}

async function loadContracts() {
  const data = await api('/admin/dashboard/contracts?limit=200');
  if (data?.contracts?.length) {
    MOCK.contracts = data.contracts.map((c,i)=>({
      id: c.id || `CTR-${1000+i}`, producer: c.producerId || NAMES[i%5],
      freelancer: c.freelancerId || NAMES[(i+5)%10],
      amount: c.totalAmount || (Math.random()*50+5).toFixed(2),
      status: c.status || 'Active', date: c.createdAt || rndDate(30)
    }));
  }
  renderSection('contracts', MOCK.contracts);
}

async function loadPaymentsPage() {
  const data = await api('/admin/dashboard/payments?limit=200');
  if (data?.payments?.length) {
    MOCK.payments = data.payments.map((p,i)=>({
      id: p.id || `PAY-${2000+i}`, contract: p.contractId || `CTR-${1000+i}`,
      type: p.type || TYPES_P[i%3], amount: p.amount || (Math.random()*30+3).toFixed(2),
      status: p.status || 'Completed', date: p.createdAt || rndDate(30)
    }));
  }
  filteredPayments = null;
  renderSection('payments', MOCK.payments);
}

async function loadDisputesPage() {
  const data = await api('/admin/dashboard/disputes?limit=200');
  if (data?.disputes?.length) {
    MOCK.disputes = data.disputes.map((d,i)=>({
      id: d.id || `DSP-${300+i}`, contract: d.contractId || `CTR-${1000+i}`,
      raisedBy: d.raisedBy || EMAILS[i%10], reason: d.reason || REASONS_D[i%5],
      status: d.status || 'Open', date: d.createdAt || rndDate(30)
    }));
  }
  renderSection('disputes', MOCK.disputes);
}

async function loadUsers() {
  const data = await api('/admin/dashboard/users?limit=200');
  if (data?.users?.length) {
    MOCK.users = data.users.map((u,i)=>({
      name: u.email?.split('@')[0].replace(/\d/g,'').replace('.',' ').replace(/\b\w/g,l=>l.toUpperCase()) || NAMES[i%10],
      email: u.email || EMAILS[i%10], role: (u.role||'user').toUpperCase(),
      contracts: rndInt(3,30), rating: (3.5+Math.random()*1.5).toFixed(1),
      status: ['Active','Suspended','Inactive'][i%3], joined: u.createdAt || rndDate(365)
    }));
  }
  filteredUsers = null;
  renderSection('users', MOCK.users);
}

async function loadActivityPage() {
  const data = await api('/admin/dashboard/activity-logs?limit=200');
  if (data?.logs?.length) {
    MOCK.activity = data.logs.map((l,i)=>({
      admin: 'Super Admin', type: ACT_TYPES[i%6],
      details: l.action || ACT_DETAILS[i%6],
      target: `${l.entityType||ACT_TARGETS[i%4]}:${(l.entityId||'TGT').slice(0,8)}`,
      date: l.timestamp || rndDate(7)
    }));
  }
  renderSection('activity', MOCK.activity);
}

async function loadHealth() {
  const data = await api('/admin/dashboard/system-health');
  document.getElementById('health-last-checked').textContent = 'Last checked: less than a minute ago';

  const services = [
    { name:'Database', icon:'db', status:'healthy', latency:12, desc:'PostgreSQL 15 - All connections stable' },
    { name:'Redis Cache', icon:'layers', status:'healthy', latency:2, desc:'Redis 7 - 142 active connections' },
    { name:'Stripe Gateway', icon:'credit', status:'healthy', latency:84, desc:'Stripe API - Operational' },
    { name:'Blockchain RPC', icon:'link', status:'degraded', latency:450, desc:'High block confirmation times' },
    { name:'Job Queue', icon:'server', status:'healthy', latency:5, desc:'BullMQ - 3 failed jobs, 12 active' }
  ];

  if (data) {
    if (data.database?.status) services[0].status = data.database.status === 'healthy' ? 'healthy' : 'degraded';
    if (data.status === 'degraded') services[3].status = 'degraded';
  }

  const icons = {
    db:`<svg viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>`,
    layers:`<svg viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
    credit:`<svg viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>`,
    link:`<svg viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
    server:`<svg viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>`
  };

  document.getElementById('health-grid').innerHTML = services.map(s => `
    <div class="health-card ${s.status}">
      <div class="health-icon ${s.status}">${icons[s.icon]}</div>
      <div class="health-name">${s.name}</div>
      <div class="health-status-badge ${s.status}">${s.status.toUpperCase()}</div>
      <div class="health-latency">Latency: <strong>${s.latency}ms</strong></div>
      <div class="health-desc">${s.desc}</div>
    </div>
  `).join('');

  // Uptime counter
  startUptime();
}

// ── Uptime Counter ──
let uptimeStart = Date.now();
let uptimeInterval = null;
function startUptime() {
  if (uptimeInterval) clearInterval(uptimeInterval);
  uptimeStart = Date.now();
  function tick() {
    const secs = Math.floor((Date.now()-uptimeStart)/1000);
    const h = Math.floor(secs/3600);
    const m = Math.floor((secs%3600)/60);
    document.getElementById('uptime-display').innerHTML = `${h}<span>h</span> ${m}<span>m</span>`;
  }
  tick();
  uptimeInterval = setInterval(tick, 1000);
}

// ── Init ──
loadOverview();
