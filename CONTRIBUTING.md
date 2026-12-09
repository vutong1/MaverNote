# Contributing to MaverNote

Use GitHub Issues to report a bug or discuss a change. Include the affected feature, steps to reproduce, expected behavior, and what happened. Remove credentials and personal data from logs and screenshots.

## Develop locally

Use Node.js 22 and npm. For an end-to-end environment, follow the Docker setup in the [README](README.md).

For hot reload, create an empty database on a local PostgreSQL server. Put the database URL and local settings in `backend/.env`.

- `DATABASE_URL` pointing to your local database
- `JWT_SECRET` generated as described in the README
- optionally `ADMIN_EMAIL` and `ADMIN_PASSWORD`; otherwise the first account you register becomes the administrator
- `COOKIE_SECURE=false` and `FRONTEND_URL=http://localhost:3000` for local HTTP

In one terminal, run the API on port 4000.

```sh
cd backend
npm ci
npm run dev
```

In another terminal, run the frontend on port 3000. The frontend forwards API requests to the backend on port 4000 by default.

```sh
cd frontend
npm ci
npm run dev
```

Use the Docker setup when testing WebSocket features such as live document collaboration.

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
