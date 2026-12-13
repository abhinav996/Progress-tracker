// Backend tests: run with `npm test`.
// Starts the real Express app on a random port with a temporary SQLite database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-test-')), 'test.db');
process.env.DB_PATH = dbFile;
const app = require('../server');

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

// Tiny client that keeps its own session cookie, like a browser would.
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = res.status === 204 ? null : await res.json();
    return { status: res.status, data };
  };
}

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

const alice = client();
const bob = client();
let planId;
let taskId;

test('sign-up validates input', async () => {
  assert.equal((await alice('POST', '/auth/register', { username: 'al', password: 'secret123' })).status, 400);
  assert.equal((await alice('POST', '/auth/register', { username: 'alice', password: '123' })).status, 400);
});

test('sign-up creates an account and logs in', async () => {
  const r = await alice('POST', '/auth/register', { username: 'alice', password: 'secret123' });
  assert.equal(r.status, 201);
  assert.equal(r.data.username, 'alice');
  assert.equal((await alice('GET', '/auth/me')).data.username, 'alice');
});

test('duplicate usernames are refused (case-insensitive)', async () => {
  assert.equal((await client()('POST', '/auth/register', { username: 'ALICE', password: 'secret123' })).status, 409);
});

test('wrong password is rejected', async () => {
  assert.equal((await client()('POST', '/auth/login', { username: 'alice', password: 'wrong123' })).status, 401);
});

test('plans and tasks need a login', async () => {
  assert.equal((await client()('GET', '/plans')).status, 401);
});

test('create a plan', async () => {
  const r = await alice('POST', '/plans', { name: 'Exercise planner', description: 'Get stronger' });
  assert.equal(r.status, 201);
  planId = r.data.id;
  assert.equal((await alice('POST', '/plans', { name: '   ' })).status, 400);
});

test('add tasks with target and target date', async () => {
  const r = await alice('POST', `/plans/${planId}/tasks`, { title: 'Pull-ups', target: '100 reps', due_date: day(3) });
  assert.equal(r.status, 201);
  assert.equal(r.data.status, 'not_started');
  taskId = r.data.id;
  assert.equal((await alice('POST', `/plans/${planId}/tasks`, { title: 'Push-ups', due_date: 'tomorrow' })).status, 400);
});

test('status changes record start and completion times', async () => {
  let r = await alice('PATCH', `/tasks/${taskId}`, { status: 'in_progress' });
  assert.equal(r.data.status, 'in_progress');
  assert.ok(r.data.started_at);
  assert.equal(r.data.completed_at, null);

  r = await alice('PATCH', `/tasks/${taskId}`, { status: 'completed' });
  assert.ok(r.data.completed_at, 'completion date is stamped by the server');

  r = await alice('PATCH', `/tasks/${taskId}`, { status: 'not_started' });
  assert.equal(r.data.started_at, null);
  assert.equal(r.data.completed_at, null);

  assert.equal((await alice('PATCH', `/tasks/${taskId}`, { status: 'done' })).status, 400);
});

test('client cannot set the completion date itself', async () => {
  const r = await alice('PATCH', `/tasks/${taskId}`, { completed_at: '2000-01-01T00:00:00Z' });
  assert.equal(r.data.completed_at, null);
});

test('plan list includes its tasks for progress', async () => {
  const r = await alice('GET', '/plans');
  assert.equal(r.data.length, 1);
  assert.equal(r.data[0].tasks.length, 1);
});

test("other users can't see or change your data", async () => {
  await bob('POST', '/auth/register', { username: 'bob', password: 'secret123' });
  assert.equal((await bob('GET', `/plans/${planId}`)).status, 404);
  assert.equal((await bob('PATCH', `/tasks/${taskId}`, { status: 'completed' })).status, 404);
  assert.equal((await bob('DELETE', `/plans/${planId}`)).status, 404);
  assert.equal((await bob('GET', '/plans')).data.length, 0);
});

test('owner can share a plan with another user (view only)', async () => {
  assert.equal((await alice('POST', `/plans/${planId}/shares`, { username: 'nobody-here' })).status, 404);
  assert.equal((await alice('POST', `/plans/${planId}/shares`, { username: 'alice' })).status, 400);
  assert.equal((await bob('POST', `/plans/${planId}/shares`, { username: 'bob' })).status, 404, 'only the owner can share');

  const r = await alice('POST', `/plans/${planId}/shares`, { username: 'BOB' });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.map((u) => u.username), ['bob']);
  await alice('POST', `/plans/${planId}/shares`, { username: 'bob' }); // sharing twice is harmless
  assert.equal((await alice('GET', `/plans/${planId}/shares`)).data.length, 1);
  assert.equal((await alice('GET', '/plans')).data[0].share_count, 1);
});

test('a viewer can see the plan and its progress', async () => {
  const shared = await bob('GET', '/shared');
  assert.equal(shared.data.length, 1);
  assert.equal(shared.data[0].owner, 'alice');
  assert.equal(shared.data[0].tasks.length, 1);

  const r = await bob('GET', `/plans/${planId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.access, 'viewer');
  assert.equal(r.data.owner, 'alice');
  assert.equal((await bob('GET', '/plans')).data.length, 0, "shared plans don't appear as bob's own");
});

test("a viewer can't change anything", async () => {
  assert.equal((await bob('PATCH', `/tasks/${taskId}`, { status: 'completed' })).status, 403);
  assert.equal((await bob('PATCH', `/plans/${planId}`, { name: 'Hacked' })).status, 403);
  assert.equal((await bob('POST', `/plans/${planId}/tasks`, { title: 'Extra', due_date: day(1) })).status, 403);
  assert.equal((await bob('DELETE', `/tasks/${taskId}`)).status, 403);
  assert.equal((await bob('DELETE', `/plans/${planId}`)).status, 403);
  assert.equal((await bob('GET', `/plans/${planId}/shares`)).status, 403);
  assert.equal((await alice('GET', `/plans/${planId}`)).data.name, 'Exercise planner');
});

test('owner can remove access', async () => {
  const bobId = (await alice('GET', `/plans/${planId}/shares`)).data[0].id;
  assert.equal((await alice('DELETE', `/plans/${planId}/shares/${bobId}`)).status, 204);
  assert.equal((await bob('GET', `/plans/${planId}`)).status, 404);
  assert.equal((await bob('GET', '/shared')).data.length, 0);
});

test('a viewer can leave a shared plan', async () => {
  await alice('POST', `/plans/${planId}/shares`, { username: 'bob' });
  assert.equal((await bob('DELETE', `/shared/${planId}`)).status, 204);
  assert.equal((await bob('GET', '/shared')).data.length, 0);
});

test('data is stored in SQLite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbFile);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1);
  db.close();
});

test('deleting a plan deletes its tasks', async () => {
  assert.equal((await alice('DELETE', `/plans/${planId}`)).status, 204);
  assert.equal((await alice('PATCH', `/tasks/${taskId}`, { status: 'completed' })).status, 404);
});

test('logout ends the session', async () => {
  await alice('POST', '/auth/logout');
  assert.equal((await alice('GET', '/auth/me')).status, 401);
});
