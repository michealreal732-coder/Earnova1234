/* EARNOVA admin panel: user list and sending notifications to users. */
(function () {
  'use strict';

  const root = document.getElementById('admin');
  const { api, escape, formatDate } = window.Earnova;

  const state = {
    view: 'loading',
    loading: false,
    error: '',
    notice: '',
    user: null,
    users: [],
    notifications: [],
    audience: 'all',
  };

  function render() {
    if (state.view === 'loading') {
      root.innerHTML = shell('<div class="empty">Loading admin panel…</div>');
      return;
    }
    if (state.view === 'login') {
      root.innerHTML = shell(renderLogin());
      bindLogin();
      return;
    }
    if (state.view === 'denied') {
      root.innerHTML = shell(
        '<div class="card"><div class="alert error">Administrator access required for this page.</div>' +
          '<a class="btn ghost" href="/">Back to EARNOVA</a></div>',
      );
      return;
    }
    root.innerHTML = shell(renderPanel());
    bindPanel();
  }

  function shell(inner) {
    return `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark">E</div>
            <div>
              <div class="brand-name">EARNOVA</div>
              <div class="brand-tag">Admin panel</div>
            </div>
          </div>
          <div class="topbar-actions">
            <a class="btn ghost small" href="/">User app</a>
            ${state.view === 'panel' ? '<button class="btn ghost small" data-action="logout">Sign out</button>' : ''}
          </div>
        </header>
        ${inner}
      </div>`;
  }

  function renderLogin() {
    return `
      <div class="auth-wrap">
        <div class="card">
          <h2 class="card-title">Admin sign in</h2>
          <p class="muted mt-12">Use the administrator account (the first account created becomes admin).</p>
          ${state.error ? `<div class="alert error">${escape(state.error)}</div>` : ''}
          ${state.notice ? `<div class="alert success">${escape(state.notice)}</div>` : ''}
          <form data-form="login" class="mt-18">
            <label class="field"><span>Email</span>
              <input class="input" name="email" type="email" autocomplete="email" required></label>
            <label class="field"><span>Password</span>
              <input class="input" name="password" type="password" autocomplete="current-password" required></label>
            <button class="btn block" type="submit" ${state.loading ? 'disabled' : ''}>
              ${state.loading ? 'Please wait…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>`;
  }

  function renderPanel() {
    const users = state.users;
    const userOptions = users
      .map((u) => `<option value="${escape(u.id)}">${escape(u.email)}${u.name ? ` — ${escape(u.name)}` : ''}</option>`)
      .join('');

    const rows = users.length
      ? users
          .map(
            (u) => `<tr>
              <td>${escape(u.email)}</td>
              <td>${escape(u.name || '—')}</td>
              <td>${escape(formatDate(u.createdAt))}</td>
              <td>${escape(u.lastLoginAt ? formatDate(u.lastLoginAt) : '—')}</td>
              <td>${u.isAdmin ? '<span class="pill">Admin</span>' : '<span class="pill neutral">User</span>'}</td>
            </tr>`,
          )
          .join('')
      : '';

    const sent = state.notifications.length
      ? state.notifications
          .map(
            (n) => `<article class="notif">
              <div class="notif-head">
                <div class="notif-title">${escape(n.title)}</div>
                <span class="pill ${n.audience === 'all' ? '' : 'neutral'}">${
                  n.audience === 'all' ? 'All users' : 'Single user'
                }</span>
              </div>
              <div class="notif-body">${escape(n.body)}</div>
              <div class="notif-foot">
                <span class="muted">${escape(formatDate(n.createdAt))}</span>
                <span class="muted">Read by ${Number(n.readCount) || 0}</span>
              </div>
            </article>`,
          )
          .join('')
      : '<div class="empty">No notifications sent yet.</div>';

    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><div class="card-title">Send a notification</div></div>
          ${state.error ? `<div class="alert error">${escape(state.error)}</div>` : ''}
          ${state.notice ? `<div class="alert success">${escape(state.notice)}</div>` : ''}
          <form data-form="notify">
            <label class="field"><span>Title</span>
              <input class="input" name="title" maxlength="140" required placeholder="Payout schedule update"></label>
            <label class="field"><span>Message</span>
              <textarea class="textarea" name="body" maxlength="4000" required placeholder="Write your message to users…"></textarea></label>
            <label class="field"><span>Send to</span>
              <select class="select" name="audience">
                <option value="all" ${state.audience === 'all' ? 'selected' : ''}>All users</option>
                <option value="user" ${state.audience === 'user' ? 'selected' : ''}>One specific user</option>
              </select></label>
            <label class="field" data-target-field style="${
              state.audience === 'user' ? '' : 'display:none'
            }"><span>User</span>
              <select class="select" name="userId">${userOptions || '<option value="">No users yet</option>'}</select></label>
            <button class="btn block" type="submit" ${state.loading ? 'disabled' : ''}>
              ${state.loading ? 'Sending…' : 'Send notification'}
            </button>
          </form>
        </div>

        <div class="card">
          <div class="card-head">
            <div class="card-title">Users <span class="badge ghost">${users.length}</span></div>
            <button class="btn ghost small" data-action="refresh">Refresh</button>
          </div>
          <div class="table-wrap">
            ${
              users.length
                ? `<table>
                     <thead><tr><th>Email</th><th>Name</th><th>Joined</th><th>Last sign in</th><th>Role</th></tr></thead>
                     <tbody>${rows}</tbody>
                   </table>`
                : '<div class="empty">No users have signed up yet.</div>'
            }
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div class="card-title">Sent notifications</div></div>
        <div class="list">${sent}</div>
      </div>`;
  }

  function bindLogin() {
    const form = root.querySelector('[data-form="login"]');
    if (!form) return;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      state.loading = true;
      state.error = '';
      state.notice = '';
      render();
      try {
        const result = await api.login(String(data.get('email') || ''), String(data.get('password') || ''));
        state.user = result.user;
        if (!result.user.isAdmin) {
          state.view = 'denied';
        } else {
          await loadData();
          state.view = 'panel';
        }
      } catch (error) {
        state.error = error.message;
        state.view = 'login';
      } finally {
        state.loading = false;
        render();
      }
    });
  }

  function bindPanel() {
    const logoutBtn = root.querySelector('[data-action="logout"]');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await api.logout();
        } catch (error) {
          /* ignore */
        }
        state.user = null;
        state.view = 'login';
        state.notice = 'Signed out.';
        render();
      });
    }
    const refreshBtn = root.querySelector('[data-action="refresh"]');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        try {
          await loadData();
        } catch (error) {
          state.error = error.message;
        }
        render();
      });
    }
    const form = root.querySelector('[data-form="notify"]');
    if (!form) return;
    const audienceSelect = form.querySelector('[name="audience"]');
    const targetField = form.querySelector('[data-target-field]');
    if (audienceSelect && targetField) {
      audienceSelect.addEventListener('change', () => {
        state.audience = audienceSelect.value;
        targetField.style.display = audienceSelect.value === 'user' ? '' : 'none';
      });
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (state.loading) return;
      const data = new FormData(form);
      state.loading = true;
      state.error = '';
      state.notice = '';
      render();
      try {
        await api.sendNotification({
          title: String(data.get('title') || ''),
          body: String(data.get('body') || ''),
          audience: String(data.get('audience') || 'all'),
          userId: String(data.get('userId') || ''),
        });
        state.notice = 'Notification sent.';
        await loadData();
      } catch (error) {
        state.error = error.message;
      } finally {
        state.loading = false;
        render();
      }
    });
  }

  async function loadData() {
    const [usersData, notificationsData] = await Promise.all([api.adminUsers(), api.adminNotifications()]);
    state.users = usersData.users || [];
    state.notifications = notificationsData.notifications || [];
  }

  async function boot() {
    render();
    try {
      const me = await api.me();
      if (!me.user.isAdmin) {
        state.view = 'denied';
      } else {
        state.user = me.user;
        await loadData();
        state.view = 'panel';
      }
    } catch (error) {
      state.view = 'login';
    }
    render();
  }

  boot();
})();
