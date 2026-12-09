# Contributing to MaverNote

Thanks for helping build MaverNote. Everyone who takes part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Find something to work on

- Issues labeled [`good first issue`](https://github.com/vutong1/MaverNote/labels/good%20first%20issue) are a good place to start. Issues labeled [`help wanted`](https://github.com/vutong1/MaverNote/labels/help%20wanted) need someone to pick them up.
- Comment on an issue before you start, so two people don't work on the same thing.
- See the [roadmap](ROADMAP.md) for where the project is heading, and use [Discussions](https://github.com/vutong1/MaverNote/discussions) for questions and ideas.

## Report a bug or suggest a change

Open an issue with the bug report or feature request template. For a bug, include the affected feature, steps to reproduce, expected behavior, and what happened. Remove credentials and personal data from logs and screenshots.

Report security vulnerabilities privately, as described in the [security policy](SECURITY.md).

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

For backend changes, run `npm test` from `backend/`, run `node --check` on each changed JavaScript file, and verify the affected flow against a local database.

Contributions are distributed under the project's [MIT License](LICENSE).

## Releases

Maintainers publish releases as described in [RELEASING.md](RELEASING.md). Label your pull request `bug`, `enhancement`, `security` or `documentation` so it lands in the right section of the release notes, and add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for a user-facing change.
