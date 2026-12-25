-- Shared web/Android contract: support explicit long-term maintenance intervals.
-- Expands one CHECK only; no tables, data, policies, grants or RPCs are removed.
begin;
alter table public.car_plan_items
  drop constraint car_plan_items_interval_months_check,
  add constraint car_plan_items_interval_months_check
    check (interval_months between 1 and 360);
commit;
