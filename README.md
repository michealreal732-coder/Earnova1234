# EARNOVA

Earn. Grow. Withdraw. — email sign-in with saved user records and administrator notifications.

## What's included

- **Email + password accounts** — sign up, sign in, sign out. Passwords are stored as salted scrypt hashes; sessions use an httpOnly cookie.
- **User storage** — email, name, role, join date and last sign-in are saved in a database.
- **Notifications** — the administrator can broadcast to all users or message one specific user; users see them in their inbox with unread counts and can mark them read.

## Pages

| Page | URL | Purpose |
| --- | --- | --- |
| User app | `/` | Sign up / sign in, profile, notification inbox |
| Admin panel | `/admin` | User list, compose and send notifications, sent history |

## Running locally

```bash
npm install
npm start        # http://localhost:3000
```

The database is created automatically on first start.

## Database

By default the app uses a file-backed SQLite database at `data/earnova.sqlite`, which requires no setup.

Set `DATABASE_URL` to an existing PostgreSQL connection string (for example a Supabase project) and the app switches to PostgreSQL automatically, creating the same tables.

Schema: `server/schema.sql` — `users`, `sessions`, `notifications`, `notification_reads`.

### Important: durable storage

On the Free hosting plan there is no persistent disk, so the SQLite file lives in the container's temporary layer and is lost when the app is redeployed or recreated. For records that must survive redeploys, connect a Supabase project (Settings → Supabase → Verify database connection) so `DATABASE_URL` is available, or use a plan that includes persistent storage.

## Administrator access

- If `ADMIN_EMAIL` is set, the account signing up with that exact email becomes the administrator.
- If `ADMIN_EMAIL` is not set, the **first** account created becomes the administrator.

Set `ADMIN_EMAIL` before your first signup in production so an unrelated signup can't claim the admin role.

## API overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Create account with `name`, `email`, `password` |
| `POST` | `/api/auth/login` | Sign in with `email`, `password` |
| `POST` | `/api/auth/logout` | End the session |
| `GET` | `/api/me` | Current user and unread count |
| `GET` | `/api/notifications` | Notifications addressed to the current user |
| `POST` | `/api/notifications/:id/read` | Mark one as read |
| `POST` | `/api/notifications/read-all` | Mark all as read |
| `GET` | `/api/admin/users` | Admin: list all users |
| `GET` | `/api/admin/notifications` | Admin: list sent notifications |
| `POST` | `/api/admin/notifications` | Admin: send notification (`title`, `body`, `audience`, `userId`) |
| `GET` | `/api/health` | Health check, reports active database driver |

## Checks

```bash
npm test         # end-to-end API smoke test on a temporary database
```
