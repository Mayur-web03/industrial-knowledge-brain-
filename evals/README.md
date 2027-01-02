# Testing Industrial Nexus

Run from the repository root with Python 3.12 in a test environment.

```sh
python -m pip install pypdf==7.4.2 redis==5.2.1 fastapi sqlalchemy python-jose passlib bcrypt==4.0.1 email-validator httpx python-dotenv python-multipart
python -m unittest discover -s evals -v
python evals/run.py
python evals/run.py --rerank
```

The offline check verifies the reference facts in the six IND0001 PDFs and ranks files by token overlap. Recall@3 measures the fraction of expected files retrieved per question. MRR@3 rewards earlier first hits. Of 30 cases, 27 have expected sources and three check refusal language in live mode. Hit@1 counts questions with a relevant report first. Complete evidence@3 requires all reference reports among the first three.

The rerank command uses the production ranking function on all six full reports with identical vector similarity. This isolates term weighting, identifier normalization and filename matches. The test does not measure embedding recall, chunk selection on real vectors, or answer accuracy. Retain a separate held-out set before making production quality claims. CI stores scores for 14 days.

For a live evaluation, index the six samples in an isolated test workspace, start the API on 127.0.0.1 port 8000, and supply its disposable local test session cookie value (__Host-nexus) through NEXUS_TOKEN. Run `python evals/run.py --live`. This calls the configured model provider and may incur charges. Keep tokens out of version control. Fact matches and refusal phrases are heuristics. Review for incorrect attribution, contradictions and unsupported claims manually.

## Optional Redis

Run `docker compose up -d --wait redis` for local development. Set REDIS_URL to `redis://127.0.0.1:6379/0` in the backend environment before startup to cache equipment flags for up to five minutes. Graph modification time and size changes invalidate the key. Leave REDIS_URL unset for direct calculation.

For the real Redis test, set TEST_REDIS_URL to `redis://127.0.0.1:6379/15` pointing to an isolated test database and rerun the unit suite. CI runs this separately against a fresh service. Stop the local service with `docker compose down`.
