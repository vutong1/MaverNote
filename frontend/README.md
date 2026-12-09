# MaverNote web app

This is the Next.js frontend for MaverNote, a self-hosted, ADHD-friendly AI Workspace and LifeOS. The public homepage shows how AI tools, Focus Mode and the planning apps work together.

## Development

Use Node.js 22. Start the Express API before running the web app. [Follow the backend setup](../README.md#run-locally-with-nodejs).

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The frontend proxies API and WebSocket requests to `http://127.0.0.1:4000` by default.

| Location | Purpose |
| --- | --- |
| [`src/app/page.tsx`](src/app/page.tsx) | Public landing page |
| [`src/app/landing.css`](src/app/landing.css) | Landing page styles and shared authentication theme |
| [`src/app/layout.tsx`](src/app/layout.tsx) | Root document metadata and app providers |
| [`public/landing/`](public/landing/) | Optimized images from the app’s [screenshots](../docs/screenshots) |

Use `npm run build` to check the production build. The repository includes a Docker Compose setup for the full stack. [Run with Docker](../README.md#run-locally-with-docker).
