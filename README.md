# Progress Tracker

A small web app for tracking plans. Each user logs in, creates **plans** (for example "Exercise planner"), adds **tasks** with a target and a target date, and sets each task's status to **Not started**, **In progress** or **Completed**. The app compares the target date with the day the task was actually completed to show whether the user is keeping up.

**Repository:** https://github.com/Tao-Digital-India/ailabs_interns_tracker/tree/abhinav-progress-tracker (branch `abhinav-progress-tracker`)

**Live demo:** https://claude.ai/artifact/5yFmgU4AA5PmJC4arEmd82. This is the same frontend with an in-browser backend, so accounts and data stay in your browser. See *Live demo build* below.

## The interface

- **Home dashboard:** a one-line answer to "am I on track?", the next 7 days of due tasks, and *Up next* and *Needs attention* lists across all plans. Each plan has a progress ring and one small bar per task.
- **Plan page, three views:**
  - *List* is a sortable table with inline status menus.
  - *Board* has Not started, In progress and Completed columns. Drag cards between them to change status.
  - *Timeline* is the pace view. Each task is a lane showing its target date (orange mark), the day it was finished (dot) and how many days early (green) or late (red) that was.
- **Sharing (view only):** on your plan, click **Share** and enter someone's username. They see the plan under *Shared with you* on their home page, with all its tasks and progress, but can't change anything. Their attempts get "View only" errors from the server, not just hidden buttons. You can remove their access at any time, and they can remove a shared plan from their own list.
- Search, status filters, light and dark themes, and layouts that work on phones.

## Run it

Requires Node.js 22.13 or newer (it uses Node's built-in SQLite, so there is no native module to compile).

```bash
npm install
npm start
# open http://localhost:3000
```

On Windows you can also just double-click **`start.bat`**: it installs dependencies the first time, starts the server and opens your browser.

Use `npm run dev` to auto-restart on file changes. The SQLite database (`data.db`) is created on first run.

| Env var    | Default     | Purpose                                         |
|------------|-------------|-------------------------------------------------|
| `PORT`     | `3000`      | HTTP port                                       |
| `DB_PATH`  | `./data.db` | SQLite file location                            |
| `NODE_ENV` | –           | Set to `production` to mark the cookie `Secure` (needs HTTPS) and trust one proxy (Render, nginx) |
| `COOKIE_SECURE` | –      | `false` lets login work over plain `http://`, for example on an EC2 IP address before HTTPS is set up |

## Tests

```bash
npm test
```

There are 19 backend tests (`test/api.test.js`, using Node's built-in test runner, no extra packages). They start the real server against a temporary SQLite database and check:
- sign-up validation and duplicate usernames
- login, wrong passwords and logout
- creating plans and tasks, with date validation
- status changes, and that the server stamps the completion date so it can't be backdated
- that one user can't read or change another user's data
- sharing: view access by username, read-only for viewers (403 on any change), removing access, and leaving a shared plan
- that rows really land in SQLite, and that deleting a plan deletes its tasks

## Deploy

`render.yaml` deploys the app to [Render](https://render.com) as a Node web service: in Render choose **New → Blueprint** and pick this repository. It deploys the repository's default branch. Render can also deploy a public repository from its URL, with no GitHub connection. Note that the free plan's disk is temporary, so the SQLite data resets when the service restarts. Add a persistent disk (and set `DB_PATH` to a file on it) to keep the data.

## Live demo build

`node demo/build-demo.js` writes `dist/demo.html`, a single self-contained page that any static host can serve. It bundles the frontend with `demo/demo-backend.js`, which intercepts `fetch('/api/...')` and implements the same REST API in the browser, using localStorage. It's for demos only. The real app is `server.js`.

## How progress is measured

| Situation                          | Shown as                     |
|------------------------------------|------------------------------|
| Completed before the target date   | **Early by N days** (green)  |
| Completed on the target date       | **On time** (green)          |
| Completed after the target date    | **Late by N days** (red)     |
| Not completed, date has passed     | **Overdue by N days** (red)  |
| Not completed, due today           | **Due today** (amber)        |
| Not completed, date in the future  | **N days left** (gray)       |

Per plan the app shows completion %, the share of completed tasks done on time, late completions, overdue tasks, and an overall verdict: *On track*, *Slightly behind* or *Behind schedule*.

The completion date is recorded **by the server** at the moment a task is marked Completed, so it can't be backdated. Moving a task back out of Completed clears it. Date comparisons use the user's local calendar day.

## Architecture

```
server.js        Express app: auth, REST API, static files
db.js            SQLite schema (built-in node:sqlite)
public/
  index.html     Page shell + view templates
  app.js         Single-page frontend (hash routing, no framework)
  styles.css
demo/
  demo-backend.js  In-browser mock of the REST API (live demo only)
  build-demo.js    Bundles dist/demo.html
test/
  api.test.js    Backend tests (npm test)
start.bat        Windows: install + run + open browser
render.yaml      Render deploy blueprint
PROMPT_LOG.md    Prompts used to build this project
```

**Data model:** `users` → `plans` → `tasks`, plus `sessions` and `plan_shares` (who can view which plan). Deleting a plan deletes its tasks (cascading foreign keys).

**Security**
- Passwords hashed with bcrypt.
- Sessions use a random 256-bit token kept in the database and an `httpOnly`, `SameSite=Lax` cookie (7-day expiry). Logging out deletes the session row.
- Every plan and task query is filtered by the logged-in user, so one user cannot read or change another user's data (returns 404).
- All SQL is parameterized. The frontend renders user text with `textContent`, never `innerHTML`.
- Input validation and a simple rate limit on login and sign-up.

## API

All endpoints except register and login need the session cookie.

| Method | Path                       | Body                                          |
|--------|----------------------------|-----------------------------------------------|
| POST   | `/api/auth/register`       | `{ username, password }`                      |
| POST   | `/api/auth/login`          | `{ username, password }`                      |
| POST   | `/api/auth/logout`         | –                                             |
| GET    | `/api/auth/me`             | –                                             |
| GET    | `/api/plans`               | – (each plan includes its tasks in light form) |
| POST   | `/api/plans`               | `{ name, description? }`                      |
| GET    | `/api/plans/:id`           | – (plan plus all of its tasks; also allowed for viewers, with `access: "viewer"`) |
| GET    | `/api/plans/:id/shares`    | – (owner: who can view this plan)             |
| POST   | `/api/plans/:id/shares`    | `{ username }` (owner gives view access)      |
| DELETE | `/api/plans/:id/shares/:userId` | – (owner removes access)                 |
| GET    | `/api/shared`              | – (plans other people shared with you)        |
| DELETE | `/api/shared/:planId`      | – (remove a shared plan from your list)       |
| PATCH  | `/api/plans/:id`           | `{ name?, description? }`                     |
| DELETE | `/api/plans/:id`           | –                                             |
| POST   | `/api/plans/:id/tasks`     | `{ title, target?, due_date: "YYYY-MM-DD" }`  |
| PATCH  | `/api/tasks/:id`           | `{ title?, target?, due_date?, status? }`     |
| DELETE | `/api/tasks/:id`           | –                                             |

`status` is one of `not_started`, `in_progress`, `completed`.

## Possible next steps

- Numeric targets with partial progress (for example 60 of 100 pull-ups logged)
- Recurring tasks (daily or weekly habits)
- Password reset and email verification
- Swap SQLite for Postgres and add a persistent rate limiter for multi-instance deployment
