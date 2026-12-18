# Renewal verification — Shooter test only

Migration: 20261218013020_munqidh_renewal_active_player_guard. Commit: 04f18e67bc4e7400afef3e6188aa8a409e971d8b.

Hosted rollback tests passed: default fee 25 BHD, custom fee 17.5 BHD, repeated request returns same subscription, overlapping period rejected, zero fee rejected pending exemption flow, inactive and archived players rejected by candidate guard, installed guard regression passed, authenticated manager RPC passed. Five non-manager categories denied in SQL identity simulation (accountant, team coach, assistant coach, goalkeeper coach, receptionist). These are not browser/JWT login tests. Internal RPC execute denied to authenticated and anon. No production changes.

Concurrency probe was inconclusive: connector calls did not establish overlapping sessions. A genuine two-session RPC test remains required. Scheduled renewal and Telegram retry remain disabled; do not activate until controlled tests pass. No merge or production deployment authorized.
