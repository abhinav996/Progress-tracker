# Prompt log

This project was built with Claude (Anthropic) acting as a senior software engineer. Below are the prompts given, word for word, and a summary of what was built in response to each.

**Date:** 4 December 2026
**Model:** Claude Opus 5.5

---

## Prompt 1: build the app

> Act as you are a senior software engineer and task is to make a simple web app .
>
> web app is about a progress tracker where user can login. and user can make different plan and track its progress for each plan. and in each plan when he make he insert some task he need to achieve along with dates and with three option not started, in progress and completed which user set himself.
>
> for example suppose user a added a exercise planner like pull ups - 100, push up 100, 30 km walk and whenever he achieve it he mark it as done. setting date which he set and day he set it as completed can be act as if he progressed or not.

### What was built

- **Stack choice:** Node.js + Express backend, SQLite database, plain JavaScript single-page frontend with no framework. The goal was a small, readable app with few dependencies.
- **Login:** sign-up and login with bcrypt-hashed passwords. Sessions use random tokens stored in the database and an `httpOnly` cookie. Sign-in attempts are rate limited.
- **Data model:** users → plans → tasks. Each task has a title, an optional target ("100 reps", "30 km"), a target date and a status (`not_started`, `in_progress`, `completed`).
- **Progress logic (the core requirement):** when a task is marked Completed, the server records the date. The app compares it with the target date and shows *Early by N days*, *On time* or *Late by N days*. Unfinished tasks show *N days left*, *Due today* or *Overdue by N days*. Each plan shows completion %, on-time rate, late and overdue counts, and an overall verdict (*On track*, *Slightly behind*, *Behind schedule*).
- **Design decision:** the completion date is set by the server, not typed by the user, so progress can't be backdated.
- **Security:** every plan and task query is filtered by the logged-in user, SQL is parameterized, and user text is rendered with `textContent` to prevent XSS.
- **Verification:** tested the API with curl (auth, ownership isolation, validation) and the UI in a headless browser using the exercise example from the prompt.

---

## Prompt 2: run locally and produce proof

> yep its good can i launch it on local host so i can check.
>
> second output needed as proof - GitHub repo + live URL + prompt log + 3–5 slide deck

### What was done

- **Localhost:** switched the database driver from `better-sqlite3` to Node's built-in `node:sqlite`, so `npm install` on Windows needs no C++ build tools. Added `start.bat` (double-click to install, start and open the browser). Copied the project to the user's `Documents\progress-tracker` folder.
- **Embedding fixes:** replaced `window.confirm` with an in-page dialog and changed routes to plain hashes (`#plans`, `#plan-3`), so the same frontend works inside sandboxed hosts.
- **Live URL:** built `dist/demo.html` (`node demo/build-demo.js`). It is the same frontend plus a small in-browser backend (`demo/demo-backend.js`) that implements the same REST API using browser storage, and it is published as a hosted page. Also added `render.yaml` so the full server can be deployed to Render from the GitHub repo.
- **Prompt log:** this file.
- **GitHub repo:** https://github.com/Tao-Digital-India/ailabs_interns_tracker/tree/abhinav-progress-tracker, on its own branch `abhinav-progress-tracker`, because the team shares one repository with a branch per project.
- **Slide deck:** a 5-slide overview covering the problem, features, how progress is measured, the architecture, and proof links.

---

## Follow-up prompts

> just tell about how u make it live

> so current live is not live?

> i once used github itself to host the site live. Is it same as render

> so what to share for live url. what u suggest

> bro pls introduce a real backend. is it required or this simple thing is enough?

> https://github.com/Tao-Digital-India/ailabs_interns_tracker — my github repo

> cant you push? also senior asked mw to create multiple branch for pushing as he can create only one repo

> how to link

> ok i will push manually till then complete this web app. use a simple database like sqlite something as it is a simple backend functionality

### What was done

- **Explained the live link:** the claude.ai link is a browser-only demo. GitHub Pages can host only static pages, while Render runs the real Node.js server. Recommended Render for the live URL, because login and saved progress are the core of the brief.
- **Repository:** the team shares one repository with a branch per project, so this project goes on its own branch, `abhinav-progress-tracker`. `render.yaml` deploys that branch, and the README, this log and the slides link to it.
- **Backend:** confirmed the app already has a real backend: Express with SQLite through Node's built-in `node:sqlite`, stored in a single `data.db` file.
- **Tests:** added 14 automated backend tests (`npm test`). They run the real server against a temporary SQLite database. All pass.

---

## Prompt: improve the interface

> hey can u pls make our site ui BETTER. this is my rival site ui

(Two screenshots of another team's "Learning Quest" tracker were attached.)

### What was done

- **Design direction:** gave the app its own identity rather than copying the other team's gradient and XP style. The idea is that the target date is a finish line: deep indigo, track-orange target markers, green for early and raspberry for late.
- **Home dashboard:** a sentence that says whether you are on pace, a 7-day strip of due tasks, *Up next* and *Needs attention* lists, and plan rows with progress rings.
- **Plan page:** List, Board (drag and drop between statuses) and Timeline views. The timeline shows target date versus completion day for every task.
- Search, filters, dark mode, a split-screen login page and phone layouts.
- **Backend:** one small change, so the plans list now includes task titles for the dashboard. All 14 tests still pass.
- Updated the live demo build and the slide screenshots.

---

## Prompt: view access for other users

> ok just add one more functionality where user has the power to give view access to other user so he/she can see progress of other.
>
> can it be hosted using github pages without render.

### What was done

- **Database:** new `plan_shares` table recording which users can view which plan. It is deleted automatically with the plan or the user.
- **API:** the owner can list, add (by username) and remove viewers. Viewers get `/api/shared` and read access to the plan. Every change a viewer attempts is refused by the server with 403 "View only".
- **Interface:** a **Share** panel on your own plans, a *Shared with you* section on the home page, and view-only plan pages with no edit controls, no add-task form and no dragging. Viewers can remove a shared plan from their list.
- **Tests:** 5 new backend tests, 19 in total, all passing. Also tested in a browser with two users: share, view-only checks, then removal.
- **GitHub Pages:** answered that GitHub Pages serves only static files, so it can't run the Node.js server or SQLite database. Sharing needs a server that both users reach, so the real app still needs a host such as Render.
