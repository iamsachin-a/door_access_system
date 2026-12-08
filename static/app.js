/* ========== API helpers ========== */
const API = {
  stats:         () => fetch('/api/stats').then(r => r.json()),
  users:         () => fetch('/api/users').then(r => r.json()),
  logs:          (n = 100) => fetch(`/api/logs?limit=${n}`).then(r => r.json()),
  recentUnknown: () => fetch('/api/recent_unknown').then(r => r.json()),
  addUser: (uid, name) => fetch('/api/users', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({uid, name})
  }).then(r => r.json()),
  updateUser: (uid, data) => fetch(`/api/users/${uid}`, {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(data)
  }).then(r => r.json()),
  deleteUser: (uid) => fetch(`/api/users/${uid}`, {method: 'DELETE'})
    .then(r => r.json()),
  resetLogs:  () => fetch('/api/reset/logs',  {method: 'POST'}).then(r => r.json()),
  resetUsers: () => fetch('/api/reset/users', {method: 'POST'}).then(r => r.json()),
  resetAll:   () => fetch('/api/reset/all',   {method: 'POST'}).then(r => r.json()),
};

/* ========== State ========== */
const state = {
  users: [],
  logs: [],
  lastLogId: 0,
  currentTab: 'dashboard',
  pollTimer: null,
};

const $  = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

/* ========== Live Status panel ========== */
function updateLiveStatus(log, isNew = false) {
  const panel = $('#liveStatus');
  if (!panel) return;
  if (!log) return;

  const granted = log.result === 'GRANTED';
  const icon    = granted ? 'fa-circle-check' : 'fa-circle-xmark';
  const title   = granted ? 'ACCESS GRANTED' : 'ACCESS DENIED';
  const name    = log.name || 'Unknown';

  panel.className = `live-status ${granted ? 'granted' : 'denied'}`;
  panel.querySelector('.live-status-icon').innerHTML =
    `<i class="fa-solid ${icon}"></i>`;
  $('#liveStatusTitle').textContent = title;
  $('#liveStatusMeta').innerHTML =
    `<code>${log.uid}</code> · ${escapeHtml(name)}`;
  $('#liveStatusTime').textContent = log.timestamp.split(' ')[1] || '';

  if (isNew) {
    panel.style.animation = 'none';
    void panel.offsetWidth;
    panel.style.animation = '';
  }
}

function resetLiveStatusPanel() {
  const panel = $('#liveStatus');
  if (!panel) return;
  panel.className = 'live-status idle';
  panel.querySelector('.live-status-icon').innerHTML =
    '<i class="fa-solid fa-satellite-dish"></i>';
  $('#liveStatusTitle').textContent = 'Waiting for scan…';
  $('#liveStatusMeta').textContent = 'No card scanned yet';
  $('#liveStatusTime').textContent = '';
}

/* ========== Toast notifications ========== */
function toast(message, type = 'info') {
  const icons = {
    success: 'fa-circle-check',
    error:   'fa-circle-xmark',
    warning: 'fa-triangle-exclamation',
    info:    'fa-circle-info',
  };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${message}</span>`;
  $('#toastContainer').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 0.25s, transform 0.25s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(20px)';
    setTimeout(() => el.remove(), 250);
  }, 3500);
}

/* ========== Beep via Web Audio ========== */
let audioCtx = null;
function playBeep(type) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc  = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    if (type === 'granted') {
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.start(now); osc.stop(now + 0.25);
    } else {
      osc.frequency.value = 220;
      osc.type = 'square';
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.start(now); osc.stop(now + 0.5);
    }
  } catch (e) {}
}

/* ========== Confirm modal ========== */
function confirmDialog(title, message, confirmLabel = 'Delete') {
  return new Promise((resolve) => {
    $('#confirmTitle').textContent = title;
    $('#confirmMessage').textContent = message;

    // Update the confirm button text if it exists
    const okBtn = $('#confirmOk');
    if (okBtn) {
      okBtn.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${confirmLabel}`;
    }

    $('#confirmModal').classList.add('show');
    const close = (result) => {
      $('#confirmModal').classList.remove('show');
      $('#confirmOk').onclick = null;
      $('#confirmCancel').onclick = null;
      resolve(result);
    };
    $('#confirmOk').onclick     = () => close(true);
    $('#confirmCancel').onclick = () => close(false);
  });
}

/* ========== Tab switching ========== */
function switchTab(name) {
  state.currentTab = name;
  $$('.nav-item').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-panel').forEach(p => {
    p.classList.toggle('active', p.id === `tab-${name}`);
  });
  refreshCurrentTab();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function refreshCurrentTab() {
  if (state.currentTab === 'dashboard') loadDashboard();
  else if (state.currentTab === 'users') loadUsers();
  else if (state.currentTab === 'logs')  loadLogs();
}

/* ========== Dashboard ========== */
async function loadDashboard() {
  try {
    const [stats, logs] = await Promise.all([API.stats(), API.logs(6)]);
    $('#statTotalUsers').textContent  = stats.total_users;
    $('#statActiveUsers').textContent = stats.active_users;
    $('#statGranted').textContent     = stats.granted_today;
    $('#statDenied').textContent      = stats.denied_today;
    renderRecentActivity(logs);
    if (logs.length > 0) updateLiveStatus(logs[0], false);
    else resetLiveStatusPanel();
  } catch (err) {
    console.error('Dashboard error:', err);
  }
}

function renderRecentActivity(logs) {
  const container = $('#recentActivity');
  if (!logs.length) {
    container.innerHTML = '<p class="empty">No activity yet. Scan a card to get started.</p>';
    return;
  }
  container.innerHTML = logs.map(log => {
    const granted = log.result === 'GRANTED';
    const icon = granted ? 'fa-check' : 'fa-xmark';
    return `
      <div class="activity-item ${granted ? 'granted' : 'denied'}">
        <span class="activity-icon"><i class="fa-solid ${icon}"></i></span>
        <div class="activity-content">
          <div class="activity-title">${escapeHtml(log.name)} — ${log.result}</div>
          <div class="activity-meta"><code>${log.uid}</code> · ${log.timestamp}</div>
        </div>
      </div>`;
  }).join('');
}

/* ========== Users ========== */
async function loadUsers() {
  try {
    state.users = await API.users();
    renderUsers();
    loadRecentUnknown();
  } catch (err) {
    toast('Failed to load users', 'error');
  }
}

function renderUsers() {
  const tbody = $('#usersTableBody');
  const search = $('#userSearch').value.trim().toLowerCase();
  const filtered = state.users.filter(u =>
    !search ||
    u.name.toLowerCase().includes(search) ||
    u.uid.toLowerCase().includes(search));

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty">
      ${state.users.length ? 'No matching users.' : 'No users yet. Register your first card above.'}
    </td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(u => {
    const authorized = u.authorized === 1;
    return `
      <tr>
        <td><code>${u.uid}</code></td>
        <td>${escapeHtml(u.name)}</td>
        <td>
          <span class="badge ${authorized ? 'badge-active' : 'badge-revoked'}">
            ${authorized ? 'Active' : 'Revoked'}
          </span>
        </td>
        <td>${u.last_access || '<span style="color:var(--text-muted)">Never</span>'}</td>
        <td>
          <button class="btn btn-sm btn-icon" onclick="toggleUser('${u.uid}', ${authorized ? 0 : 1})">
            <i class="fa-solid ${authorized ? 'fa-lock' : 'fa-lock-open'}"></i>
            ${authorized ? 'Revoke' : 'Authorize'}
          </button>
          <button class="btn btn-sm btn-icon btn-danger" onclick="deleteUser('${u.uid}')">
            <i class="fa-solid fa-trash"></i>
          </button>
        </td>
      </tr>`;
  }).join('');
}

async function loadRecentUnknown() {
  try {
    const recent = await API.recentUnknown();
    const container = $('#recentUnknown');
    if (!recent.length) { container.innerHTML = ''; return; }
    container.innerHTML = recent.map(r =>
      `<button class="chip" onclick="prefillUid('${r.uid}')">
        <i class="fa-solid fa-plus"></i> ${r.uid}
        <small>${timeAgo(r.last_seen)}</small>
      </button>`
    ).join('');
  } catch {}
}

function prefillUid(uid) {
  $('#inputUid').value = uid;
  $('#inputName').focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function toggleUser(uid, newState) {
  const res = await API.updateUser(uid, {authorized: newState});
  if (res.ok) {
    toast(newState ? `Card ${uid} authorized` : `Card ${uid} revoked`, 'success');
    loadUsers();
  } else toast('Update failed', 'error');
}

async function deleteUser(uid) {
  const ok = await confirmDialog(
    'Delete user?',
    `Card ${uid} will be removed from the database. Access logs are preserved.`,
    'Delete');
  if (!ok) return;
  const res = await API.deleteUser(uid);
  if (res.ok) { toast(`User ${uid} deleted`, 'success'); loadUsers(); }
  else toast('Delete failed', 'error');
}

/* ========== Logs ========== */
async function loadLogs() {
  try {
    state.logs = await API.logs(200);
    renderLogs();
  } catch { toast('Failed to load logs', 'error'); }
}

function renderLogs() {
  const filter = $('#logFilter').value;
  const search = $('#logSearch').value.trim().toLowerCase();
  const tbody  = $('#logsTableBody');
  const filtered = state.logs.filter(l =>
    (filter === 'all' || l.result === filter) &&
    (!search ||
      l.uid.toLowerCase().includes(search) ||
      (l.name || '').toLowerCase().includes(search)));

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty">No log entries match.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(l => {
    const granted = l.result === 'GRANTED';
    return `
      <tr>
        <td>${l.id}</td>
        <td><code>${l.uid}</code></td>
        <td>${escapeHtml(l.name || '—')}</td>
        <td>${l.timestamp}</td>
        <td><span class="badge ${granted ? 'badge-granted' : 'badge-denied'}">
          ${l.result}</span></td>
      </tr>`;
  }).join('');
}

/* ========== Reset actions ========== */
async function doResetLogs() {
  const ok = await confirmDialog(
    'Clear all logs?',
    'Every access-log entry will be permanently deleted. Registered users will be kept.',
    'Clear Logs');
  if (!ok) return;

  const res = await API.resetLogs();
  if (!res.ok) return toast('Failed to clear logs', 'error');

  state.lastLogId = 0;
  state.logs = [];
  toast('All logs cleared', 'success');
  resetLiveStatusPanel();

  // Refresh
  await loadDashboard();
  await loadLogs();
}

async function doResetUsers() {
  const ok = await confirmDialog(
    'Clear all users?',
    'Every registered card will be deleted. Access logs will be kept as history.',
    'Clear Users');
  if (!ok) return;

  const res = await API.resetUsers();
  if (!res.ok) return toast('Failed to clear users', 'error');

  state.users = [];
  toast('All users cleared', 'success');

  await loadUsers();
  await loadDashboard();
}

async function doResetAll() {
  const ok = await confirmDialog(
    'Factory reset?',
    'ALL users AND ALL access logs will be permanently deleted. The system will return to a blank state. This cannot be undone.',
    'Reset Everything');
  if (!ok) return;

  const res = await API.resetAll();
  if (!res.ok) return toast('Reset failed', 'error');

  state.lastLogId = 0;
  state.logs = [];
  state.users = [];
  toast('System reset to factory state', 'success');
  resetLiveStatusPanel();

  await loadDashboard();
  await loadUsers();
  await loadLogs();
}

/* ========== Real-time polling ========== */
function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    try {
      const latest = await API.logs(200);
      const newest = latest[0];
      const prevId = state.lastLogId;

      if (newest && newest.id > prevId) {
        const newLogs = latest.filter(l => l.id > prevId);
        state.lastLogId = newest.id;
        state.logs = latest;

        if (state.currentTab === 'logs') renderLogs();
        updateLiveStatus(newest, true);

        newLogs.slice(0, 3).reverse().forEach(log => {
          const isGranted = log.result === 'GRANTED';
          toast(`${log.name || 'Unknown'} — ${log.result}`,
                isGranted ? 'success' : 'error');
          playBeep(isGranted ? 'granted' : 'denied');
        });

        if (state.currentTab === 'dashboard') loadDashboard();
      } else if (state.logs.length === 0) {
        state.logs = latest;
        if (latest.length > 0) updateLiveStatus(latest[0], false);
      }
    } catch {}
  }, 2000);
}

function stopPolling() {
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
}

/* ========== Utilities ========== */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function timeAgo(timestamp) {
  const then = new Date(timestamp.replace(' ', 'T')).getTime();
  const diff = Math.floor((Date.now() - then) / 1000);
  if (diff < 60)    return `${diff}s ago`;
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

/* ========== Wire up events ========== */
document.addEventListener('DOMContentLoaded', () => {
  // Nav
  $$('.nav-item').forEach(t => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  });

  // Add user
  $('#addUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const uid  = $('#inputUid').value.trim().toUpperCase();
    const name = $('#inputName').value.trim();
    if (!uid || !name) return;
    const res = await API.addUser(uid, name);
    if (res.ok) {
      toast(`Card ${uid} registered as "${name}"`, 'success');
      $('#inputUid').value = '';
      $('#inputName').value = '';
      loadUsers();
    } else toast(res.error || 'Failed to add user', 'error');
  });

  // Search + filters
  $('#userSearch').addEventListener('input', renderUsers);
  $('#logFilter').addEventListener('change', renderLogs);
  $('#logSearch').addEventListener('input', renderLogs);

  // Reset buttons
  const btnLogs  = $('#btnClearLogs');
  const btnUsers = $('#btnClearUsers');
  const btnAll   = $('#btnClearAll');
  if (btnLogs)  btnLogs.addEventListener('click',  doResetLogs);
  if (btnUsers) btnUsers.addEventListener('click', doResetUsers);
  if (btnAll)   btnAll.addEventListener('click',   doResetAll);

  // Initial load
  loadDashboard();
  loadUsers();
  loadLogs();

  if (state.logs.length) state.lastLogId = state.logs[0].id;

  startPolling();
});