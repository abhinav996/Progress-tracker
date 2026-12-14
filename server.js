const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 7;
const COOKIE = 'sid';
const STATUSES = ['not_started', 'in_progress', 'completed'];
// Secure cookies are only sent over HTTPS. Default: on in production.
// Set COOKIE_SECURE=false when serving plain http (e.g. an EC2 IP before HTTPS is set up).
const SECURE_COOKIE = process.env.COOKIE_SECURE
  ? process.env.COOKIE_SECURE === 'true'
  : process.env.NODE_ENV === 'production';

// Hosts like Render sit behind a proxy: trust it so req.ip is the visitor's real address
// (used by the login rate limiter) instead of the proxy's.
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

function str(value, field, { required = false, max = 200 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field} is required`);
    return undefined;
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const v = value.trim();
  if (required && !v) throw new HttpError(400, `${field} is required`);
  if (v.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return v;
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: SECURE_COOKIE,
    maxAge: SESSION_DAYS * 864e5,
  });
}

// Simple in-memory brute-force guard for auth routes.
const attempts = new Map();
function rateLimit(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  const entry = attempts.get(key) || { count: 0, reset: now + 15 * 60e3 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 15 * 60e3; }
  entry.count++;
  attempts.set(key, entry);
  if (entry.count > 20) return res.status(429).json({ error: 'Too many attempts, try again later' });
  next();
}

function requireAuth(req, res, next) {
  const token = req.cookies[COOKIE];
  if (!token) return res.status(401).json({ error: 'Not logged in' });
  const row = db.prepare(`
    SELECT u.id, u.username, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return res.status(401).json({ error: 'Session expired' });
  }
  req.user = { id: row.id, username: row.username };
  next();
}

// Ownership checks: every plan/task lookup is scoped to the logged-in user.
function ownPlan(userId, planId) {
  const plan = db.prepare('SELECT * FROM plans WHERE id = ? AND user_id = ?').get(planId, userId);
  if (!plan) {
    if (db.prepare('SELECT 1 FROM plan_shares WHERE plan_id = ? AND user_id = ?').get(planId, userId))
      throw new HttpError(403, 'View only: only the owner can change this plan');
    throw new HttpError(404, 'Plan not found');
  }
  return plan;
}
function ownTask(userId, taskId) {
  const task = db.prepare(`
    SELECT t.* FROM tasks t JOIN plans p ON p.id = t.plan_id
    WHERE t.id = ? AND p.user_id = ?`).get(taskId, userId);
  if (!task) {
    if (db.prepare('SELECT 1 FROM tasks t JOIN plan_shares s ON s.plan_id = t.plan_id WHERE t.id = ? AND s.user_id = ?').get(taskId, userId))
      throw new HttpError(403, 'View only: only the owner can change this plan');
    throw new HttpError(404, 'Task not found');
  }
  return task;
}

// Read access: the owner, or a user the owner shared the plan with (view only).
function viewablePlan(userId, planId) {
  const plan = db.prepare(`
    SELECT p.*, u.username AS owner,
      CASE WHEN p.user_id = ? THEN 'owner' ELSE 'viewer' END AS access
    FROM plans p JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND (p.user_id = ? OR EXISTS (SELECT 1 FROM plan_shares s WHERE s.plan_id = p.id AND s.user_id = ?))`)
    .get(userId, planId, userId, userId);
  if (!plan) throw new HttpError(404, 'Plan not found');
  return plan;
}

const wrap = (fn) => (req, res, next) => { try { fn(req, res, next); } catch (e) { next(e); } };

// ---------- auth ----------
app.post('/api/auth/register', rateLimit, wrap((req, res) => {
  const username = str(req.body.username, 'Username', { required: true, max: 40 });
  const password = req.body.password;
  if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username))
    throw new HttpError(400, 'Username must be 3-40 letters, numbers, _ . or -');
  if (typeof password !== 'string' || password.length < 6)
    throw new HttpError(400, 'Password must be at least 6 characters');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username))
    throw new HttpError(409, 'Username already taken');

  const hash = bcrypt.hashSync(password, 10);
  const { lastInsertRowid } = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, hash);
  createSession(res, lastInsertRowid);
  res.status(201).json({ id: lastInsertRowid, username });
}));

app.post('/api/auth/login', rateLimit, wrap((req, res) => {
  const { username, password } = req.body || {};
  const user = typeof username === 'string'
    ? db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim())
    : null;
  if (!user || typeof password !== 'string' || !bcrypt.compareSync(password, user.password_hash))
    throw new HttpError(401, 'Invalid username or password');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  createSession(res, user.id);
  res.json({ id: user.id, username: user.username });
}));

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json(req.user));

// ---------- plans ----------
app.get('/api/plans', requireAuth, wrap((req, res) => {
  const plans = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM plan_shares s WHERE s.plan_id = p.id) AS share_count
    FROM plans p WHERE p.user_id = ? ORDER BY p.created_at DESC`).all(req.user.id);
  const taskStmt = db.prepare('SELECT id, title, target, status, due_date, started_at, completed_at FROM tasks WHERE plan_id = ? ORDER BY due_date, id');
  // Tasks are returned in light form so the client can compute progress in the user's own timezone.
  res.json(plans.map((p) => ({ ...p, tasks: taskStmt.all(p.id) })));
}));

app.post('/api/plans', requireAuth, wrap((req, res) => {
  const name = str(req.body.name, 'Plan name', { required: true, max: 100 });
  const description = str(req.body.description, 'Description', { max: 500 }) || '';
  const { lastInsertRowid } = db.prepare('INSERT INTO plans (user_id, name, description) VALUES (?, ?, ?)')
    .run(req.user.id, name, description);
  res.status(201).json(db.prepare('SELECT * FROM plans WHERE id = ?').get(lastInsertRowid));
}));

app.get('/api/plans/:id', requireAuth, wrap((req, res) => {
  const plan = viewablePlan(req.user.id, req.params.id);
  const tasks = db.prepare('SELECT * FROM tasks WHERE plan_id = ? ORDER BY due_date, id').all(plan.id);
  res.json({ ...plan, tasks });
}));

app.patch('/api/plans/:id', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  const name = str(req.body.name, 'Plan name', { max: 100 }) ?? plan.name;
  const description = str(req.body.description, 'Description', { max: 500 }) ?? plan.description;
  if (!name) throw new HttpError(400, 'Plan name is required');
  db.prepare('UPDATE plans SET name = ?, description = ? WHERE id = ?').run(name, description, plan.id);
  res.json(db.prepare('SELECT * FROM plans WHERE id = ?').get(plan.id));
}));

app.delete('/api/plans/:id', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  db.prepare('DELETE FROM plans WHERE id = ?').run(plan.id);
  res.status(204).end();
}));

// ---------- sharing (view only) ----------
const sharesOf = (planId) => db.prepare(`
  SELECT u.id, u.username, s.created_at FROM plan_shares s JOIN users u ON u.id = s.user_id
  WHERE s.plan_id = ? ORDER BY u.username COLLATE NOCASE`).all(planId);

// People the owner has shared a plan with.
app.get('/api/plans/:id/shares', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  res.json(sharesOf(plan.id));
}));

// Owner gives another user view access by username.
app.post('/api/plans/:id/shares', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  const username = str(req.body.username, 'Username', { required: true, max: 40 });
  const user = db.prepare('SELECT id, username FROM users WHERE username = ?').get(username);
  if (!user) throw new HttpError(404, `No user named "${username}"`);
  if (user.id === req.user.id) throw new HttpError(400, "You already own this plan");
  db.prepare('INSERT OR IGNORE INTO plan_shares (plan_id, user_id) VALUES (?, ?)').run(plan.id, user.id);
  res.status(201).json(sharesOf(plan.id));
}));

// Owner removes someone's access.
app.delete('/api/plans/:id/shares/:userId', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  db.prepare('DELETE FROM plan_shares WHERE plan_id = ? AND user_id = ?').run(plan.id, Number(req.params.userId));
  res.status(204).end();
}));

// Plans other people shared with me.
app.get('/api/shared', requireAuth, wrap((req, res) => {
  const plans = db.prepare(`
    SELECT p.*, u.username AS owner, s.created_at AS shared_at FROM plan_shares s
    JOIN plans p ON p.id = s.plan_id JOIN users u ON u.id = p.user_id
    WHERE s.user_id = ? ORDER BY s.created_at DESC`).all(req.user.id);
  const taskStmt = db.prepare('SELECT id, title, target, status, due_date, started_at, completed_at FROM tasks WHERE plan_id = ? ORDER BY due_date, id');
  res.json(plans.map((p) => ({ ...p, tasks: taskStmt.all(p.id) })));
}));

// A viewer removes a shared plan from their own list.
app.delete('/api/shared/:planId', requireAuth, wrap((req, res) => {
  db.prepare('DELETE FROM plan_shares WHERE plan_id = ? AND user_id = ?').run(Number(req.params.planId), req.user.id);
  res.status(204).end();
}));

// ---------- tasks ----------
app.post('/api/plans/:id/tasks', requireAuth, wrap((req, res) => {
  const plan = ownPlan(req.user.id, req.params.id);
  const title = str(req.body.title, 'Task', { required: true, max: 150 });
  const target = str(req.body.target, 'Target', { max: 100 }) || '';
  if (!isDate(req.body.due_date)) throw new HttpError(400, 'A valid target date is required');
  const { lastInsertRowid } = db.prepare('INSERT INTO tasks (plan_id, title, target, due_date) VALUES (?, ?, ?, ?)')
    .run(plan.id, title, target, req.body.due_date);
  res.status(201).json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(lastInsertRowid));
}));

app.patch('/api/tasks/:id', requireAuth, wrap((req, res) => {
  const task = ownTask(req.user.id, req.params.id);
  const title = str(req.body.title, 'Task', { max: 150 }) ?? task.title;
  const target = str(req.body.target, 'Target', { max: 100 }) ?? task.target;
  if (!title) throw new HttpError(400, 'Task is required');

  let dueDate = task.due_date;
  if (req.body.due_date !== undefined) {
    if (!isDate(req.body.due_date)) throw new HttpError(400, 'Invalid target date');
    dueDate = req.body.due_date;
  }

  let { status, started_at: startedAt, completed_at: completedAt } = task;
  if (req.body.status !== undefined && req.body.status !== task.status) {
    if (!STATUSES.includes(req.body.status)) throw new HttpError(400, 'Invalid status');
    status = req.body.status;
    const now = new Date().toISOString();
    // The completion timestamp is recorded by the server at the moment the user marks it done,
    // so "completed on time" can't be faked by editing dates afterwards.
    if (status === 'not_started') { startedAt = null; completedAt = null; }
    if (status === 'in_progress') { startedAt = startedAt || now; completedAt = null; }
    if (status === 'completed') { startedAt = startedAt || now; completedAt = now; }
  }

  db.prepare(`UPDATE tasks SET title = ?, target = ?, due_date = ?, status = ?, started_at = ?, completed_at = ?
              WHERE id = ?`).run(title, target, dueDate, status, startedAt, completedAt, task.id);
  res.json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id));
}));

app.delete('/api/tasks/:id', requireAuth, wrap((req, res) => {
  const task = ownTask(req.user.id, req.params.id);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(task.id);
  res.status(204).end();
}));

// ---------- errors & SPA fallback ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Progress Tracker running at http://localhost:${PORT}`));
}
module.exports = app;
