SELECT
  to_regclass('public.products') AS products,
  to_regclass('public.bot_conversation_context') AS conversation_context,
  to_regclass('public.thi_bot_sessions') AS bot_sessions,
  to_regclass('public.thi_inquiries') AS dashboard_inquiries_already_present;
