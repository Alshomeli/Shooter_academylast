-- Staging pilot transport metadata only. No bodies, phone numbers or identities stored.
CREATE TABLE IF NOT EXISTS public.shooter_whatsapp_qa_receipts (
  message_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shooter_whatsapp_qa_receipts_received_idx
  ON public.shooter_whatsapp_qa_receipts(received_at);
ALTER TABLE public.shooter_whatsapp_qa_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shooter_whatsapp_qa_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.shooter_whatsapp_qa_receipts TO service_role;

CREATE OR REPLACE FUNCTION public.shooter_whatsapp_manager_qa_claim(
  p_manager uuid, p_message text, p_command text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_today text := (now() AT TIME ZONE 'Asia/Bahrain')::date::text;
  v_present bigint := 0;
  v_count bigint := 0;
  v_amount numeric := 0;
BEGIN
  IF p_command IS NULL OR p_command NOT IN ('overview','attendance','overdue','help')
     OR p_message IS NULL OR p_message !~ '^wamid\.[A-Za-z0-9_+=/-]{1,240}$'
     OR NOT EXISTS (SELECT 1 FROM public.staff s
         WHERE s.user_id = p_manager AND s.status = 'active' AND s.role = 'manager') THEN
    RETURN '{"status":"ignored"}'::jsonb;
  END IF;

  DELETE FROM public.shooter_whatsapp_qa_receipts WHERE received_at < now() - interval '2 days';
  INSERT INTO public.shooter_whatsapp_qa_receipts(message_id) VALUES (p_message)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"status":"ignored"}'::jsonb; END IF;
  IF p_command IN ('overview','attendance') THEN
    SELECT count(DISTINCT a.player_id) INTO v_present FROM public.attendance a
    JOIN public.players p ON p.id=a.player_id AND p.archived_at IS NULL
    WHERE a.session_date::text=v_today AND a.status IN ('present','late');
  END IF;
  IF p_command IN ('overview','overdue') THEN
    SELECT count(*), coalesce(sum(s.amount),0) INTO v_count,v_amount FROM public.subscriptions s
    JOIN public.players p ON p.id=s.player_id AND p.archived_at IS NULL AND p.status<>'inactive'
    WHERE s.status='unpaid' AND s.end_date::text ~ '^\d{4}-\d{2}-\d{2}$'
      AND s.end_date::text < v_today AND s.start_date::text <= v_today;
  END IF;
  RETURN jsonb_build_object('status','ready','day',v_today,'present',v_present,
                            'overdue_count',v_count,'overdue_amount',v_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.shooter_whatsapp_manager_qa_claim(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shooter_whatsapp_manager_qa_claim(uuid,text,text) TO service_role;
