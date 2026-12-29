'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { getDb, closeDb } = require('./server/db');
const {
  hashPassword,
  verifyPassword,
  hashToken,
  createSessionToken,
  normalizeEmail,
  isValidEmail,
} = require('./server/auth');

const app = express();
const port = Number(process.env.PORT || 3000);
const isHttps = () => process.env.TRUST_PROXY_HTTPS === '1';
const SESSION_COOKIE = 'earnova_session';

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

function jsonError(res, status, error) {
  return res.status(status).json({ error });
}

function parseCookies(header) {
  const out = {};
  String(header || '')
    .split(';')
    .forEach((pair) => {
      const index = pair.indexOf('=');
      if (index < 0) return;
      const key = pair.slice(0, index).trim();
      if (!key) return;
      out[key] = decodeURIComponent(pair.slice(index + 1).trim());
    });
  return out;
}

function setSessionCookie(res, token, maxAgeMs) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (isHttps()) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps()) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name || '',
    isAdmin: Boolean(Number(row.is_admin)),
    createdAt: Number(row.created_at),
    lastLoginAt: row.last_login_at ? Number(row.last_login_at) : null,
  };
}

async function createSession(db, userId) {
  const session = createSessionToken();
  await db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
  await db.run(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [session.tokenHash, userId, session.createdAt, session.expiresAt],
  );
  return session;
}

async function requireUser(req, res, next) {
  try {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return jsonError(res, 401, 'Not signed in');
    const db = await getDb();
    const session = await db.get('SELECT * FROM sessions WHERE token_hash = ?', [hashToken(token)]);
    if (!session || Number(session.expires_at) < Date.now()) {
      clearSessionCookie(res);
      return jsonError(res, 401, 'Session expired, please sign in again');
    }
    const user = await db.get('SELECT * FROM users WHERE id = ?', [session.user_id]);
    if (!user) {
      clearSessionCookie(res);
      return jsonError(res, 401, 'Account no longer exists');
    }
    req.db = db;
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

async function requireAdmin(req, res, next) {
  if (!Number(req.user.is_admin)) return jsonError(res, 403, 'Administrator access required');
  return next();
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

app.post('/api/auth/signup', async (req, res) => {
  const db = await getDb();
  const email = normalizeEmail(req.body && req.body.email);
  const name = String((req.body && req.body.name) || '').trim().slice(0, 120);
  const password = String((req.body && req.body.password) || '');

  if (!isValidEmail(email)) return jsonError(res, 400, 'Enter a valid email address');
  if (password.length < 8) return jsonError(res, 400, 'Password must be at least 8 characters');

  const existing = await db.get('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) return jsonError(res, 409, 'An account with that email already exists');

  // When ADMIN_EMAIL is configured only that address gets admin rights.
  // Without it, the very first account bootstraps the administrator.
  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL);
  let isAdmin = false;
  if (adminEmail) {
    isAdmin = email === adminEmail;
  } else {
    const adminCount = await db.get('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1');
    isAdmin = Number(adminCount.count) === 0;
  }

  const { hash, salt } = hashPassword(password);
  const user = {
    id: crypto.randomUUID(),
    email,
    name,
    password_hash: hash,
    password_salt: salt,
    is_admin: isAdmin ? 1 : 0,
    created_at: Date.now(),
    last_login_at: Date.now(),
  };

  await db.run(
    'INSERT INTO users (id, email, name, password_hash, password_salt, is_admin, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      user.id,
      user.email,
      user.name,
      user.password_hash,
      user.password_salt,
      user.is_admin,
      user.created_at,
      user.last_login_at,
    ],
  );

  const session = await createSession(db, user.id);
  setSessionCookie(res, session.token, session.expiresAt - Date.now());
  return res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', async (req, res) => {
  const db = await getDb();
  const email = normalizeEmail(req.body && req.body.email);
  const password = String((req.body && req.body.password) || '');
  if (!email || !password) return jsonError(res, 400, 'Email and password are required');

  const user = await db.get('SELECT * FROM users WHERE email = ?', [email]);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return jsonError(res, 401, 'Incorrect email or password');
  }

  const now = Date.now();
  await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now, user.id]);
  user.last_login_at = now;

  const session = await createSession(db, user.id);
  setSessionCookie(res, session.token, session.expiresAt - Date.now());
  return res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', async (req, res) => {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) {
    const db = await getDb();
    await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
  }
  clearSessionCookie(res);
  return res.json({ ok: true });
});

app.get('/api/me', requireUser, async (req, res) => {
  const unread = await req.db.get(
    `SELECT COUNT(*) AS count FROM notifications n
     WHERE (n.audience = 'all' OR n.target_user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = ?)`,
    [req.user.id, req.user.id],
  );
  return res.json({ user: publicUser(req.user), unreadCount: Number(unread.count) });
});

// ---------------------------------------------------------------------------
// User notifications
// ---------------------------------------------------------------------------

app.get('/api/notifications', requireUser, async (req, res) => {
  const rows = await req.db.all(
    `SELECT n.id, n.title, n.body, n.audience, n.created_at,
            (SELECT r.read_at FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = ?) AS read_at
     FROM notifications n
     WHERE n.audience = 'all' OR n.target_user_id = ?
     ORDER BY n.created_at DESC
     LIMIT 100`,
    [req.user.id, req.user.id],
  );
  const notifications = rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    audience: row.audience,
    createdAt: Number(row.created_at),
    read: Boolean(row.read_at),
  }));
  return res.json({
    notifications,
    unreadCount: notifications.filter((item) => !item.read).length,
  });
});

app.post('/api/notifications/:id/read', requireUser, async (req, res) => {
  const notification = await req.db.get(
    `SELECT id FROM notifications WHERE id = ? AND (audience = 'all' OR target_user_id = ?)`,
    [req.params.id, req.user.id],
  );
  if (!notification) return jsonError(res, 404, 'Notification not found');
  const existing = await req.db.get(
    'SELECT notification_id FROM notification_reads WHERE notification_id = ? AND user_id = ?',
    [notification.id, req.user.id],
  );
  if (!existing) {
    await req.db.run(
      'INSERT INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)',
      [notification.id, req.user.id, Date.now()],
    );
  }
  return res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireUser, async (req, res) => {
  const unread = await req.db.all(
    `SELECT n.id FROM notifications n
     WHERE (n.audience = 'all' OR n.target_user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = ?)`,
    [req.user.id, req.user.id],
  );
  const now = Date.now();
  for (const row of unread) {
    await req.db.run(
      'INSERT INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)',
      [row.id, req.user.id, now],
    );
  }
  return res.json({ ok: true, marked: unread.length });
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

app.get('/api/admin/users', requireUser, requireAdmin, async (req, res) => {
  const rows = await req.db.all('SELECT * FROM users ORDER BY created_at DESC');
  return res.json({ users: rows.map(publicUser) });
});

app.get('/api/admin/notifications', requireUser, requireAdmin, async (req, res) => {
  const rows = await req.db.all(
    `SELECT n.id, n.title, n.body, n.audience, n.target_user_id, n.created_at,
            (SELECT COUNT(*) FROM notification_reads r WHERE r.notification_id = n.id) AS read_count
     FROM notifications n ORDER BY n.created_at DESC LIMIT 100`,
  );
  return res.json({
    notifications: rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      targetUserId: row.target_user_id || null,
      createdAt: Number(row.created_at),
      readCount: Number(row.read_count),
    })),
  });
});

app.post('/api/admin/notifications', requireUser, requireAdmin, async (req, res) => {
  const title = String((req.body && req.body.title) || '').trim().slice(0, 140);
  const body = String((req.body && req.body.body) || '').trim().slice(0, 4000);
  const audience = req.body && req.body.audience === 'user' ? 'user' : 'all';
  const targetUserId = String((req.body && req.body.userId) || '').trim();

  if (!title) return jsonError(res, 400, 'Title is required');
  if (!body) return jsonError(res, 400, 'Message is required');
  if (audience === 'user') {
    if (!targetUserId) return jsonError(res, 400, 'Select a user to notify');
    const target = await req.db.get('SELECT id FROM users WHERE id = ?', [targetUserId]);
    if (!target) return jsonError(res, 404, 'Selected user was not found');
  }

  const notification = {
    id: crypto.randomUUID(),
    title,
    body,
    audience,
    target_user_id: audience === 'user' ? targetUserId : null,
    created_by: req.user.id,
    created_at: Date.now(),
  };
  await req.db.run(
    'INSERT INTO notifications (id, title, body, audience, target_user_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      notification.id,
      notification.title,
      notification.body,
      notification.audience,
      notification.target_user_id,
      notification.created_by,
      notification.created_at,
    ],
  );
  return res.status(201).json({
    notification: {
      id: notification.id,
      title: notification.title,
      body: notification.body,
      audience: notification.audience,
      targetUserId: notification.target_user_id,
      createdAt: notification.created_at,
      readCount: 0,
    },
  });
});

app.get('/api/health', async (req, res) => {
  const db = await getDb();
  return res.json({ ok: true, driver: db.driver });
});

// ---------------------------------------------------------------------------
// Static pages
// ---------------------------------------------------------------------------

app.use('/assets', express.static(path.join(__dirname, 'assets'), { index: false }));
app.get(['/', '/index.html'], (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get(['/admin', '/admin.html'], (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));

app.use('/api', (req, res) => jsonError(res, 404, 'Unknown endpoint'));

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error('[earnova] request failed:', error && error.message);
  if (res.headersSent) return;
  jsonError(res, 500, 'Server error, please try again');
});

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[earnova] listening on http://0.0.0.0:${port}`);
});

async function shutdown() {
  server.close();
  await closeDb();
}

process.on('SIGTERM', async () => {
  await shutdown();
  process.exit(0);
});
process.on('SIGINT', async () => {
  await shutdown();
  process.exit(0);
});
