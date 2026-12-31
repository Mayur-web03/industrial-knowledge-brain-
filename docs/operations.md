# Operations workspace

The API creates operations_journal alongside the existing account tables on startup. Back up the database before release and use persistent storage. The same database and source library must be available to all workers. Changes on the feature branch do not deploy themselves.

## Maintenance

Select an equipment record and metric. Record the observation date in UTC, the measurement and an upper review limit from the team's approved documentation. Use consistent units and measurement points. Each entry is retained. For each metric, the most recently entered reading for a date supersedes earlier entries for that date in the chart.

After three distinct dates, the chart fits a straight line to at most twelve readings, using elapsed days. It projects a crossing of the latest limit only within the observed span or 30 days, whichever is shorter. Weak fits (R² below 0.60), stale history and elapsed projections require additional observations. These are planning heuristics. There is no trained failure model, sensor integration or automatic equipment control.

## Investigations and lessons

Open Root cause analysis, select equipment, describe the issue and optionally include the last logged reading. The normal Groq and vector index configuration is required. Only files linked to that equipment are eligible. An answer with retrieved sources is stored as an AI draft, including source names, short excerpts and page references. Retrieving a file does not guarantee every claim is supported.

Review the underlying records before saving a lesson. The saved finding and action are supplied by the reviewer. Author IDs record who submitted the entry. This is self-attestation by an authenticated workspace member, without a separate approver role. Related lessons are ranked by matching asset and words from the observation.

## Compliance center

Three checks per equipment record cover procedure links, service or inspection records, and indexing completeness. Document categories are inferred from titles or text. Reviewers record owner, due date, status, notes and linked evidence. Assignments are labels and do not send notifications. Review history is append-only through the API. The JSON export includes all checks and review events regardless of filters. These are internal documentation checks, not regulatory certification.

The journal retains historical content even when a source document is removed. Apply the organization's retention and access policies to the database and its backups. A changed upload timestamp marks a reference as stale.
