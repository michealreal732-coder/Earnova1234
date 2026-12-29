'use strict';

/**
 * Functional smoke test for the EARNOVA backend.
 * Runs against a temporary SQLite database and an ephemeral port.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3210 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_FILE = path.join(os.tmpdir(), `earnova-smoke-${Date.now()}.sqlite`);

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function makeClient() {
  let cookie = '';
  return {
    get cookie() {
      return cookie;
    },
    async request(method, url, body) {
      const res = await fetch(`${BASE}${url}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        const pair = setCookie.split(';')[0];
        cookie = pair.endsWith('=') ? '' : pair;
      }
      let data = null;
      try {
        data = await res.json();
      } catch (error) {
        data = null;
      }
      return { status: res.status, data };
    },
  };
}

async function waitForServer(child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch (error) {
      /* not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready in time');
}

async function run() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), SQLITE_PATH: DB_FILE, ADMIN_EMAIL: 'boss@earnova.test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  child.stdout.on('data', (chunk) => (serverOutput += chunk.toString()));
  child.stderr.on('data', (chunk) => (serverOutput += chunk.toString()));

  try {
    await waitForServer(child);

    const health = await makeClient().request('GET', '/api/health');
    assert(health.status === 200 && health.data.ok === true, 'health endpoint responds ok');
    assert(health.data.driver === 'sqlite', 'sqlite driver is active without DATABASE_URL');

    // --- Regular user signup / signin ---------------------------------------
    const user = makeClient();
    const signup = await user.request('POST', '/api/auth/signup', {
      name: 'Ada Lovelace',
      email: 'ada@earnova.test',
      password: 'supersecret1',
    });
    assert(signup.status === 201, `signup returns 201 (got ${signup.status})`);
    assert(signup.data.user.email === 'ada@earnova.test', 'signup returns the saved email');
    assert(signup.data.user.isAdmin === false, 'non ADMIN_EMAIL account is not admin');
    assert(user.cookie.startsWith('earnova_session='), 'session cookie is issued on signup');

    const me = await user.request('GET', '/api/me');
    assert(me.status === 200 && me.data.user.name === 'Ada Lovelace', 'profile info is stored in the database');

    const duplicate = await makeClient().request('POST', '/api/auth/signup', {
      email: 'ADA@earnova.test',
      password: 'supersecret1',
    });
    assert(duplicate.status === 409, 'duplicate email is rejected (case-insensitive)');

    const badPassword = await makeClient().request('POST', '/api/auth/login', {
      email: 'ada@earnova.test',
      password: 'wrong-password',
    });
    assert(badPassword.status === 401, 'wrong password is rejected');

    const logout = await user.request('POST', '/api/auth/logout');
    assert(logout.status === 200 && user.cookie === '', 'logout clears the session cookie');

    const afterLogout = await user.request('GET', '/api/me');
    assert(afterLogout.status === 401, 'signed-out session cannot read the profile');

    const login = await user.request('POST', '/api/auth/login', {
      email: 'ada@earnova.test',
      password: 'supersecret1',
    });
    assert(login.status === 200 && login.data.user.email === 'ada@earnova.test', 'login with email works');
    assert(login.data.user.lastLoginAt !== null, 'last sign-in timestamp is saved');

    // --- Admin account ------------------------------------------------------
    const admin = makeClient();
    const adminSignup = await admin.request('POST', '/api/auth/signup', {
      name: 'Boss',
      email: 'boss@earnova.test',
      password: 'bosssecret1',
    });
    assert(adminSignup.status === 201 && adminSignup.data.user.isAdmin === true, 'ADMIN_EMAIL account is admin');

    const forbidden = await user.request('GET', '/api/admin/users');
    assert(forbidden.status === 403, 'regular user cannot access admin endpoints');

    const users = await admin.request('GET', '/api/admin/users');
    assert(users.status === 200 && users.data.users.length === 2, 'admin sees all registered users');

    // --- Notifications ------------------------------------------------------
    const broadcast = await admin.request('POST', '/api/admin/notifications', {
      title: 'Payout update',
      body: 'Payouts now process every Friday.',
      audience: 'all',
    });
    assert(broadcast.status === 201, `admin broadcast returns 201 (got ${broadcast.status})`);

    const direct = await admin.request('POST', '/api/admin/notifications', {
      title: 'Your account was verified',
      body: 'Welcome aboard.',
      audience: 'user',
      userId: signup.data.user.id,
    });
    assert(direct.status === 201, `admin direct notification returns 201 (got ${direct.status})`);

    const missingTitle = await admin.request('POST', '/api/admin/notifications', {
      title: '',
      body: 'No title',
      audience: 'all',
    });
    assert(missingTitle.status === 400, 'notification without a title is rejected');

    const inbox = await user.request('GET', '/api/notifications');
    assert(inbox.status === 200 && inbox.data.notifications.length === 2, 'user receives both notifications');
    assert(inbox.data.unreadCount === 2, 'unread count reflects new notifications');

    const firstId = inbox.data.notifications[0].id;
    const read = await user.request('POST', `/api/notifications/${encodeURIComponent(firstId)}/read`);
    assert(read.status === 200, 'marking a notification read succeeds');

    const afterRead = await user.request('GET', '/api/me');
    assert(afterRead.data.unreadCount === 1, 'unread count decreases after reading one');

    const readAll = await user.request('POST', '/api/notifications/read-all');
    assert(readAll.status === 200 && readAll.data.marked === 1, 'mark-all-read reports one updated item');

    const final = await user.request('GET', '/api/notifications');
    assert(final.data.unreadCount === 0, 'all notifications are read');

    const sent = await admin.request('GET', '/api/admin/notifications');
    assert(sent.status === 200 && sent.data.notifications.length === 2, 'admin sees sent notifications');

    // --- Storage persistence ------------------------------------------------
    assert(fs.existsSync(DB_FILE), 'SQLite database file was written to disk');
    const raw = fs.readFileSync(DB_FILE);
    assert(raw.includes(Buffer.from('ada@earnova.test')), 'user record is persisted in the database file');

    // --- Pages served -------------------------------------------------------
    const home = await fetch(`${BASE}/`);
    assert(home.status === 200, 'home page is served');
    const adminPage = await fetch(`${BASE}/admin`);
    assert(adminPage.status === 200, 'admin page is served');

    console.log('smoke-test: all checks passed');
  } catch (error) {
    console.error('smoke-test: FAILED');
    console.error(error && error.message);
    if (serverOutput) console.error('--- server output ---\n' + serverOutput);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (child.exitCode === null) child.kill('SIGKILL');
    for (const file of [DB_FILE, `${DB_FILE}.tmp`]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }
}

run();
