-- Candidate: keep the receipt date on the same business calendar as the UI.
-- Applies only to the two receipt operations in disposable QA until reviewed.
alter function public.submit_family_payment_receipt(text[], text, date) set timezone = 'Asia/Bahrain';
alter function public.resubmit_family_payment_receipt(uuid, text, date) set timezone = 'Asia/Bahrain';
