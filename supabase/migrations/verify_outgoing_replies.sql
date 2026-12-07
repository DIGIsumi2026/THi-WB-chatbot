-- Supabase SQL Editor AFTER sending a phone reply from an allowlisted chat

-- A. How many outgoing messages have been captured by source?
SELECT source, COUNT(*) AS message_count
FROM public.thi_whatsapp_messages
WHERE direction = 'outbound'
GROUP BY source
ORDER BY source;

-- B. The 20 most recent outgoing messages (displayed in Sri Lanka time).
SELECT c.display_name, c.phone,
       m.source, m.body,
       m.whatsapp_at AT TIME ZONE 'Asia/Colombo' AS whatsapp_time_lk,
       m.observed_at AT TIME ZONE 'Asia/Colombo' AS logged_time_lk
FROM public.thi_whatsapp_messages m
JOIN public.thi_customers c ON c.id = m.customer_id
WHERE m.direction = 'outbound'
ORDER BY m.observed_at DESC LIMIT 20;

-- C. Inquiry status and first-human-response time.
SELECT c.display_name, c.phone, i.status,
       i.started_at AT TIME ZONE 'Asia/Colombo' AS inquiry_started_lk,
       i.first_human_reply_at AT TIME ZONE 'Asia/Colombo' AS first_manual_reply_lk,
       CASE WHEN i.first_human_reply_at IS NOT NULL
            THEN ROUND((EXTRACT(EPOCH FROM (i.first_human_reply_at - i.started_at))/60)::numeric, 1)
            ELSE NULL END AS first_human_response_minutes
FROM public.thi_inquiries i
JOIN public.thi_customers c ON c.id = i.customer_id
ORDER BY i.updated_at DESC LIMIT 20;

-- D. Conversation mode after a phone reply.
SELECT s.mode, s.updated_at AT TIME ZONE 'Asia/Colombo' AS updated_lk,
       c.display_name, c.phone
FROM public.thi_bot_sessions s
LEFT JOIN public.thi_customers c ON c.jid = s.jid
ORDER BY s.updated_at DESC LIMIT 20;
