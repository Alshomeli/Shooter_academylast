-- The interface uses the Bahrain business date. Match CURRENT_DATE to it
-- for these receipt operations only, without changing the project timezone.
alter function public.submit_family_payment_receipt(text[], text, date) set timezone = 'Asia/Bahrain';
alter function public.resubmit_family_payment_receipt(uuid, text, date) set timezone = 'Asia/Bahrain';
