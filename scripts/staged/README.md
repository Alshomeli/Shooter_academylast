# Future Telegram delivery (inactive)

The SQL here is a staging fixture outside Supabase migrations. Do not run it
against production. The normal registration and payment alert path is unchanged.
No old row should ever be marked eligible or replayed.

Both switches are off. The Edge worker only considers the new path when
`SHOOTER_FUTURE_DELIVERY` is explicitly enabled. The database requires a
separate insert-time opt-in on each queue. The default is false for both queues,
including rows created while delivery is paused. In an isolated fixture only,
change the column defaults for subsequent inserts, never update existing flags.
Never invoke the legacy bulk claim functions to recover this backlog.

The existing five-minute dispatch invokes the worker. A claim groups up to 50
items for one verified chat. Login notifications require one unambiguous
active manager binding. Only recent login events and today's eligible reminders
can be considered. Confirmed private-chat delivery marks a claim sent. On
ambiguous failure, review failed or interrupted claims manually to avoid duplicate
messages. No names, amounts, audit details or credentials are included.

Run the synthetic tests with `node --import tsx --test tests/shooter-future-delivery-isolated-db.test.mjs tests/shooter-provider-resilience.test.mjs`.
Mocks intercept all provider and messaging calls. The database fixture uses PGlite.
Keep the production function release pause. Before any future activation, review
delivery throughput, plan monitoring for unacknowledged claims, test the deployed
candidate on staging and obtain separate approval. Follow docs/safe-selective-release.md.
