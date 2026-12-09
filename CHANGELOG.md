# Changelog

Notable changes to MaverNote are listed here. Each release on the [releases page](https://github.com/vutong1/MaverNote/releases) also includes the full list of merged pull requests.

The project follows [Semantic Versioning](https://semver.org/). See [RELEASING.md](RELEASING.md) for how releases are made.

## [Unreleased]

## [1.0.0] - 2026-12-09

The first public, open-source release of MaverNote under the MIT License.

### Features

- AI Workspace with notes, collaborative documents edited in real time, a task grid, Kanban boards and a calendar.
- ADHD-friendly tools: ADHD Mode groups overdue, today's and upcoming tasks, and Focus Mode gives a short daily checklist, a visible next task and near-term and long-term goals.
- LifeOS areas for checklists, Study, Manifest, Life Calendar, Finance, Assets and Relationships.
- AI agents that work with Anthropic Claude or OpenAI, using keys saved encrypted in the database or set in the environment.
- Deadline reminders by email and Telegram, and outgoing webhooks.

### Self-hosting

- Run with Docker Compose, or with Node.js and an embedded PostgreSQL database (PGlite) that saves data locally when `DATABASE_URL` is not set.
- The first account registered on a new server becomes its administrator. Later accounts wait for approval, or are approved by email confirmation when email delivery is configured.
- New installations are seeded with demo content only.

### Security

- `JWT_SECRET` is required, as is `POSTGRES_PASSWORD` under Docker Compose, and publicly known default secrets are refused at startup.
- Webhook requests check the resolved address on connect, which blocks requests to private networks, including through DNS rebinding.
- Markdown pasted into the editor is sanitized.
- Vulnerable dependencies were patched and container builds use locked dependencies.

[Unreleased]: https://github.com/vutong1/MaverNote/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/vutong1/MaverNote/releases/tag/v1.0.0
