# Industrial Nexus frontend

React 18, TypeScript and Vite. Use Node 24 with npm, matching CI.

## Local development

Run `npm ci` followed by `npm run dev`. Open http://localhost:5173.
The local API defaults to http://localhost:8000. Use `VITE_API_BASE` only
for development. Production calls the same-origin `/api` rewrite in
`vercel.json`. See [deployment notes](../docs/backend-rollout.md) for cookie settings.

## Verification

- `npm run typecheck` checks application code, tests and configuration in strict mode.
- `npm test` runs the TypeScript tests with Node's built-in runner.
- `npm run build` checks types and generates the production bundle in `dist/`.
- `npm run lint` runs ESLint with TypeScript and React rules.

The app starts in `src/main.tsx`. Shared API and component types live in
`src/types.ts`. Keep Node test imports explicit with the `.ts` extension.
