# Collab Board

A full-stack collaborative project management tool inspired by Trello and Asana.

## Features

- Email/password authentication with signed session tokens.
- Group projects with owners and members.
- Project boards with Backlog, In Progress, Review, and Done columns.
- Task cards with assignees, priority, due dates, descriptions, and stage updates.
- Task comments for team communication.
- In-app notifications for assignments, comments, and project invitations.
- Real-time board updates through WebSockets.
- File-backed JSON persistence, so no external database is required.

## Run

```powershell
cd C:\Users\parij\Documents\Codex\2026-06-01\ask-3-project-management-tool-build\outputs\project-management-tool
npm.cmd start
```

Open [http://localhost:3000](http://localhost:3000).

Demo accounts:

- `avery@example.com` / `password123`
- `maya@example.com` / `password123`

## Useful Commands

```powershell
npm.cmd start
npm.cmd run seed
```

`npm.cmd run seed` resets `data/db.json` to demo data.

## Structure

- `server.js` contains the Node HTTP API, auth, persistence, static file server, and WebSocket server.
- `public/index.html` is the app shell.
- `public/styles.css` contains the responsive interface styling.
- `public/app.js` contains the frontend state, API calls, modals, board rendering, and WebSocket subscription logic.
