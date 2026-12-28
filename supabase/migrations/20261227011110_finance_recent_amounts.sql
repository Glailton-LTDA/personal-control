begin;
-- Native equality on a hash index remains usable under RLS and avoids B-tree
-- entry-size failures for legacy long descriptions. PostgreSQL rechecks equality;
-- existing owner/date indexes also remain available to the planner.
create index mf_recent_amounts_lookup on public.mf_transactions using hash(description)
 where status <> 'CANCELADO' and amount > 0;
create function public.mf_recent_amounts(p_description text,p_type text,p_currency text,p_before date default current_date)
returns table(id uuid,amount text,payment_date date)
language plpgsql stable security invoker set search_path='' as $fn$
declare caller uuid := (select auth.uid());
begin
 if caller is null then raise exception 'auth_required' using errcode='42501'; end if;
 if p_description is null or length(p_description) not between 1 and 4096
  or p_type is null or p_type not in ('DESPESA','RECEITA')
  or p_currency is null or p_currency !~ '^[A-Z]{3}$'
  or p_before is null or p_before > current_date + 1 then
  raise exception 'invalid_recent_amounts' using errcode='22023';
 end if;
 return query select tx.id,tx.amount::text,tx.payment_date
 from public.mf_transactions tx
 join public.mf_accounts a on a.id=tx.account_id and a.user_id=caller
 where tx.user_id=caller and tx.type=p_type
  and tx.description=p_description
  and tx.status <> 'CANCELADO' and tx.amount > 0
  and tx.payment_date <= p_before and coalesce(a.currency,'BRL')=p_currency
 order by tx.payment_date desc,tx.id desc limit 3;
end $fn$;
revoke all on function public.mf_recent_amounts(text,text,text,date) from public,anon;
grant execute on function public.mf_recent_amounts(text,text,text,date) to authenticated;
commit;
