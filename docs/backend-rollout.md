# Backend rollout

Before deploying this branch, back up the current database and workspace files. Free Render storage is ephemeral. Move account data to persistent storage before using it for production. Changing hosts alone does not migrate accounts, uploads or vector indexes.

Set JWT_SECRET in the backend secret manager to an independently generated random value of at least 32 characters. Generate one with Python secrets.token_urlsafe(48) in a private environment. Never set it in Vite. Startup fails without it. Rotation signs out existing users.

New signup creates a new workspace. Codes are normalized to uppercase. Existing workspace members can log in. Public enrollment into existing workspaces and unverified password recovery are disabled. Review existing memberships before rollout. Check old workspace codes against the allowed characters (ASCII letters, digits, underscores and hyphens, starting with a letter or digit, 64 characters maximum). Plan verified invitations and single-use email recovery before reopening those flows.

Smoke test with a disposable workspace. Verify signup, login, /auth/me, a small TXT upload, and /ask. The first AI request now loads its own dependencies. Compare cold and warm latency separately. Set upstream request limits as well as the application upload limits. Configure gateway throttling for authentication before public rollout.

Test with Python 3.12 using the lightweight dependency list in .github/workflows/ci.yml and the commands in evals/README.md. The API tests use isolated SQLite. No Docker or model download is required for the auth suite.
