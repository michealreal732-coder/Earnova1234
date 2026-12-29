/* EARNOVA user app: email sign in, saved profile and notification inbox. */
(function () {
  'use strict';

  const root = document.getElementById('app');
  const { api, escape, formatDate } = window.Earnova;

  const state = {
    view: 'loading',
    mode: 'login',
    loading: false,
    error: '',
    notice: '',
    user: null,
    notifications: [],
    unreadCount: 0,
  };

  function render() {
    if (state.view === 'loading') {
      root.innerHTML = shell('<div class="empty">Loading your account…</div>');
      return;
    }
    if (state.view === 'auth') {
      root.innerHTML = shell(renderAuth());
      bindAuth();
      return;
    }
    root.innerHTML = shell(renderDashboard());
    bindDashboard();
  }

  function shell(inner) {
    const signedIn = state.view !== 'auth';
    return `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark">E</div>
            <div>
              <div class="brand-name">EARNOVA</div>
              <div class="brand-tag">Earn · Grow · Withdraw</div>
            </div>
          </div>
          <div class="topbar-actions">
            ${
              signedIn
                ? `${state.user && state.user.isAdmin ? '<a class="btn ghost small" href="/admin">Admin panel</a>' : ''}
                   <button class="btn ghost small" data-action="logout">Sign out</button>`
                : ''
            }
          </div>
        </header>
        ${inner}
      </div>`;
  }

  function renderAuth() {
    const isLogin = state.mode === 'login';
    return `
      <div class="auth-wrap">
        <div class="card">
          <h2 class="card-title">${isLogin ? 'Welcome back' : 'Create your account'}</h2>
          <p class="muted mt-12">${
            isLogin ? 'Sign in with your email address.' : 'Sign up with an email and password.'
          }</p>
          <div class="auth-tabs mt-18">
            <button class="auth-tab ${isLogin ? 'active' : ''}" data-mode="login">Sign in</button>
            <button class="auth-tab ${!isLogin ? 'active' : ''}" data-mode="signup">Sign up</button>
          </div>
          ${state.error ? `<div class="alert error">${escape(state.error)}</div>` : ''}
          ${state.notice ? `<div class="alert success">${escape(state.notice)}</div>` : ''}
          <form data-form="auth">
            ${
              !isLogin
                ? `<label class="field"><span>Full name</span>
                     <input class="input" name="name" autocomplete="name" placeholder="Ada Lovelace" maxlength="120"></label>`
                : ''
            }
            <label class="field"><span>Email</span>
              <input class="input" name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>
            <label class="field"><span>Password</span>
              <input class="input" name="password" type="password" autocomplete="${
                isLogin ? 'current-password' : 'new-password'
              }" required minlength="8" placeholder="At least 8 characters"></label>
            <button class="btn block" type="submit" ${state.loading ? 'disabled' : ''}>
              ${state.loading ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>
      </div>`;
  }

  function renderDashboard() {
    const user = state.user || {};
    const unread = state.unreadCount;
    const items = state.notifications.length
      ? state.notifications
          .map(
            (n) => `
          <article class="notif ${n.read ? '' : 'unread'}">
            <div class="notif-head">
              <div class="notif-title">${escape(n.title)}</div>
              <span class="pill ${n.audience === 'all' ? '' : 'neutral'}">${
                n.audience === 'all' ? 'Everyone' : 'Just for you'
              }</span>
            </div>
            <div class="notif-body">${escape(n.body)}</div>
            <div class="notif-foot">
              <span class="muted">${escape(formatDate(n.createdAt))}</span>
              ${
                n.read
                  ? '<span class="muted">Read</span>'
                  : `<button class="btn small" data-action="read" data-id="${escape(n.id)}">Mark as read</button>`
              }
            </div>
          </article>`,
          )
          .join('')
      : '<div class="empty">No notifications yet.</div>';

    return `
      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Your account</h2>
            <p class="muted mt-12">Saved in the EARNOVA database.</p>
          </div>
          ${user.isAdmin ? '<span class="pill">Administrator</span>' : ''}
        </div>
        <div class="profile-grid">
          <div class="profile-item"><div class="label">Email</div><div class="value">${escape(user.email)}</div></div>
          <div class="profile-item"><div class="label">Name</div><div class="value">${
            escape(user.name || '—')
          }</div></div>
          <div class="profile-item"><div class="label">Member since</div><div class="value">${escape(
            formatDate(user.createdAt),
          )}</div></div>
          <div class="profile-item"><div class="label">Last sign in</div><div class="value">${escape(
            user.lastLoginAt ? formatDate(user.lastLoginAt) : '—',
          )}</div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title">Notifications ${unread ? `<span class="badge">${unread}</span>` : ''}</div>
          ${
            unread
              ? '<button class="btn ghost small" data-action="read-all">Mark all read</button>'
              : ''
          }
        </div>
        ${state.error ? `<div class="alert error">${escape(state.error)}</div>` : ''}
        ${state.notice ? `<div class="alert success">${escape(state.notice)}</div>` : ''}
        <div class="list">${items}</div>
      </div>`;
  }

  function bindAuth() {
    root.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        state.error = '';
        state.notice = '';
        render();
      });
    });
    const form = root.querySelector('[data-form="auth"]');
    if (!form) return;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (state.loading) return;
      const formData = new FormData(form);
      const email = String(formData.get('email') || '').trim();
      const password = String(formData.get('password') || '');
      const name = String(formData.get('name') || '').trim();
      state.loading = true;
      state.error = '';
      state.notice = '';
      render();
      try {
        const result =
          state.mode === 'login'
            ? await api.login(email, password)
            : await api.signup(name, email, password);
        state.user = result.user;
        state.view = 'app';
        await refreshNotifications(true);
        state.notice = state.mode === 'signup' ? 'Account created. Welcome to EARNOVA!' : '';
      } catch (error) {
        state.error = error.message;
      } finally {
        state.loading = false;
        render();
      }
    });
  }

  function bindDashboard() {
    const logoutBtn = root.querySelector('[data-action="logout"]');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await api.logout();
        } catch (error) {
          /* ignore */
        }
        state.user = null;
        state.notifications = [];
        state.unreadCount = 0;
        state.view = 'auth';
        state.mode = 'login';
        state.notice = 'You have been signed out.';
        render();
      });
    }
    root.querySelectorAll('[data-action="read"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api.markRead(btn.dataset.id);
          await refreshNotifications();
        } catch (error) {
          state.error = error.message;
          render();
        }
      });
    });
    const readAllBtn = root.querySelector('[data-action="read-all"]');
    if (readAllBtn) {
      readAllBtn.addEventListener('click', async () => {
        readAllBtn.disabled = true;
        try {
          await api.markAllRead();
          await refreshNotifications();
        } catch (error) {
          state.error = error.message;
          render();
        }
      });
    }
  }

  async function refreshNotifications(silent) {
    const data = await api.notifications();
    state.notifications = data.notifications || [];
    state.unreadCount = data.unreadCount || 0;
    if (!silent) render();
  }

  async function boot() {
    render();
    try {
      const me = await api.me();
      state.user = me.user;
      state.unreadCount = me.unreadCount || 0;
      state.view = 'app';
      await refreshNotifications(true);
    } catch (error) {
      state.view = 'auth';
    }
    render();
    if (state.view === 'app') {
      setInterval(() => {
        refreshNotifications().catch(() => {});
      }, 30000);
    }
  }

  boot();
})();
