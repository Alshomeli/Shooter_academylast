# Studio video: server verification before publishing

Status: design plus isolated media-probe proof only. No app, database, storage, or production behavior change.

- Keep the private `academy-content` bucket and its 20 MiB limit. Keep the browser check for immediate feedback. Do not use browser-reported duration as proof.
- Only an authorized manager can start verification. Process only an existing, server-resolved object in the private bucket, never a caller-supplied URL. Use a size-bounded local copy and an isolated, network-disabled, patched media worker with time and resource limits; fail closed on missing/unreadable media. Reject audio-only collateral and unknown or nonpositive duration. Do not trust container duration alone for enforcement: establish the timeline from a validated media output or checked packet/track timelines, including all playable tracks.
- A trusted backend records verification against the exact object version or an immutable validated copy and the draft version. No browser role can create that record. The existing publication RPC must require it for a new uploaded video before writing the public snapshot; a stale verification cannot authorize a different object, draft, or version. Do not modify the existing linked public video and do not fetch linked URLs automatically. Keep saving drafts separate from publishing.
- Rollout: test the worker and publication gate together in Shooter test first, including manager-only access, unchanged legacy link, changed objects/drafts, failed verification, timeout, and unpublish/rollback. Do not deploy or migrate on production from this draft. Choose the supported execution environment before wiring the worker.

Local prototype evidence (synthetic MP4s only): 3 s and 45 s accepted; 46 s, audio-only MP4 and unreadable input rejected. This proved fixture-level media probing, not production authorization, upload, or publishing. Reference: [FFprobe documentation](https://ffmpeg.org/ffprobe.html).
