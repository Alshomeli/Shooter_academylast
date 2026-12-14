# Safe selective release process — production remains paused

This PR contains no deployment command, production credential or database mutation.
The existing deploy.yml remains unchanged and intentionally fails closed.

## Administrative setup (required before relying on approvals)
Repository Settings > Environments > production-release-review:
- Require an authorized administrative reviewer; prevent self-review and bypass where supported.
- Restrict environment to main. Do not add any secrets to this review environment.
- If plan or repository settings do not support these protections, retain the freeze.
The environment name in YAML alone does not enforce approval. Verify settings independently.

## Preparation
1. Identify the exact deployed baseline for each selected function using recorded deployment evidence and source hashes. A Git SHA alone is not proof of deployed contents.
2. Identify the candidate full SHA. Run Safe release planning manually on main with the exact comma-separated changed function names. Non-function changes, shared dependencies, new/deleted function directories and mixed changes require separate review; the plan fails closed. The MCP and gateway are treated as a pair.
3. Review the artifact with baseline and candidate tree hashes and the exact changed paths. Local tests must pass. Run the authenticated Shooter test integration against the identical candidate, with isolated credentials and verified test deployment fingerprints. Record run IDs, expected role scopes and actual results. No production sessions may be used.
4. An administrator reviews the evidence, rollback compatibility and exact selected services. The workflow review job only records review; it cannot deploy. Do not interpret it as release authorization.
5. A separate future PR must enable a controlled release executor, only after the above evidence is available and explicitly approved. Keep existing production pause active until then.

## Rollback preparation
- Record per-function deployed source bundle, dependencies, runtime/JWT configuration, version and hash before any release. Store securely without keys or user data.
- Validate that the baseline commit really reproduces deployed source for each function. If different functions were deployed from different commits, stop and prepare individual baselines.
- Rehearse restoration of the exact baseline bundle to Shooter test, then rerun role, Telegram and MCP smoke checks.
- Define rollback triggers: failed auth, unexpected data access, failed MCP discovery, failed Telegram response, new sustained server errors or failed smoke checks.
- If triggered in a future authorized production release: stop remaining functions, obtain explicit rollback approval, restore only affected function bundles and their verified JWT settings; recheck health and role scopes. No database rollback or migration is included.
- Keep incident log, before/after hashes, release and rollback run IDs, approval identity and verification evidence.

## Current limitations
The plan artifact is not a deployable release. Staging integration, actual environment protection setup, source equivalence and rollback rehearsal remain mandatory and have not been established by this workflow. No automatic production rollback or deployment is enabled.
