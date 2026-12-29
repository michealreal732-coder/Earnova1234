/* Shared API client for EARNOVA pages. */
(function (global) {
  'use strict';

  async function request(path, options) {
    const opts = options || {};
    const res = await fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch (error) {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Request failed');
      err.status = res.status;
      throw err;
    }
    return data || {};
  }

  global.Earnova = {
    api: {
      signup: (name, email, password) =>
        request('/api/auth/signup', { method: 'POST', body: { name, email, password } }),
      login: (email, password) =>
        request('/api/auth/login', { method: 'POST', body: { email, password } }),
      logout: () => request('/api/auth/logout', { method: 'POST' }),
      me: () => request('/api/me'),
      notifications: () => request('/api/notifications'),
      markRead: (id) => request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
      markAllRead: () => request('/api/notifications/read-all', { method: 'POST' }),
      adminUsers: () => request('/api/admin/users'),
      adminNotifications: () => request('/api/admin/notifications'),
      sendNotification: (payload) =>
        request('/api/admin/notifications', { method: 'POST', body: payload }),
    },
    escape(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[ch]));
    },
    formatDate(ms) {
      const date = new Date(Number(ms));
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
  };
})(window);
