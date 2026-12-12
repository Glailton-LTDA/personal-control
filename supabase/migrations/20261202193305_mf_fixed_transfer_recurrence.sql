-- One shared contract for web and Android. No data rewrite on migration.
set lock_timeout = '5s';
set statement_timeout = '60s';

create index if not exists mf_fixed_transfer_heads
  on public.mf_transactions(user_id,id)
  where is_fixed and parent_transaction_id is null and type = 'TRANSFERENCIA';
create index if not exists mf_fixed_series_members
  on public.mf_transactions(user_id,parent_transaction_id,payment_date desc,id desc);

-- Invoker: RLS remains in force, no arbitrary owner or date supplied by clients.
-- Locking the head serializes retries/tabs/devices before reading the last member.
create or replace function public.mf_extend_fixed_transfers(p_head uuid default null)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid := auth.uid(); head record; last_row record;
  target date := (current_date + interval '12 months')::date;
  payment date; step integer; inserted integer := 0;
begin
  if uid is null then raise exception 'mf_auth_required' using errcode = '42501'; end if;
  for head in
    select t.id,t.transfer_account_id from public.mf_transactions t
    where t.user_id=uid and t.is_fixed and t.parent_transaction_id is null
      and t.type='TRANSFERENCIA' and t.status <> 'CANCELADO'
      and (p_head is null or t.id=p_head)
    order by t.id for update
  loop
    select t.account_id,coalesce(t.transfer_account_id,head.transfer_account_id) as transfer_account_id,
      t.description,t.amount,t.payment_date,t.due_date,t.category_id,t.responsible_id,
      t.notes,t.auto_settle,t.invoice_close
      into last_row from public.mf_transactions t
      where t.user_id=uid and (t.id=head.id or t.parent_transaction_id=head.id)
      order by t.payment_date desc,t.id desc limit 1;
    -- Invalid legacy references require explicit correction, never guess the destination.
    if last_row.transfer_account_id is null or last_row.account_id=last_row.transfer_account_id
      or not exists(select 1 from public.mf_accounts a where a.id=last_row.account_id and a.user_id=uid)
      or not exists(select 1 from public.mf_accounts a where a.id=last_row.transfer_account_id and a.user_id=uid)
      or last_row.payment_date >= (current_date + interval '6 months')::date then
      continue;
    end if;
    -- Resume from this month for very old series: do not manufacture historical payments.
    step := greatest(1, (extract(year from current_date)::int-extract(year from last_row.payment_date)::int)*12
      + extract(month from current_date)::int-extract(month from last_row.payment_date)::int);
    payment := (last_row.payment_date + make_interval(months => step))::date;
    while payment <= target loop
      insert into public.mf_transactions(
        user_id,account_id,transfer_account_id,type,description,amount,payment_date,due_date,
        effective_date,status,category_id,responsible_id,notes,recurrence,is_fixed,
        parent_transaction_id,auto_settle,invoice_close
      ) values (
        uid,last_row.account_id,last_row.transfer_account_id,'TRANSFERENCIA',last_row.description,
        last_row.amount,payment,
        case when last_row.due_date is not null then (last_row.due_date + make_interval(months => step))::date end,
        null,'PENDENTE',last_row.category_id,last_row.responsible_id,last_row.notes,'MONTHLY',true,
        head.id,last_row.auto_settle,
        case when last_row.invoice_close is not null then
          case when last_row.invoice_close = (date_trunc('month',last_row.invoice_close)+interval '1 month - 1 day')::date
            then (date_trunc('month',last_row.invoice_close)+make_interval(months => step+1)-interval '1 day')::date
            else (last_row.invoice_close+make_interval(months => step))::date
          end
        end
      );
      inserted := inserted+1;
      step := step+1;
      payment := (last_row.payment_date + make_interval(months => step))::date;
    end loop;
  end loop;
  return inserted;
end $$;
revoke all on function public.mf_extend_fixed_transfers(uuid) from public,anon;
grant execute on function public.mf_extend_fixed_transfers(uuid) to authenticated;

-- Activation of an existing transfer is atomic even for clients that only update the flag.
-- Existing create flows already submit head + children; INSERT is deliberately unchanged.
create or replace function public.mf_activate_fixed_transfer()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is not null then
    perform public.mf_extend_fixed_transfers(new.id);
  end if;
  return new;
end $$;
revoke all on function public.mf_activate_fixed_transfer() from public,anon,authenticated;
drop trigger if exists mf_activate_fixed_transfer on public.mf_transactions;
create trigger mf_activate_fixed_transfer
  after update of is_fixed on public.mf_transactions
  for each row when (new.is_fixed and not old.is_fixed and new.type='TRANSFERENCIA' and new.parent_transaction_id is null)
  execute function public.mf_activate_fixed_transfer();
