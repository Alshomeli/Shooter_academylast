-- Verify installation without scheduling work, sending a request or updating opt-ins.
-- The migration munqidh_telegram_dispatch_routing installs the implementation.
do $check$
begin
 if to_regprocedure('internal.dispatch_shooter_telegram(text)') is null
    or to_regprocedure('internal.dispatch_future_telegram_v2(boolean)') is null
    or not exists (select from vault.decrypted_secrets
                  where name='telegram_dispatch_project_ref'
                  and decrypted_secret ~ '^[a-z0-9]{20}$')
    or not exists (select from vault.decrypted_secrets
                  where name='telegram_dispatch_secret'
                  and length(decrypted_secret) between 1 and 512)
 then raise exception 'Missing reviewed dispatcher or environment configuration'; end if;
end $check$;
