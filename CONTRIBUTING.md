# Contributing to MaverNote

Use GitHub Issues to report a bug or discuss a change. Include the affected feature, steps to reproduce, expected behavior, and what happened. Remove credentials and personal data from logs and screenshots.

## Develop locally

Use Node.js 22 and npm. For an end-to-end environment, follow the Docker setup in the [README](README.md).

For hot reload, put the local settings in `backend/.env`.

- `JWT_SECRET` generated as described in the README
- optionally `ADMIN_EMAIL` and `ADMIN_PASSWORD`; otherwise the first account you register becomes the administrator
- `COOKIE_SECURE=false` and `FRONTEND_URL=http://localhost:3000` for local HTTP

Leave `DATABASE_URL` and the `PG*` connection settings unset to use embedded PostgreSQL (PGlite). It runs in the backend process and saves data under `backend/local-data/postgres/` across restarts. Set `LOCAL_DATA_DIR` if you need a different storage location. Set `DATABASE_URL` to develop against a separate PostgreSQL server.

In one terminal, run the API on port 4000.

```sh
cd backend
npm ci
npm run dev
```

In another terminal, run the frontend on port 3000. The frontend forwards API requests and WebSocket connections to the backend on port 4000 by default.

```sh
cd frontend
npm ci
npm run dev
```

## Submit a pull request

Fork the repository, create a branch, and keep your pull request focused on one change. Describe any user-facing behavior or setup changes and list the checks you ran.

For frontend changes, run these checks from `frontend/`.

```sh
npx tsc --noEmit
npm run lint
npm run build
```

For backend changes, run `node --check` on each changed JavaScript file and verify the affected flow against a local database.

Contributions are distributed under the project's [MIT License](LICENSE).
