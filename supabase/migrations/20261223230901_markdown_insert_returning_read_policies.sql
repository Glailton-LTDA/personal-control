begin;

-- INSERT ... RETURNING also checks the SELECT policy. The STABLE helper reads
-- the statement snapshot and cannot look up a row that this statement just
-- inserted. Check ownership from the candidate row; retain the helper for
-- existing shared records and the parent check for inherited note access.
-- No table, stored content, ownership or sharing grant is changed.
alter policy pc_read on public.markdown_notebooks
 using (
  user_id=(select auth.uid())
  or pc_security.resource_access('notebook',id,'read')
 );

alter policy pc_read on public.markdown_notes
 using (
  (
   user_id=(select auth.uid())
   and (
    notebook_id is null
    or pc_security.resource_access('notebook',notebook_id,'read')
   )
  )
  or pc_security.resource_access('note',id,'read')
 );

commit;
