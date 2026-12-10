-- Run after 006. The dashboard bridge uses this to pause bot replies
-- before sending a human response. Only the backend service role may call it.
CREATE OR REPLACE FUNCTION public.thi_begin_dashboard_reply(
  p_jid text, p_inquiry_id uuid, p_agent_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  v_session public.thi_bot_sessions%ROWTYPE;
  v_inquiry public.thi_inquiries%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.thi_staff_profiles
    WHERE id=p_agent_id AND is_active) THEN RETURN false; END IF;

  INSERT INTO public.thi_bot_sessions(jid,mode,expires_at,updated_at)
    VALUES(p_jid,'idle',NULL,now()) ON CONFLICT(jid) DO NOTHING;
  SELECT * INTO v_session FROM public.thi_bot_sessions
    WHERE jid=p_jid FOR UPDATE;
  SELECT i.* INTO v_inquiry FROM public.thi_inquiries i
    JOIN public.thi_customers c ON c.id=i.customer_id
    WHERE i.id=p_inquiry_id AND c.jid=p_jid AND i.status<>'resolved'
    FOR UPDATE OF i;
  IF NOT FOUND OR v_inquiry.status='bot_active' OR
    (v_session.mode='bot_active' AND v_session.expires_at>now()) THEN
    RETURN false;
  END IF;

  UPDATE public.thi_bot_sessions SET
    mode='human_pending',expires_at=NULL,updated_at=now()
    WHERE jid=p_jid;
  INSERT INTO public.thi_inquiry_events(inquiry_id,actor_id,event_type)
    VALUES(p_inquiry_id,p_agent_id,'dashboard_reply_started');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_begin_dashboard_reply(text,uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thi_begin_dashboard_reply(text,uuid,uuid)
  TO service_role;

-- Same response timing semantics as a phone reply, with accurate origin.
CREATE OR REPLACE FUNCTION public.thi_note_dashboard_reply(
  p_jid text, p_inquiry_id uuid, p_at timestamptz, p_agent_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  v_session public.thi_bot_sessions%ROWTYPE;
  v_inquiry public.thi_inquiries%ROWTYPE;
  v_bot_active boolean;
  v_latest_reply boolean;
BEGIN
  IF p_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.thi_staff_profiles
    WHERE id=p_agent_id AND is_active) THEN RETURN false; END IF;

  INSERT INTO public.thi_bot_sessions(jid,mode,expires_at,updated_at)
    VALUES(p_jid,'idle',NULL,now()) ON CONFLICT(jid) DO NOTHING;
  SELECT * INTO v_session FROM public.thi_bot_sessions
    WHERE jid=p_jid FOR UPDATE;
  SELECT i.* INTO v_inquiry FROM public.thi_inquiries i
    JOIN public.thi_customers c ON c.id=i.customer_id
    WHERE i.id=p_inquiry_id AND c.jid=p_jid AND i.status<>'resolved'
    FOR UPDATE OF i;
  IF NOT FOUND OR p_at < v_inquiry.started_at - interval '5 seconds' THEN
    RETURN false;
  END IF;

  v_bot_active := v_session.mode='bot_active' AND
    v_session.expires_at IS NOT NULL AND v_session.expires_at>now();
  v_latest_reply := v_inquiry.last_customer_message_at IS NULL OR
    p_at>=v_inquiry.last_customer_message_at;

  UPDATE public.thi_inquiries SET
    first_human_reply_at=CASE WHEN v_inquiry.first_human_reply_at IS NULL THEN p_at
      ELSE least(v_inquiry.first_human_reply_at,p_at) END,
    last_human_reply_at=greatest(coalesce(v_inquiry.last_human_reply_at,p_at),p_at),
    last_message_at=greatest(v_inquiry.last_message_at,p_at),
    status=CASE WHEN v_bot_active THEN 'bot_active'
      WHEN v_latest_reply THEN 'human_active' ELSE v_inquiry.status END,
    updated_at=now()
    WHERE id=p_inquiry_id;

  IF NOT v_bot_active AND v_latest_reply THEN
    UPDATE public.thi_bot_sessions SET
      mode='human_active',expires_at=NULL,updated_at=now()
      WHERE jid=p_jid;
    UPDATE public.thi_human_reply_cycles SET
      replied_at=p_at,closed_reason='replied',reply_source='manual_dashboard'
      WHERE inquiry_id=p_inquiry_id AND closed_reason='pending'
        AND requested_at<=p_at;
  END IF;

  IF v_inquiry.first_human_reply_at IS NULL THEN
    INSERT INTO public.thi_inquiry_events(inquiry_id,actor_id,event_type,details)
      VALUES(p_inquiry_id,p_agent_id,'first_manual_dashboard_reply',
        jsonb_build_object('whatsapp_at',p_at,'source','manual_dashboard'));
  END IF;
  RETURN NOT v_bot_active AND v_latest_reply;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_note_dashboard_reply(text,uuid,timestamptz,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thi_note_dashboard_reply(text,uuid,timestamptz,uuid)
  TO service_role;