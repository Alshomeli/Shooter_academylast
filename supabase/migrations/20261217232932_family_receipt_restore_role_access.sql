-- Restore the original browser RPC role grants without changing function bodies.
-- Existing receipt ownership, eligibility and manager checks remain in force.
begin;

revoke execute on function
  public.submit_family_payment_receipt(text[],text,date),
  public.resubmit_family_payment_receipt(uuid,text,date),
  public.review_family_payment_receipt(uuid,text,text),
  public.approve_family_payment_receipt(uuid,numeric)
from public, anon;

grant execute on function
  public.submit_family_payment_receipt(text[],text,date),
  public.resubmit_family_payment_receipt(uuid,text,date),
  public.review_family_payment_receipt(uuid,text,text),
  public.approve_family_payment_receipt(uuid,numeric)
to authenticated;

do $acl$
declare f regprocedure;
begin
  foreach f in array array[
    'public.submit_family_payment_receipt(text[],text,date)'::regprocedure,
    'public.resubmit_family_payment_receipt(uuid,text,date)'::regprocedure,
    'public.review_family_payment_receipt(uuid,text,text)'::regprocedure,
    'public.approve_family_payment_receipt(uuid,numeric)'::regprocedure
  ] loop
    if has_function_privilege('anon',f,'execute')
       or not has_function_privilege('authenticated',f,'execute') then
      raise exception 'Unexpected caller permission for %', f;
    end if;
  end loop;
end
$acl$;

commit;
