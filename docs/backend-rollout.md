# Backend rollout

## Neon PostgreSQL

Install backend/requirements.txt and set DATABASE_URL in the backend secret manager
to the pooled PostgreSQL URL from Neon. Keep the entire query string, including
sslmode and channel_binding. For local development use backend/.env. Never put
the URL in Vite. An absent DATABASE_URL selects local SQLite, so verify the
secret is set on every deployed worker before accepting traffic.

Start one API instance first to create missing tables. The role needs schema
creation privileges for this step. Restart and verify a test workspace can
still log in. Existing SQLite rows need a separate export and import before
cutover. Check row counts and reset PostgreSQL ID sequences after importing.

With PostgreSQL, startup enables the vector extension and creates nexus_documents
and nexus_chunks. If the runtime role lacks extension privileges, an administrator
can run `CREATE EXTENSION IF NOT EXISTS vector;` on the target database first.
Each document stores its metadata and graph entities as JSONB. NetworkX reconstructs
the graph from those entities. Exact cosine search uses 384-dimensional MiniLM
embeddings in pgvector. The PostgreSQL path uses quantized MiniLM on one CPU
thread and processes a single sequence at a time. First use downloads and
verifies the pinned model and tokenizer from Hugging Face. To warm the cache
at build time run `python compact_embeddings.py` from backend with the same
home directory as the runtime. No user documents are sent to the model host.

On a small Render instance use a single Uvicorn worker. Concurrent legacy uploads
to the same worker receive 429 while the current batch finishes. Temporary
vector batches use local scratch space until the PostgreSQL transaction ends.
Linux logs show process lifetime peak RSS at upload stages. Compare these
with Render instance metrics, which include other workers and processes.
Reindex existing documents if consistent quantization across old and new
vectors is required. The dimensions remain 384.

There is no automatic import of old Chroma files. For existing private bucket
objects with the same workspace ID and code, call the authenticated
`POST /documents/{filename}/reindex` for each known name. Otherwise re-upload
originals through the workspace UI. Check the catalog, graph and a question
before and after a restart. A partial status means entity extraction needs a retry.

CI runs the auth tests against an empty PostgreSQL service. Only set
TEST_POSTGRES_URL for disposable databases because the tests write records.

## Optional private document mirror

Set NEON_STORAGE_BUCKET to the private bucket name (nexus-documents) and
configure AWS_ENDPOINT_URL_S3, AWS_REGION, AWS_ACCESS_KEY_ID and
AWS_SECRET_ACCESS_KEY from the same Neon branch in backend secrets.
Use a dedicated storage credential. Leave NEON_STORAGE_BUCKET unset to
disable mirroring. New uploads and deletions mirror original files only.
Enable this mirror on ephemeral hosts to retain originals for downloads and rebuilds.
Older files require backfill. A failed batch or indexing failure may leave
remote copies, so reconcile the bucket after failures before retrying.

Download, reindex and delete recover missing local files by exact name from
the authenticated industry's prefix. On Linux the volume must support hard
links. PostgreSQL catalog reads work without a local copy.

Only for SQLite mode, mount persistent storage at the repository data directory for files, graph
and indexes. For a separate Chroma volume set NEXUS_VECTOR_ROOT to its
absolute mount path. Stop writes and copy each existing processed/<code>/chroma_db
to <mount>/<code>/chroma_db before switching. Use a single writer.

Before deploying this branch, back up the current database and workspace files. Free Render storage is ephemeral. Move account data to persistent storage before using it for production. Changing hosts alone does not migrate accounts, uploads or vector indexes.

Set JWT_SECRET in the backend secret manager to an independently generated random value of at least 32 characters. Generate one with Python secrets.token_urlsafe(48) in a private environment. Never set it in Vite. Startup fails without it. Rotation signs out existing users.

New signup creates a new workspace. Codes are normalized to uppercase. Existing workspace members can log in. Public enrollment into existing workspaces and unverified password recovery are disabled. Review existing memberships before rollout. Check old workspace codes against the allowed characters (ASCII letters, digits, underscores and hyphens, starting with a letter or digit, 64 characters maximum). Keep public enrollment closed until verified invitations are ready.

Smoke test with a disposable workspace. Verify signup, login, /auth/me, a small TXT upload, and /ask. The first AI request now loads its own dependencies. Compare cold and warm latency separately. Set upstream request limits as well as the application upload limits. Configure gateway throttling for authentication before public rollout.

Test with Python 3.12 using the lightweight dependency list in .github/workflows/ci.yml and the commands in evals/README.md. The API tests use isolated SQLite. No Docker or model download is required for the auth suite.

## Sessions and limits

Roll out API and UI together. Existing tokens are invalidated on upgrade. The API creates login_sessions at startup and requires the same persistent database and JWT_SECRET on every replica. Sessions expire after eight hours. Successful POST /auth/logout revokes only the current session. If logout fails, the UI warns the user to retry. Password reset revokes all sessions for that user.

### Vercel frontend and Render API

1. On Render set FRONTEND_ORIGIN and RECOVERY_ORIGIN to https://industrial-knowledge-brain.vercel.app for the existing deployment. Use the exact HTTPS frontend origin without a path. Keep JWT_SECRET and DATABASE_URL on Render only.
2. Use frontend as the Vercel project root. The production build uses /api. The first rewrite in frontend/vercel.json forwards it to https://industrial-nexsus.onrender.com before the SPA fallback. Verify ownership of the configured destination before deployment. Change it when switching backends. VITE_API_BASE applies to local development only.
3. Preserve Origin, Cookie, X-Nexus-Request and Set-Cookie through the proxy. Disable caching and redact credentials and request bodies in proxy logs. Writes including login require the exact frontend Origin and X-Nexus-Request set to 1. Legacy Authorization headers no longer authenticate.
4. On the production frontend verify a disposable login sets __Host-nexus with HttpOnly, Secure, SameSite=Strict, Path=/ and no Domain. Verify /api/auth/me after reload, file upload, streamed chat, logout and a subsequent 401. Check the proxy timeout and upload limits. Preview origins are intentionally excluded.
5. For local development use http://localhost:5173 and http://localhost:8000 with FRONTEND_ORIGIN=http://localhost:5173. Use a browser supporting Secure cookies on localhost. Never disable the Secure flag. Chat history persists in local storage, so use separate browser profiles on shared machines.

Per fixed minute, login allows 20 attempts per client IP and 8 per email, signup 5 per IP. Authenticated limits are 20 questions, 6 upload requests and 2 graph rebuilds per user. Successful calls count too. Clients should respect Retry-After on 429. Configure trusted proxy handling so request.client.host reflects the client. Do not trust arbitrary forwarding headers.

Without REDIS_URL, counters live in one process and reset on restart. Set a shared, dedicated REDIS_URL for multiple workers. Redis failures return 503 on throttled routes. Check connectivity before enabling it. Keep gateway limits for large uploads since request parsing precedes the handler.

### Backfill older PostgreSQL originals

Pause workspace writes and run from backend on the host with the original
data/raw_docs tree. Confirm DATABASE_URL and the private bucket belong to
the same environment. Replace PLANT with the uppercase workspace code.

    python backfill_storage.py PLANT
    python backfill_storage.py PLANT --apply

The first command checks remote presence and validates local files for
missing keys. Existing keys are skipped without comparing their contents.
The second uses conditional creation. If the provider rejects conditional
writes, investigate before retrying. Failures return exit code 1 after
processing the remaining records. Restore missing or mismatched files
from backup and rerun. Requires Python 3.12 or newer.


## Verified password recovery

Configure these variables only on the backend and restart it alongside the new UI.

- RESEND_API_KEY supplies the Resend sending credential.
- RECOVERY_FROM is an approved sender address on your verified domain.
- RECOVERY_ORIGIN is the exact HTTPS frontend origin, e.g. https://app.example.org.
  Allow it in API CORS and serve the SPA on direct requests to /auth.

The API creates password_resets on startup. Missing settings disable link requests
with HTTP 503. Disable email click tracking and exclude request bodies from logs.
The API accepts two requests per email and ten per IP per minute, plus fifteen
reset attempts per IP per minute. A 202 response acknowledges the request only.
Delivery runs in process without a durable queue. Monitor provider failures.

Before rollout use a test account to check inbox delivery, the latest 15-minute
link, password confirmation, the change notification and rejection of prior
sessions. Refreshing the reset page clears the in-memory token. Reopen the email
link if needed. A successful reset requires a fresh sign-in.

## Workspace invitations

New workspace creators receive the owner role. Existing workspaces retain
their roles. For a legacy workspace without an owner, independently verify
the intended owner and use the trusted backend shell with the same database
and working directory as the API. Substitute the exact code and member email.

    python assign_owner.py PLANT owner@example.org
    python assign_owner.py PLANT owner@example.org --apply

Deploy UI and API together. Startup creates workspace_invitations. Configure
the three recovery email settings above. With onboarding@resend.dev, test
with an unregistered recipient matching the Resend account email. Other
recipients require an approved sender domain. A successful send means the
provider accepted the request. Delivery is not guaranteed.

Owners open Invite members in the sidebar. Each link is scoped to one
workspace and email, valid for 24 hours and consumed on account creation.
Resending replaces the link. Revocation cancels pending access only.
Members sign in after acceptance. Existing accounts cannot move workspaces
or join a second workspace. Use the exact invited email including case.

## Background uploads

Deploy the API before switching web clients to POST /uploads. Startup creates
nexus_upload_jobs in the existing database. Keep one worker on small instances.
The worker stores one temporary binary per file until completion or failure.
Allow room for queued uploads and database WAL. The queue accepts 30 outstanding
files per workspace. A worker that stops mid-file leaves a five-minute lease,
after which the file can restart. Keep the API awake while jobs are running.

Check for HTTP 202, then GET /uploads with the same user. The list includes
active jobs and the past hour of results. Progress is weighted by processing
stage, with actual page and segment counts. Completed job metadata older than
one day is pruned on the next submission. The legacy POST /upload stays synchronous.
Before rolling back, drain the queue or restart the new worker to finish it.
