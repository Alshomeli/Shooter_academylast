# Shooter Academy

Football academy management platform for players, parents, coaches, subscriptions, attendance, evaluations, registrations, payments, and staff operations.

## Production

- Frontend: https://shooter.academy/
- Bolt project: https://bolt.new/~/sb1-ocfcalnf
- Backend: Supabase project `jgvfruijtixguavspyer`

The former Bolt URL is a legacy entry point. Publish the updated main branch in Bolt and check the [domain rollout guide](docs/google-search-and-domain-transition-2026-10-15.md).

## Quality checks

Run before release:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Do not commit production secrets or service-role keys to this repository.
