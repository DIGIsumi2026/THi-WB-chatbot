-- human-directed customer enquiries, one row per sales wait cycle
-- requires thi_human_reply_cycles and thi_whatsapp_messages
-- function reads existing records; it does not store generated exports
CREATE OR REPLACE FUNCTION public.thi_human_enquiry_export(
  p_name text DEFAULT '', p_phone text DEFAULT '', p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 500
) RETURNS TABLE (
  received_at timestamptz, username text, contact_number text, inquiry text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT h.requested_at AS received_at,
    coalesce(nullif(btrim(c.display_name), ''), 'Customer') AS username,
    coalesce(c.phone, '') AS contact_number,
    coalesce(message.body, '') AS inquiry
  FROM public.thi_human_reply_cycles h
  JOIN public.thi_inquiries i ON i.id=h.inquiry_id
  JOIN public.thi_customers c ON c.id=i.customer_id
  LEFT JOIN LATERAL (
    SELECT nullif(btrim(m.body), '') AS body
    FROM public.thi_whatsapp_messages m
    WHERE m.inquiry_id=i.id AND m.direction='inbound' AND m.source='customer'
      AND nullif(btrim(m.body), '') IS NOT NULL
      AND lower(btrim(m.body)) NOT IN ('/bot', '/stop')
      AND coalesce(m.whatsapp_at,m.observed_at)>=h.requested_at-interval '5 seconds'
      AND (h.replied_at IS NULL OR coalesce(m.whatsapp_at,m.observed_at)<=h.replied_at)
    ORDER BY coalesce(m.whatsapp_at,m.observed_at),m.id LIMIT 1
  ) message ON true
  WHERE public.thi_is_staff()
    AND (h.closed_reason='pending' OR (h.closed_reason='replied'
      AND h.reply_source IN ('manual_phone','manual_dashboard')))
    AND (btrim(coalesce(p_name,''))='' OR
      position(lower(btrim(p_name)) IN lower(coalesce(c.display_name,'')))>0)
    AND (btrim(coalesce(p_phone,''))='' OR
      position(btrim(p_phone) IN coalesce(c.phone,''))>0)
  ORDER BY h.requested_at DESC,h.id DESC
  OFFSET greatest(coalesce(p_offset,0),0)
  LIMIT least(greatest(coalesce(p_limit,500),1),500);
$$;
REVOKE ALL ON FUNCTION public.thi_human_enquiry_export(text,text,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_human_enquiry_export(text,text,integer,integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
