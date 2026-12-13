// Demo backend: intercepts fetch('/api/...') and serves the same REST API as server.js,
// storing data in this browser (localStorage, or memory if storage is unavailable).
// Used only by the static live demo build (see demo/build-demo.js). The real app uses server.js.
(() => {
  const KEY = 'progress-tracker-demo-v1';
  const STATUSES = ['not_started', 'in_progress', 'completed'];
  let memory = null;

  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch { /* storage blocked */ }
    return memory || { seq: 1, users: [], plans: [], tasks: [], shares: [], session: null };
  }
  function save(db) {
    memory = db;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* keep in memory */ }
  }

  async function hash(pw) {
    if (!(window.crypto && crypto.subtle)) { // insecure context (plain http): simple fallback, demo only
      let h = 2166136261;
      for (const c of 'pt-demo:' + pw) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
      return 'fnv-' + h.toString(16);
    }
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pt-demo:' + pw));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
  const now = () => new Date().toISOString();
  const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });
  class E extends Error { constructor(s, m) { super(m); this.status = s; } }
  function str(v, field, { required = false, max = 200 } = {}) {
    if (v === undefined || v === null) { if (required) throw new E(400, `${field} is required`); return undefined; }
    if (typeof v !== 'string') throw new E(400, `${field} must be text`);
    v = v.trim();
    if (required && !v) throw new E(400, `${field} is required`);
    if (v.length > max) throw new E(400, `${field} must be at most ${max} characters`);
    return v;
  }

  async function handle(method, path, body) {
    const db = load();
    db.shares = db.shares || [];
    const isViewer = (planId, userId) => db.shares.some((x) => x.plan_id === planId && x.user_id === userId);
    const me = db.users.find((u) => u.id === db.session);
    const auth = () => { if (!me) throw new E(401, 'Not logged in'); return me; };
    const ownPlan = (id) => {
      const p = db.plans.find((x) => x.id === Number(id) && x.user_id === auth().id);
      if (!p) {
        if (isViewer(Number(id), auth().id)) throw new E(403, 'View only: only the owner can change this plan');
        throw new E(404, 'Plan not found');
      }
      return p;
    };
    const ownTask = (id) => {
      const t = db.tasks.find((x) => x.id === Number(id));
      if (!t || !db.plans.some((p) => p.id === t.plan_id && p.user_id === auth().id)) {
        if (t && isViewer(t.plan_id, auth().id)) throw new E(403, 'View only: only the owner can change this plan');
        throw new E(404, 'Task not found');
      }
      return t;
    };
    const sortTasks = (a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id;
    const light = (planId) => db.tasks.filter((t) => t.plan_id === planId).sort(sortTasks)
      .map(({ id, title, target, status, due_date, started_at, completed_at }) => ({ id, title, target, status, due_date, started_at, completed_at }));
    const userName = (id) => (db.users.find((u) => u.id === id) || {}).username;
    const sharesOf = (planId) => db.shares.filter((x) => x.plan_id === planId)
      .map((x) => ({ id: x.user_id, username: userName(x.user_id), created_at: x.created_at }))
      .sort((a, b) => a.username.localeCompare(b.username));
    let m;

    // auth
    if (method === 'POST' && path === '/auth/register') {
      const username = str(body.username, 'Username', { required: true, max: 40 });
      if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) throw new E(400, 'Username must be 3-40 letters, numbers, _ . or -');
      if (typeof body.password !== 'string' || body.password.length < 6) throw new E(400, 'Password must be at least 6 characters');
      if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) throw new E(409, 'Username already taken');
      const user = { id: db.seq++, username, password_hash: await hash(body.password) };
      db.users.push(user); db.session = user.id; save(db);
      return reply(201, { id: user.id, username });
    }
    if (method === 'POST' && path === '/auth/login') {
      const u = db.users.find((x) => typeof body.username === 'string' && x.username.toLowerCase() === body.username.trim().toLowerCase());
      if (!u || typeof body.password !== 'string' || u.password_hash !== await hash(body.password)) throw new E(401, 'Invalid username or password');
      db.session = u.id; save(db);
      return reply(200, { id: u.id, username: u.username });
    }
    if (method === 'POST' && path === '/auth/logout') { db.session = null; save(db); return reply(200, { ok: true }); }
    if (method === 'GET' && path === '/auth/me') { const u = auth(); return reply(200, { id: u.id, username: u.username }); }

    // plans
    if (path === '/plans' && method === 'GET') {
      const uid = auth().id;
      const plans = db.plans.filter((p) => p.user_id === uid).sort((a, b) => b.created_at.localeCompare(a.created_at));
      return reply(200, plans.map((p) => ({
        ...p,
        share_count: db.shares.filter((x) => x.plan_id === p.id).length,
        tasks: db.tasks.filter((t) => t.plan_id === p.id).sort(sortTasks).map(({ id, title, target, status, due_date, started_at, completed_at }) => ({ id, title, target, status, due_date, started_at, completed_at })),
      })));
    }
    if (path === '/plans' && method === 'POST') {
      const plan = {
        id: db.seq++, user_id: auth().id,
        name: str(body.name, 'Plan name', { required: true, max: 100 }),
        description: str(body.description, 'Description', { max: 500 }) || '',
        created_at: now(),
      };
      db.plans.push(plan); save(db);
      return reply(201, plan);
    }
    // sharing (view only)
    if ((m = path.match(/^\/plans\/(\d+)\/shares$/))) {
      const plan = ownPlan(m[1]);
      if (method === 'GET') return reply(200, sharesOf(plan.id));
      if (method === 'POST') {
        const username = str(body.username, 'Username', { required: true, max: 40 });
        const u = db.users.find((x) => x.username.toLowerCase() === username.toLowerCase());
        if (!u) throw new E(404, `No user named "${username}"`);
        if (u.id === auth().id) throw new E(400, 'You already own this plan');
        if (!isViewer(plan.id, u.id)) db.shares.push({ plan_id: plan.id, user_id: u.id, created_at: now() });
        save(db); return reply(201, sharesOf(plan.id));
      }
    }
    if ((m = path.match(/^\/plans\/(\d+)\/shares\/(\d+)$/)) && method === 'DELETE') {
      const plan = ownPlan(m[1]);
      db.shares = db.shares.filter((x) => !(x.plan_id === plan.id && x.user_id === Number(m[2])));
      save(db); return reply(204);
    }
    if (path === '/shared' && method === 'GET') {
      const uid = auth().id;
      return reply(200, db.shares.filter((x) => x.user_id === uid).map((x) => {
        const p = db.plans.find((pl) => pl.id === x.plan_id);
        return { ...p, owner: userName(p.user_id), shared_at: x.created_at, tasks: light(p.id) };
      }));
    }
    if ((m = path.match(/^\/shared\/(\d+)$/)) && method === 'DELETE') {
      const uid = auth().id;
      db.shares = db.shares.filter((x) => !(x.plan_id === Number(m[1]) && x.user_id === uid));
      save(db); return reply(204);
    }

    if ((m = path.match(/^\/plans\/(\d+)$/)) && method === 'GET') {
      const uid = auth().id;
      const plan = db.plans.find((x) => x.id === Number(m[1]) && (x.user_id === uid || isViewer(x.id, uid)));
      if (!plan) throw new E(404, 'Plan not found');
      return reply(200, { ...plan, owner: userName(plan.user_id), access: plan.user_id === uid ? 'owner' : 'viewer', tasks: db.tasks.filter((t) => t.plan_id === plan.id).sort(sortTasks) });
    }
    if ((m = path.match(/^\/plans\/(\d+)$/))) {
      const plan = ownPlan(m[1]);
      if (method === 'PATCH') {
        const name = str(body.name, 'Plan name', { max: 100 }) ?? plan.name;
        if (!name) throw new E(400, 'Plan name is required');
        plan.name = name;
        plan.description = str(body.description, 'Description', { max: 500 }) ?? plan.description;
        save(db); return reply(200, plan);
      }
      if (method === 'DELETE') {
        db.plans = db.plans.filter((p) => p !== plan);
        db.tasks = db.tasks.filter((t) => t.plan_id !== plan.id);
        db.shares = db.shares.filter((x) => x.plan_id !== plan.id);
        save(db); return reply(204);
      }
    }

    // tasks
    if ((m = path.match(/^\/plans\/(\d+)\/tasks$/)) && method === 'POST') {
      const plan = ownPlan(m[1]);
      const title = str(body.title, 'Task', { required: true, max: 150 });
      if (!isDate(body.due_date)) throw new E(400, 'A valid target date is required');
      const task = {
        id: db.seq++, plan_id: plan.id, title, target: str(body.target, 'Target', { max: 100 }) || '',
        due_date: body.due_date, status: 'not_started', started_at: null, completed_at: null, created_at: now(),
      };
      db.tasks.push(task); save(db);
      return reply(201, task);
    }
    if ((m = path.match(/^\/tasks\/(\d+)$/))) {
      const task = ownTask(m[1]);
      if (method === 'DELETE') { db.tasks = db.tasks.filter((t) => t !== task); save(db); return reply(204); }
      if (method === 'PATCH') {
        const title = str(body.title, 'Task', { max: 150 }) ?? task.title;
        if (!title) throw new E(400, 'Task is required');
        if (body.due_date !== undefined && !isDate(body.due_date)) throw new E(400, 'Invalid target date');
        task.title = title;
        task.target = str(body.target, 'Target', { max: 100 }) ?? task.target;
        task.due_date = body.due_date ?? task.due_date;
        if (body.status !== undefined && body.status !== task.status) {
          if (!STATUSES.includes(body.status)) throw new E(400, 'Invalid status');
          task.status = body.status;
          const t = now();
          if (task.status === 'not_started') { task.started_at = null; task.completed_at = null; }
          if (task.status === 'in_progress') { task.started_at = task.started_at || t; task.completed_at = null; }
          if (task.status === 'completed') { task.started_at = task.started_at || t; task.completed_at = t; }
        }
        save(db); return reply(200, task);
      }
    }
    throw new E(404, 'Not found');
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    const method = (init.method || 'GET').toUpperCase();
    let body = {};
    try { body = init.body ? JSON.parse(init.body) : {}; } catch { return reply(400, { error: 'Invalid JSON' }); }
    try { return await handle(method, url.slice(4).split('?')[0], body || {}); }
    catch (e) { return reply(e.status || 500, { error: e.status ? e.message : 'Something went wrong' }); }
  };
})();
