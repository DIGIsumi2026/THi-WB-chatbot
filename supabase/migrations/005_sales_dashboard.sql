-- THi Phase 7 / Sales dashboard (requires 004_bot_command_activation.sql).
create extension if not exists pgcrypto;

create table if not exists public.thi_staff_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default '',
 email text,
 role text not null default 'agent' check (role in ('admin','manager','agent')),
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
create table if not exists public.thi_customers (
 id uuid primary key default gen_random_uuid(),
 jid text not null unique,
 display_name text,
 phone text,
 first_seen_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now()
);
create table if not exists public.thi_inquiries (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references public.thi_customers(id) on delete restrict,
 status text not null default 'new' check(status in ('new','bot_active','pending','assigned','human_active','resolved')),
 product_interest text,
 assigned_agent uuid references public.thi_staff_profiles(id) on delete set null,
 started_at timestamptz not null default now(),
 last_message_at timestamptz not null default now(),
 last_customer_message_at timestamptz,
 first_human_reply_at timestamptz,
 last_human_reply_at timestamptz,
 resolved_at timestamptz,
 updated_at timestamptz not null default now()
);
create unique index if not exists thi_one_open_inquiry_per_customer
 on public.thi_inquiries(customer_id) where status <> 'resolved';
create index if not exists thi_inquiries_started_idx on public.thi_inquiries(started_at desc);
create index if not exists thi_inquiries_pending_idx on public.thi_inquiries(status,last_customer_message_at desc);

create table if not exists public.thi_whatsapp_messages (
 id uuid primary key default gen_random_uuid(),
 inquiry_id uuid not null references public.thi_inquiries(id) on delete cascade,
 customer_id uuid not null references public.thi_customers(id) on delete restrict,
 chat_jid text not null,
 whatsapp_id text,
 direction text not null check(direction in ('inbound','outbound')),
 source text not null check(source in ('customer','bot','manual_phone','manual_dashboard','outbound_unknown')),
 body text not null default '',
 media_type text,
 sent_by_agent uuid references public.thi_staff_profiles(id) on delete set null,
 whatsapp_at timestamptz,
 observed_at timestamptz not null default now(),
 delivery_status text not null default 'observed'
);
create unique index if not exists thi_unique_whatsapp_message
 on public.thi_whatsapp_messages(chat_jid,whatsapp_id) where whatsapp_id is not null;
create index if not exists thi_messages_inquiry_idx on public.thi_whatsapp_messages(inquiry_id,observed_at);

create table if not exists public.thi_inquiry_events (
 id uuid primary key default gen_random_uuid(),
 inquiry_id uuid not null references public.thi_inquiries(id) on delete cascade,
 actor_id uuid references public.thi_staff_profiles(id) on delete set null,
 event_type text not null,
 details jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create table if not exists public.thi_dashboard_outbox (
 id uuid primary key,
 inquiry_id uuid not null references public.thi_inquiries(id) on delete restrict,
 agent_id uuid references public.thi_staff_profiles(id) on delete set null,
 body text not null check(length(body) between 1 and 3000),
 status text not null default 'queued' check(status in ('queued','sent','failed')),
 whatsapp_id text,
 error text,
 created_at timestamptz not null default now(),
 sent_at timestamptz
);
create table if not exists public.thi_whatsapp_connection_health (
 account_id text primary key default 'primary',
 status text not null default 'unknown' check(status in ('online','offline','connecting','unknown')),
 last_connected_at timestamptz,
 last_event_at timestamptz,
 last_error text
);
insert into public.thi_whatsapp_connection_health(account_id,status)
values ('primary','unknown') on conflict (account_id) do nothing;

-- SECURITY: no browser user can directly mutate customer or conversation data.
-- Next.js uses the user's Auth token for reads, and a private authenticated
-- HTTP bridge for authorized writes. The backend service role ingests messages.
create or replace function public.thi_is_staff()
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.thi_staff_profiles
 where id=auth.uid() and is_active=true) $$;
revoke all on function public.thi_is_staff() from public,anon;
grant execute on function public.thi_is_staff() to authenticated;

-- Helper for server routes that need to distinguish manager vs sales-agent rights.
create or replace function public.thi_my_staff_role()
returns text language sql stable security definer set search_path=public
as $$ select role from public.thi_staff_profiles
 where id=auth.uid() and is_active=true limit 1 $$;
revoke all on function public.thi_my_staff_role() from public,anon;
grant execute on function public.thi_my_staff_role() to authenticated;

do $$
declare t text;
begin
 foreach t in array array['thi_staff_profiles','thi_customers','thi_inquiries','thi_whatsapp_messages','thi_inquiry_events','thi_dashboard_outbox','thi_whatsapp_connection_health'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from public,anon,authenticated',t);
  execute format('grant select on table public.%I to authenticated',t);
  execute format('grant select,insert,update,delete on table public.%I to service_role',t);
  execute format('drop policy if exists thi_staff_read on public.%I',t);
  execute format('create policy thi_staff_read on public.%I for select to authenticated using (public.thi_is_staff())',t);
 end loop;
end $$;

-- All auth.users accounts are NOT automatically staff. The first admin is
-- assigned explicitly by an operator in SQL Editor (see README).

-- Daily metrics use Colombo boundaries passed by the client.
create or replace function public.thi_dashboard_summary(p_day_start timestamptz,p_day_end timestamptz)
returns jsonb language plpgsql stable security definer set search_path=public
as $$
declare result jsonb;
begin
 if not public.thi_is_staff() then raise exception 'Not authorized'; end if;
 select jsonb_build_object(
  'today', (select count(*) from public.thi_inquiries where started_at>=p_day_start and started_at<p_day_end),
  'total', (select count(*) from public.thi_inquiries),
  'unique_customers', (select count(distinct customer_id) from public.thi_inquiries where started_at>=p_day_start and started_at<p_day_end),
  'pending', (select count(*) from public.thi_inquiries where status in ('new','pending','assigned')),
  'human_replied', (select count(*) from public.thi_inquiries where first_human_reply_at is not null),
  'sla_percent', (select round(100.0 * count(*) filter (where first_human_reply_at - started_at <= interval '15 minutes') / nullif(count(*),0)) from public.thi_inquiries where first_human_reply_at is not null),
  'avg_human_seconds', (select round(avg(extract(epoch from (first_human_reply_at-started_at)))) from public.thi_inquiries where first_human_reply_at is not null)
 ) into result;
 return result;
end; $$;
revoke all on function public.thi_dashboard_summary(timestamptz,timestamptz) from public,anon;
grant execute on function public.thi_dashboard_summary(timestamptz,timestamptz) to authenticated;

-- Realtime RLS for staff subscriptions. If publication entry already exists,
-- skip it rather than failing a repeated migration.
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='thi_inquiries') then
  alter publication supabase_realtime add table public.thi_inquiries;
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='thi_whatsapp_messages') then
  alter publication supabase_realtime add table public.thi_whatsapp_messages;
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='thi_whatsapp_connection_health') then
  alter publication supabase_realtime add table public.thi_whatsapp_connection_health;
 end if;
end $$;
