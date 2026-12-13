// Progress Tracker — vanilla JS single-page frontend.
// Routes: #login, #plans (home), #plan-<id>
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');
  let currentUser = null;

  // ---------- API ----------
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch('/api' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !path.startsWith('/auth/')) {
      currentUser = null;
      location.hash = '#login';
      throw new Error('Your session ended. Log in again.');
    }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // ---------- DOM helpers (text always via textContent: safe from XSS) ----------
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k.startsWith('--')) node.style.setProperty(k, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs = {}, ...children) {
    const node = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    for (const c of children) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return node;
  }
  const icon = (d, size = 18) => svg('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' }, svg('path', { d, fill: 'currentColor' }));
  const I = {
    edit: 'M4 17.25V20h2.75L17.8 8.94l-2.75-2.75L4 17.25Zm15.7-10.2a1 1 0 0 0 0-1.42l-1.34-1.33a1 1 0 0 0-1.41 0l-1.13 1.12 2.75 2.75 1.13-1.12Z',
    trash: 'M7 21a2 2 0 0 1-2-2V7h14v12a2 2 0 0 1-2 2H7ZM9 4h6l1 1h4v2H4V5h4l1-1Z',
    search: 'M10 4a6 6 0 1 0 3.87 10.59l4.77 4.77 1.41-1.41-4.77-4.77A6 6 0 0 0 10 4Zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z',
    back: 'M14.7 6.3 9 12l5.7 5.7-1.4 1.4L6.2 12l7.1-7.1 1.4 1.4Z',
    share: 'M16 5a3 3 0 1 1 .65 1.87l-7.7 4.13a3 3 0 0 1 0 2l7.7 4.13A3 3 0 1 1 16 19l-7.7-4.13a3 3 0 1 1 0-5.74L16 5Z',
    eye: 'M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7Zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  };

  let toastTimer;
  function toast(msg, isError = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  // In-page confirm dialog (window.confirm is blocked in sandboxed pages).
  function ask(title, message, okLabel = 'Delete') {
    return new Promise((resolve) => {
      const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') close(false); };
      const ok = el('button', { class: 'btn solid-danger', onclick: () => close(true) }, okLabel);
      const overlay = el('div', { class: 'modal-bg', onclick: (e) => { if (e.target === overlay) close(false); } },
        el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mt' },
          el('h3', { id: 'mt' }, title), el('p', {}, message),
          el('div', { class: 'modal-actions' }, el('button', { class: 'btn ghost', onclick: () => close(false) }, 'Cancel'), ok)));
      document.addEventListener('keydown', onKey);
      document.body.append(overlay);
      ok.focus();
    });
  }

  // ---------- dates & progress ----------
  // All comparisons use local calendar days (YYYY-MM-DD) in the user's time zone.
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => ymd(new Date());
  const localDay = (iso) => (iso ? ymd(new Date(iso)) : null);
  const dayNum = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / 864e5);
  const dayDiff = (a, b) => dayNum(a) - dayNum(b);
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const fmt = (s, opts = { day: 'numeric', month: 'short' }) => new Date(s + 'T00:00:00').toLocaleDateString(undefined, opts);

  /** Target date vs the day the task was completed. */
  function timeliness(task) {
    const due = task.due_date;
    if (task.status === 'completed') {
      const diff = dayDiff(localDay(task.completed_at), due);
      if (diff < 0) return { key: 'early', label: `Early by ${plural(-diff, 'day')}`, diff };
      if (diff === 0) return { key: 'on_time', label: 'On time', diff };
      return { key: 'late', label: `Late by ${plural(diff, 'day')}`, diff };
    }
    const left = dayDiff(due, today());
    if (left < 0) return { key: 'overdue', label: `Overdue by ${plural(-left, 'day')}`, diff: -left };
    if (left === 0) return { key: 'due_today', label: 'Due today', diff: 0 };
    return { key: 'upcoming', label: `${plural(left, 'day')} left`, diff: left };
  }

  function planStats(tasks) {
    const s = { total: tasks.length, not_started: 0, in_progress: 0, completed: 0, onTime: 0, late: 0, overdue: 0, dueToday: 0 };
    for (const t of tasks) {
      s[t.status]++;
      const k = timeliness(t).key;
      if (k === 'early' || k === 'on_time') s.onTime++;
      else if (k === 'late') s.late++;
      else if (k === 'overdue') s.overdue++;
      else if (k === 'due_today') s.dueToday++;
    }
    s.percent = s.total ? Math.round((s.completed / s.total) * 100) : 0;
    s.onTimeRate = s.completed ? Math.round((s.onTime / s.completed) * 100) : null;
    return s;
  }

  function verdict(s) {
    if (!s.total) return { text: 'No tasks yet', cls: 'v-none' };
    if (s.completed === s.total && s.late === 0) return { text: 'Finished, all on time', cls: 'v-good' };
    if (s.overdue === 0 && s.late === 0) return { text: 'On pace', cls: 'v-good' };
    if (s.overdue + s.late <= Math.max(1, Math.floor(s.total * 0.25))) return { text: 'Slightly behind', cls: 'v-mid' };
    return { text: 'Behind schedule', cls: 'v-bad' };
  }

  const STATUS = { not_started: 'Not started', in_progress: 'In progress', completed: 'Completed' };
  const PLAN_COLORS = ['#ff7a1a', '#3d5cf5', '#1f9d6b', '#d6336c', '#8b5cf6', '#0ea5b7', '#c2862b'];
  const planColor = (id) => PLAN_COLORS[(Number(id) - 1) % PLAN_COLORS.length];
  const sortTasks = (a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id;

  function ring(percent, color, label) {
    const r = 40, c = 2 * Math.PI * r;
    return svg('svg', { class: 'ring', viewBox: '0 0 100 100', role: 'img', 'aria-label': label || `${percent}% complete`, style: `--c:${color}` },
      svg('circle', { class: 'bg', cx: 50, cy: 50, r }),
      svg('circle', { class: 'fg', cx: 50, cy: 50, r, 'stroke-dasharray': c, 'stroke-dashoffset': c * (1 - percent / 100), transform: 'rotate(-90 50 50)' }),
      svg('text', { x: 50, y: 50, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, `${percent}%`));
  }

  const badge = (key, text) => el('span', { class: `badge b-${key}` }, text);

  /** One lane of the pace graphic. pos() maps a YYYY-MM-DD to a % across the track. */
  function track(task, pos, { showNote = false } = {}) {
    const t = timeliness(task);
    const parts = [];
    const now = today();
    const start = localDay(task.started_at);
    if (start && task.status !== 'not_started') {
      const end = task.status === 'completed' ? localDay(task.completed_at) : now;
      const a = pos(start), b = pos(end < start ? start : end);
      parts.push(el('i', { class: 'run', style: { left: a + '%', width: Math.max(b - a, 0.6) + '%' } }));
    }
    const due = pos(task.due_date);
    if (task.status === 'completed') {
      const done = pos(localDay(task.completed_at));
      if (t.key !== 'on_time') {
        const a = Math.min(done, due), b = Math.max(done, due);
        parts.push(el('i', { class: `gap ${t.key === 'late' ? 'late' : 'early'}`, style: { left: a + '%', width: (b - a) + '%' } }));
      }
      parts.push(el('i', { class: 'flag', style: { left: due + '%' } }));
      parts.push(el('i', { class: `done ${t.key === 'late' ? 'late' : ''}`, style: { left: done + '%' } }));
      if (showNote && t.key !== 'on_time') parts.push(el('span', { class: `tl-note ${t.key === 'late' ? 'late' : 'early'}`, style: { left: ((done + due) / 2) + '%' } }, t.label));
    } else {
      if (t.key === 'overdue') {
        const n = pos(now);
        parts.push(el('i', { class: 'gap late', style: { left: due + '%', width: (n - due) + '%', opacity: .45 } }));
        if (showNote) parts.push(el('span', { class: 'tl-note late', style: { left: ((due + n) / 2) + '%' } }, t.label));
      }
      parts.push(el('i', { class: 'flag', style: { left: due + '%' } }));
    }
    parts.push(el('i', { class: 'today', style: { left: pos(now) + '%' } }));
    return el('div', { class: 'track', role: 'img', 'aria-label': `${task.title}: target ${fmt(task.due_date)}, ${t.label}` }, parts);
  }

  function legend() {
    return el('div', { class: 'legend' },
      el('span', {}, el('i', { class: 'k k-flag' }), 'Target date'),
      el('span', {}, el('i', { class: 'k k-done' }), 'Finished'),
      el('span', {}, el('i', { class: 'k k-early' }), 'Days early'),
      el('span', {}, el('i', { class: 'k k-late' }), 'Days late or overdue'),
      el('span', {}, el('i', { class: 'k k-today' }), 'Today'));
  }

  // ---------- router ----------
  async function router() {
    const hash = location.hash || '#plans';
    if (!currentUser) {
      try { currentUser = await api('/auth/me'); } catch { currentUser = null; }
    }
    $('#topbar').classList.toggle('hidden', !currentUser);
    if (currentUser) {
      $('#username').textContent = currentUser.username;
      $('#avatar').textContent = currentUser.username.slice(0, 1).toUpperCase();
    }
    if (!currentUser) return renderAuth();
    if (hash === '#login') { location.hash = '#plans'; return; }
    const m = hash.match(/^#plan-(\d+)$/);
    window.scrollTo(0, 0);
    if (m) return renderPlan(Number(m[1]));
    return renderHome();
  }
  window.addEventListener('hashchange', router);

  // ---------- auth ----------
  function renderAuth(mode = 'login') {
    document.title = 'Progress Tracker';
    // Illustrative lanes: what the app shows once you have tasks.
    const t0 = today();
    const sample = [
      { title: 'Pull-ups', status: 'completed', due_date: addDays(t0, -6), started_at: addDays(t0, -14) + 'T09:00', completed_at: addDays(t0, -9) + 'T18:00' },
      { title: 'Push-ups', status: 'completed', due_date: addDays(t0, -8), started_at: addDays(t0, -13) + 'T09:00', completed_at: addDays(t0, -4) + 'T18:00' },
      { title: '30 km walk', status: 'in_progress', due_date: addDays(t0, 4), started_at: addDays(t0, -5) + 'T09:00', completed_at: null },
    ];
    const lo = dayNum(addDays(t0, -15)), hi = dayNum(addDays(t0, 6));
    const pos = (s) => ((dayNum(s) - lo) / (hi - lo)) * 100;

    const isLogin = mode === 'login';
    const err = el('p', { class: 'error', role: 'alert' });
    const form = el('form', { novalidate: true },
      el('label', {}, 'Username', el('input', { name: 'username', autocomplete: 'username', required: true, minlength: 3, maxlength: 40 })),
      el('label', {}, 'Password', el('input', { name: 'password', type: 'password', autocomplete: isLogin ? 'current-password' : 'new-password', required: true, minlength: 6 })),
      err,
      el('button', { class: 'btn primary', type: 'submit' }, isLogin ? 'Log in' : 'Create account'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      try {
        currentUser = await api('/auth/' + (isLogin ? 'login' : 'register'), {
          method: 'POST', body: { username: form.username.value, password: form.password.value },
        });
        location.hash = '#plans';
        router();
      } catch (ex) { err.textContent = ex.message; }
    });

    app.replaceChildren(el('section', { class: 'auth' },
      el('div', { class: 'auth-art' },
        el('div', { class: 'brand' }, 'Progress Tracker'),
        el('div', {},
          el('h1', {}, 'Set a target date. See if you hit it.'),
          el('p', {}, 'Plan your goals as tasks with target dates. Mark them done, and the tracker shows how early or late you finished, so you always know whether you are keeping pace.')),
        el('div', { class: 'demo-lanes', 'aria-label': 'Example of three tracked tasks' },
          sample.map((s) => el('div', { class: 'lane' }, el('span', { class: 'lane-name' }, s.title), track(s, pos))),
          el('div', { style: { marginTop: '6px' } }, legend()))),
      el('div', { class: 'auth-form' },
        el('div', { class: 'auth-card' },
          el('h2', {}, isLogin ? 'Welcome back' : 'Create your account'),
          el('p', { class: 'muted' }, isLogin ? 'Log in to see your plans.' : 'Pick a username and a password of 6 or more characters.'),
          form,
          el('p', { class: 'switch' }, isLogin ? 'New here? ' : 'Already have an account? ',
            el('button', { class: 'linkish', type: 'button', onclick: () => renderAuth(isLogin ? 'register' : 'login') }, isLogin ? 'Create an account' : 'Log in'))))));
    form.username.focus();
  }

  // ---------- home ----------
  async function renderHome() {
    document.title = 'Progress Tracker';
    let plans, shared;
    try { [plans, shared] = await Promise.all([api('/plans'), api('/shared')]); } catch (err) { return toast(err.message, true); }

    const all = plans.flatMap((p) => p.tasks.map((t) => ({ ...t, plan: p, color: planColor(p.id) })));
    const s = planStats(all);
    const now = today();
    const open = all.filter((t) => t.status !== 'completed').sort(sortTasks);
    const overdue = open.filter((t) => t.due_date < now);
    const dueToday = open.filter((t) => t.due_date === now);
    const upNext = open.filter((t) => t.due_date >= now).slice(0, 5);
    const weekEnd = addDays(now, 6);
    const dueThisWeek = open.filter((t) => t.due_date >= now && t.due_date <= weekEnd).length;

    const h = new Date().getHours();
    const hello = `${h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}, ${currentUser.username}`;
    let headline, sub;
    if (!s.total) {
      headline = 'Make your first plan.';
      sub = 'Add tasks with target dates, mark them done, and this page shows whether you are keeping pace.';
    } else if (overdue.length) {
      headline = `${plural(overdue.length, 'task')} ${overdue.length === 1 ? 'is' : 'are'} past the target date.`;
      const worst = overdue[0];
      sub = `Oldest: ${worst.title} in ${worst.plan.name}, ${timeliness(worst).label.toLowerCase()}.`;
    } else if (s.completed === s.total) {
      headline = 'Everything is done.';
      sub = s.late ? `${plural(s.late, 'task')} finished late. Add new tasks to keep going.` : 'Every task finished on or before its target date.';
    } else {
      headline = "You're on pace.";
      sub = `${plural(dueThisWeek, 'task')} due in the next 7 days.` + (s.onTimeRate !== null ? ` ${s.onTimeRate}% of finished tasks were on time.` : '');
    }

    // 7-day strip, starting today
    const days = Array.from({ length: 7 }, (_, i) => addDays(now, i));
    const week = el('div', { class: 'week', 'aria-label': 'Tasks due in the next 7 days' }, days.map((d) => {
      const due = all.filter((t) => t.due_date === d).sort(sortTasks);
      return el('div', { class: 'day' + (d === now ? ' today' : '') },
        el('span', { class: 'day-name' }, d === now ? 'Today' : fmt(d, { weekday: 'short' })),
        el('span', { class: 'day-num num' }, fmt(d, { day: 'numeric' })),
        due.slice(0, 3).map((t) => el('a', { class: 'chip-task' + (t.status === 'completed' ? ' done' : ''), href: `#plan-${t.plan.id}`, '--c': t.color, title: `${t.title} (${t.plan.name})` }, t.title)),
        due.length > 3 ? el('span', { class: 'more' }, `+${due.length - 3} more`) : null,
        el('span', { class: 'day-dots' }, due.map((t) => el('i', { '--c': t.color }))));
    }));

    const row = (t) => el('a', { class: 'row-link', href: `#plan-${t.plan.id}` },
      el('span', { class: 'datebox' }, el('b', { class: 'num' }, fmt(t.due_date, { day: 'numeric' })), el('small', {}, fmt(t.due_date, { month: 'short' }))),
      el('span', {}, el('span', { class: 'row-title', style: { display: 'block' } }, t.title),
        el('span', { class: 'row-sub' }, el('i', { class: 'dot', '--c': t.color }), t.plan.name, t.target ? `, ${t.target}` : '')),
      badge(timeliness(t).key, timeliness(t).label));

    const attention = [...overdue, ...dueToday];
    const panels = s.total ? el('div', { class: 'cols' },
      el('section', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'Up next')),
        upNext.length ? el('div', { class: 'rows' }, upNext.map(row)) : el('p', { class: 'empty-note' }, 'Nothing scheduled ahead. Add tasks with future target dates to fill this list.')),
      el('section', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'Needs attention'), attention.length ? el('span', { class: 'muted num' }, String(attention.length)) : null),
        attention.length ? el('div', { class: 'rows' }, attention.slice(0, 6).map(row)) : el('p', { class: 'empty-note' }, 'Nothing overdue or due today.'))) : null;

    // plans
    const newPlan = el('form', { class: 'new-plan' },
      el('label', {}, 'Plan name', el('input', { name: 'name', placeholder: 'Exercise planner', required: true, maxlength: 100 })),
      el('label', {}, 'Description (optional)', el('input', { name: 'description', placeholder: 'Get stronger before New Year', maxlength: 500 })),
      el('button', { class: 'btn primary', type: 'submit' }, 'Create plan'));
    newPlan.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!newPlan.name.value.trim()) return toast('Give the plan a name', true);
      try {
        const plan = await api('/plans', { method: 'POST', body: { name: newPlan.name.value, description: newPlan.description.value } });
        toast('Plan created');
        location.hash = `#plan-${plan.id}`;
      } catch (err) { toast(err.message, true); }
    });

    const planRow = (p) => {
      const ps = planStats(p.tasks);
      const v = verdict(ps);
      const c = planColor(p.id);
      const sub = p.owner ? `Shared by ${p.owner}` : p.description || `${ps.completed} of ${ps.total} tasks done`;
      return el('a', { class: 'plan-row', href: `#plan-${p.id}`, '--c': c },
        ring(ps.percent, c),
        el('div', {}, el('h3', {}, p.name), el('p', { class: 'desc' }, sub)),
        el('div', { class: 'mini', 'aria-hidden': 'true', title: 'One bar per task' }, p.tasks.map((t) => {
          const k = timeliness(t).key;
          return el('i', { class: k === 'late' ? 'late' : t.status === 'completed' ? 'done' : k === 'overdue' ? 'over' : t.status === 'in_progress' ? 'prog' : '' });
        })),
        el('div', { class: 'counts' },
          p.owner ? el('span', { class: 'badge b-view' }, icon(I.eye, 14), 'View only') : null,
          p.share_count ? el('span', { class: 'badge b-view' }, icon(I.share, 14), `Shared with ${p.share_count}`) : null,
          el('span', { class: `badge ${v.cls}` }, v.text),
          ps.overdue ? badge('overdue', `${ps.overdue} overdue`) : null,
          ps.onTimeRate !== null ? badge('on_time', `${ps.onTimeRate}% on time`) : null));
    };

    app.replaceChildren(
      el('section', { class: 'band' }, el('div', { class: 'wrap hero' },
        el('div', {}, el('p', { class: 'hello' }, hello), el('h1', {}, headline), el('p', { class: 'verdict-sub' }, sub)),
        week)),
      el('div', { class: 'page' },
        panels,
        el('section', { class: s.total ? 'section' : '' },
          plans.length ? el('h2', {}, 'Your plans') : null,
          plans.length ? el('div', { class: 'plan-list' }, plans.map(planRow)) : null,
          el('div', { class: 'panel', style: { marginTop: plans.length ? '14px' : '0' } },
            plans.length ? el('h3', {}, 'New plan') : el('div', {}, el('h2', {}, 'Start with a plan'), el('p', { class: 'muted', style: { marginTop: '6px' } }, 'A plan groups related tasks, like an exercise planner or a reading list.')),
            newPlan)),
        shared.length ? el('section', { class: 'section' },
          el('h2', {}, 'Shared with you'),
          el('p', { class: 'muted', style: { margin: '-8px 0 14px' } }, 'Plans other people let you follow. You can see their progress but not change it.'),
          el('div', { class: 'plan-list' }, shared.map(planRow))) : null));
  }

  // ---------- plan page ----------
  async function renderPlan(planId) {
    let plan;
    try { plan = await api(`/plans/${planId}`); } catch (err) { toast(err.message, true); location.hash = '#plans'; return; }
    const color = planColor(plan.id);
    let view = 'list';
    try { view = localStorage.getItem('pt-view') || 'list'; } catch { /* ignore */ }
    let filter = 'all';
    let query = '';
    let editingId = null;
    const viewer = plan.access === 'viewer';
    let shareOpen = false;
    let shares = [];

    // --- band
    const band = el('section', { class: 'band plan-band', '--c': color });
    const content = el('div');

    function drawBand() {
      document.title = `${plan.name} · Progress Tracker`;
      const s = planStats(plan.tasks);
      const v = verdict(s);
      const stat = (n, label) => el('div', { class: 'stat' }, el('b', { class: 'num' }, n), el('span', {}, label));
      const editForm = el('form', { class: 'edit-plan hidden' },
        el('label', {}, 'Plan name', el('input', { name: 'name', value: plan.name, required: true, maxlength: 100 })),
        el('label', {}, 'Description', el('input', { name: 'description', value: plan.description, maxlength: 500 })),
        el('button', { class: 'btn primary', type: 'submit' }, 'Save plan'),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => editForm.classList.add('hidden') }, 'Cancel'));
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          plan = { ...plan, ...(await api(`/plans/${plan.id}`, { method: 'PATCH', body: { name: editForm.name.value, description: editForm.description.value } })) };
          toast('Plan saved');
          drawBand();
        } catch (err) { toast(err.message, true); }
      });
      band.replaceChildren(el('div', { class: 'wrap' },
        el('a', { class: 'back', href: '#plans' }, icon(I.back), 'All plans'),
        el('div', { class: 'plan-head' },
          el('div', {},
            el('h1', {}, plan.name),
            plan.description ? el('p', { class: 'desc' }, plan.description) : null,
            viewer
              ? el('div', { class: 'plan-actions' },
                el('span', { class: 'view-pill' }, icon(I.eye, 16), `Shared by ${plan.owner}, view only`),
                el('button', { class: 'btn ghost small', type: 'button', onclick: leavePlan }, 'Remove from my list'))
              : el('div', { class: 'plan-actions' },
                el('button', { class: 'btn ghost small', type: 'button', onclick: () => { editForm.classList.remove('hidden'); editForm.name.focus(); } }, icon(I.edit, 16), 'Edit plan'),
                el('button', { class: 'btn ghost small', type: 'button', 'aria-expanded': String(shareOpen), onclick: toggleShare }, icon(I.share, 16), shares.length ? `Share (${shares.length})` : 'Share'),
                el('button', { class: 'btn danger small', type: 'button', onclick: deletePlan }, icon(I.trash, 16), 'Delete plan'))),
          el('div', { class: 'scoreboard' },
            ring(s.percent, color, `${s.percent}% of tasks completed`),
            el('div', {},
              el('div', { class: 'stats' },
                stat(`${s.completed}/${s.total}`, 'tasks done'),
                stat(s.onTimeRate === null ? '–' : `${s.onTimeRate}%`, 'finished on time'),
                stat(s.late, 'finished late'),
                stat(s.overdue, 'overdue now')),
              el('span', { class: `verdict-pill ${v.cls}`, style: { marginTop: '12px' } }, v.text)))),
        viewer ? null : editForm,
        !viewer && shareOpen ? sharePanel() : null));
    }

    // --- sharing (owner only)
    async function toggleShare() {
      shareOpen = !shareOpen;
      if (shareOpen) { try { shares = await api(`/plans/${plan.id}/shares`); } catch (err) { toast(err.message, true); } }
      drawBand();
      if (shareOpen) band.querySelector('.share-panel input')?.focus();
    }
    function sharePanel() {
      const f = el('form', { class: 'share-form' },
        el('label', {}, 'Username', el('input', { name: 'username', placeholder: 'Their username', autocomplete: 'off', required: true, maxlength: 40 })),
        el('button', { class: 'btn primary', type: 'submit' }, 'Give view access'));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = f.username.value.trim();
        if (!name) return toast('Type a username', true);
        try {
          shares = await api(`/plans/${plan.id}/shares`, { method: 'POST', body: { username: name } });
          toast(`${name} can now view this plan`);
          drawBand();
          band.querySelector('.share-panel input')?.focus();
        } catch (err) { toast(err.message, true); }
      });
      return el('section', { class: 'share-panel', 'aria-label': 'Share this plan' },
        el('div', {},
          el('h3', {}, 'Share this plan'),
          el('p', { class: 'share-note' }, 'People you add can see this plan, its tasks and its progress. They can\'t change anything, and you can remove them at any time.'),
          f),
        el('div', {},
          el('h3', {}, 'Who can view'),
          shares.length
            ? el('ul', { class: 'share-list' }, shares.map((u) => el('li', {},
              el('span', { class: 'avatar small' }, u.username.slice(0, 1).toUpperCase()),
              el('span', { class: 'share-name' }, u.username, el('small', {}, 'Can view')),
              el('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Remove ${u.username}`, onclick: async () => {
                try {
                  await api(`/plans/${plan.id}/shares/${u.id}`, { method: 'DELETE' });
                  shares = shares.filter((x) => x.id !== u.id);
                  toast(`Removed ${u.username}'s access`);
                  drawBand();
                } catch (err) { toast(err.message, true); }
              } }, 'Remove'))))
            : el('p', { class: 'share-note' }, 'Only you can see this plan right now.')));
    }

    async function leavePlan() {
      if (!(await ask('Remove this plan from your list?', `You will no longer see "${plan.name}". ${plan.owner} can share it with you again.`, 'Remove'))) return;
      try { await api(`/shared/${plan.id}`, { method: 'DELETE' }); toast('Removed from your list'); location.hash = '#plans'; } catch (err) { toast(err.message, true); }
    }

    async function deletePlan() {
      if (!(await ask('Delete this plan?', `"${plan.name}" and its ${plural(plan.tasks.length, 'task')} will be deleted. This can't be undone.`, 'Delete plan'))) return;
      try { await api(`/plans/${plan.id}`, { method: 'DELETE' }); toast('Plan deleted'); location.hash = '#plans'; } catch (err) { toast(err.message, true); }
    }

    // --- add / edit task form
    const formTitle = el('h2', {}, 'Add a task');
    const submitBtn = el('button', { class: 'btn primary', type: 'submit' }, 'Add task');
    const cancelBtn = el('button', { class: 'btn ghost hidden', type: 'button' }, 'Cancel');
    const form = el('form', { class: 'task-form' },
      el('label', {}, 'Task', el('input', { name: 'title', placeholder: 'Pull-ups', required: true, maxlength: 150 })),
      el('label', {}, 'Target (optional)', el('input', { name: 'target', placeholder: '100 reps', maxlength: 100 })),
      el('label', {}, 'Target date', el('input', { name: 'due_date', type: 'date', required: true })),
      el('div', { class: 'btns' }, submitBtn, cancelBtn));
    const resetForm = () => {
      editingId = null; form.reset(); form.due_date.value = today();
      formTitle.textContent = 'Add a task'; submitBtn.textContent = 'Add task'; cancelBtn.classList.add('hidden');
    };
    cancelBtn.addEventListener('click', resetForm);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.title.value.trim()) return toast('Name the task first', true);
      if (!form.due_date.value) return toast('Pick a target date', true);
      const body = { title: form.title.value, target: form.target.value, due_date: form.due_date.value };
      try {
        if (editingId) { await updateTask(editingId, body, false); toast('Task saved'); }
        else {
          const task = await api(`/plans/${plan.id}/tasks`, { method: 'POST', body });
          plan.tasks = [...plan.tasks, task].sort(sortTasks);
          toast('Task added');
          redraw();
        }
        resetForm();
        form.title.focus();
      } catch (err) { toast(err.message, true); }
    });
    function startEdit(t) {
      editingId = t.id;
      form.title.value = t.title; form.target.value = t.target; form.due_date.value = t.due_date;
      formTitle.textContent = 'Edit task'; submitBtn.textContent = 'Save task'; cancelBtn.classList.remove('hidden');
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      form.title.focus();
    }

    async function updateTask(id, body, announce = true) {
      try {
        const updated = await api(`/tasks/${id}`, { method: 'PATCH', body });
        plan.tasks = plan.tasks.map((t) => (t.id === id ? updated : t)).sort(sortTasks);
        if (announce && body.status === 'completed') toast(`Done: ${timeliness(updated).label.toLowerCase()}`);
        else if (announce && body.status) toast(`Moved to ${STATUS[body.status].toLowerCase()}`);
        redraw();
      } catch (err) { toast(err.message, true); redraw(); }
    }
    async function deleteTask(t) {
      if (!(await ask('Delete this task?', `"${t.title}" will be removed from ${plan.name}.`, 'Delete task'))) return;
      try {
        await api(`/tasks/${t.id}`, { method: 'DELETE' });
        plan.tasks = plan.tasks.filter((x) => x.id !== t.id);
        if (editingId === t.id) resetForm();
        toast('Task deleted');
        redraw();
      } catch (err) { toast(err.message, true); }
    }

    // --- toolbar
    const views = [['list', 'List'], ['board', 'Board'], ['timeline', 'Timeline']];
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'View' }, views.map(([k, label]) =>
      el('button', { type: 'button', 'aria-pressed': String(view === k), onclick: () => { view = k; try { localStorage.setItem('pt-view', k); } catch { /* ignore */ } redraw(); } }, label)));
    const filters = [['all', 'All'], ['not_started', 'Not started'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['overdue', 'Overdue']];
    const chips = el('div', { class: 'filters', role: 'group', 'aria-label': 'Filter tasks' }, filters.map(([k, label]) =>
      el('button', { class: 'chip', type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; redraw(); } }, label)));
    const search = el('input', { type: 'search', placeholder: 'Search tasks', 'aria-label': 'Search tasks', oninput: (e) => { query = e.target.value.trim().toLowerCase(); redraw(); } });

    function visible() {
      return plan.tasks.filter((t) => {
        if (query && !(`${t.title} ${t.target}`.toLowerCase().includes(query))) return false;
        if (filter === 'all') return true;
        if (filter === 'overdue') return timeliness(t).key === 'overdue';
        return t.status === filter;
      });
    }

    function statusSelect(t, extra = '') {
      const sel = el('select', { class: `${extra} b-${t.status}`, 'aria-label': `Status of ${t.title}`, onchange: (e) => updateTask(t.id, { status: e.target.value }) },
        Object.entries(STATUS).map(([v, label]) => { const o = el('option', { value: v }, label); if (v === t.status) o.selected = true; return o; }));
      return sel;
    }

    // --- views
    function listView(tasks) {
      const head = el('div', { class: 'trow head' }, el('span', {}, 'Task'), el('span', { class: 'c-target' }, 'Target'), el('span', { class: 'c-date' }, 'Target date'), el('span', {}, 'Status'), el('span', { class: 'c-check' }, 'Pace'), el('span', { class: 'sr' }, 'Actions'));
      return el('div', { class: 'panel tlist', style: { padding: '6px 0' } }, head, tasks.map((t) => {
        const tl = timeliness(t);
        const when = t.status === 'completed' ? `Finished ${fmt(localDay(t.completed_at))}` : t.status === 'in_progress' && t.started_at ? `Started ${fmt(localDay(t.started_at))}` : '';
        return el('div', { class: 'trow' + (t.status === 'completed' ? ' is-done' : '') },
          el('span', { class: 'c-title' }, el('span', { class: 'title' }, t.title), when ? el('span', { class: 'sub' }, when) : null),
          el('span', { class: 'c-target' }, t.target || el('span', { class: 'muted' }, '–')),
          el('span', { class: 'c-date num' }, fmt(t.due_date, { day: 'numeric', month: 'short', year: 'numeric' })),
          el('span', { class: 'c-status' }, viewer ? badge(t.status, STATUS[t.status]) : statusSelect(t, 'status-select')),
          el('span', { class: 'c-check' }, badge(tl.key, tl.label)),
          viewer ? el('span', { class: 'row-actions' }) : el('span', { class: 'row-actions' },
            el('button', { class: 'mini-btn', type: 'button', title: 'Edit task', 'aria-label': `Edit ${t.title}`, onclick: () => startEdit(t) }, icon(I.edit)),
            el('button', { class: 'mini-btn del', type: 'button', title: 'Delete task', 'aria-label': `Delete ${t.title}`, onclick: () => deleteTask(t) }, icon(I.trash))));
      }));
    }

    function boardView(tasks) {
      const cols = [['not_started', 'var(--idle)'], ['in_progress', 'var(--prog)'], ['completed', 'var(--early)']];
      return el('div', { class: 'board' }, cols.map(([status, c]) => {
        const items = tasks.filter((t) => t.status === status);
        const col = el('section', { class: 'col', 'aria-label': STATUS[status] },
          el('div', { class: 'col-head' }, el('h3', {}, el('i', { class: 'dot', '--c': c }), STATUS[status]), el('span', { class: 'muted num' }, String(items.length))),
          el('div', { class: 'cards' }, items.length ? items.map((t) => {
            const tl = timeliness(t);
            const card = el('article', { class: 'card' + (viewer ? ' readonly' : ''), draggable: viewer ? null : 'true', '--c': c },
              el('div', { class: 'title' }, t.title),
              t.target ? el('div', { class: 'target' }, t.target) : null,
              el('div', { class: 'meta' }, el('span', { class: 'muted num', style: { fontSize: '13px' } }, `Target ${fmt(t.due_date)}`), badge(tl.key, tl.label)),
              viewer ? null : statusSelect(t));
            if (viewer) return card;
            card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(t.id)); e.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging'); });
            card.addEventListener('dragend', () => card.classList.remove('dragging'));
            card.addEventListener('dblclick', () => startEdit(t));
            return card;
          }) : el('p', { class: 'drop-hint' }, viewer ? 'No tasks' : 'Drag a task here')));
        if (viewer) return col;
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
        col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
        col.addEventListener('drop', (e) => {
          e.preventDefault(); col.classList.remove('over');
          const id = Number(e.dataTransfer.getData('text/plain'));
          const t = plan.tasks.find((x) => x.id === id);
          if (t && t.status !== status) updateTask(id, { status });
        });
        return col;
      }));
    }

    function timelineView(tasks) {
      const now = today();
      const dates = [now];
      for (const t of tasks) {
        dates.push(t.due_date, localDay(t.created_at) || t.due_date);
        if (t.started_at) dates.push(localDay(t.started_at));
        if (t.completed_at) dates.push(localDay(t.completed_at));
      }
      dates.sort();
      const lo = dayNum(addDays(dates[0], -2)), hi = Math.max(dayNum(addDays(dates[dates.length - 1], 2)), lo + 7);
      const pos = (s) => ((dayNum(s) - lo) / (hi - lo)) * 100;
      const span = hi - lo, steps = 6;
      const ticks = Array.from({ length: steps + 1 }, (_, i) => {
        const d = new Date((lo + Math.round((span * i) / steps)) * 864e5); // UTC day → label
        const s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
        return el('span', { style: { left: pos(s) + '%' } }, fmt(s));
      });
      return el('div', { class: 'panel timeline' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'Pace timeline'), legend()),
        el('div', { class: 'tl-grid' },
          el('span'), el('div', { class: 'tl-axis', 'aria-hidden': 'true' }, ticks.slice(1, -1)),
          tasks.map((t, i) => [
            i ? el('div', { class: 'row-line' }) : null,
            el('div', { class: 'tl-label', title: t.title }, t.title, el('small', {}, t.target || STATUS[t.status])),
            track(t, pos, { showNote: true }),
          ])));
    }

    function redraw() {
      drawBand();
      seg.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(views[i][0] === view)));
      chips.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(filters[i][0] === filter)));
      const tasks = visible();
      let body;
      if (!plan.tasks.length) body = el('div', { class: 'panel empty-hero' }, el('h2', {}, 'No tasks yet'), el('p', { class: 'muted' }, viewer ? `${plan.owner} hasn't added any tasks to this plan yet.` : 'Add your first task above, with a target date you want to hit.'));
      else if (!tasks.length) body = el('div', { class: 'panel empty-hero' }, el('h2', {}, 'No matching tasks'), el('p', { class: 'muted' }, 'Try another filter or clear the search.'));
      else body = view === 'board' ? boardView(tasks) : view === 'timeline' ? timelineView(tasks) : listView(tasks);
      content.replaceChildren(body);
    }

    app.replaceChildren(band, el('div', { class: viewer ? 'page viewer' : 'page' },
      viewer ? null : el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, formTitle), form),
      el('div', { class: 'toolbar' }, seg, el('div', { class: 'filters' }, chips, el('div', { class: 'search' }, icon(I.search), search))),
      content));
    resetForm();
    redraw();
  }

  // ---------- chrome ----------
  $('#logoutBtn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    currentUser = null;
    location.hash = '#login';
    router();
  });
  $('#themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('pt-theme', root.dataset.theme); } catch { /* ignore */ }
  });

  router();
})();
