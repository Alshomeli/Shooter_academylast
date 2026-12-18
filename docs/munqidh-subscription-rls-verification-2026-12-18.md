# Shooter test subscription RLS verification

Migration: 20261218004215. Applied to Shooter test only (isqsnmtfdsmokbzvktkc).

SQL role simulation using authenticated role and each existing qa139 staff identity: manager 40, accountant 40, coach A 0, coach B 0, assistant 0, goalkeeper 0, receptionist 0. All counts refer to synthetic qa139 players. No production writes.

Limitations: this is database RLS verification, not actual Auth login. Parent ownership and receptionist workflow regression remain unverified. Prior live workflow 49237589764 failed with invalid_credentials at manager login. No credential rotation or Telegram delivery performed. Do not merge until remaining checks complete.
