# Release login and subscription Telegram notifications

The queue migration defaults to disabled for every row. Keep the registration
and payment path separate. The new dispatcher requires a signed request and a
service-only claim. It sends a count to one currently linked private chat per
minute. No login names, credentials, amounts or player details are sent.

After validation on the test project, deploy the reviewed telegram-reply bundle
and install the queue migration. Install prepare-telegram-dispatch.sql on the
intended production database only. Check the response of a single
internal.dispatch_future_telegram_v2(true) call via pg_net before activation.
Expect 204 with no eligible rows. Stop on any other response. After approval
apply enable-telegram.sql once. Do not change opt-in flags on stored rows.
Verify the job and both defaults. Monitor failed and unacknowledged claims.
Do not automatically replay ambiguous deliveries. To pause, review and run
pause-telegram.sql. In-flight messages may still complete. A future resumption
must review outstanding opt-ins first.

Run node --import tsx --test tests/shooter-future-delivery-isolated-db.test.mjs
for local validation. Fixtures intercept all network calls. Keep the generic
GitHub deployment workflow paused. Use separate, reviewed function bundles.
