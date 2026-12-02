import { beforeEach, it, expect, vi } from 'vitest';
import { activateBrowserOwner } from './browserOwner';
beforeEach(()=>{localStorage.clear();sessionStorage.clear();});
it('drops unowned legacy drafts before the first authenticated UI',()=>{
  sessionStorage.setItem('draft_finance_transaction_form','private');
  localStorage.setItem('mf_detail_drill','private');
  localStorage.setItem('personal-control-theme','dark');
  activateBrowserOwner('A');
  expect(sessionStorage.getItem('draft_finance_transaction_form')).toBeNull();
  expect(localStorage.getItem('mf_detail_drill')).toBeNull();
  expect(localStorage.getItem('personal-control-theme')).toBe('dark');
});
it('preserves refresh drafts for the same owner, clears them on switch and logout',()=>{
  activateBrowserOwner('A');
  sessionStorage.setItem('draft_form','private');
  sessionStorage.setItem('music-session-state','private');
  localStorage.setItem('mf_invoice_sel_a','private');
  activateBrowserOwner('A');
  expect(sessionStorage.getItem('draft_form')).toBe('private');
  activateBrowserOwner('B');
  expect(sessionStorage.getItem('draft_form')).toBeNull();
  expect(sessionStorage.getItem('music-session-state')).toBeNull();
  expect(localStorage.getItem('mf_invoice_sel_a')).toBeNull();
  sessionStorage.setItem('draft_form','B');
  activateBrowserOwner(null);
  expect(sessionStorage.getItem('draft_form')).toBeNull();
  expect(sessionStorage.getItem('pc-browser-owner')).toBeNull();
});
it('does not crash when browser storage is unavailable',()=>{
  localStorage.setItem('mf_detail_drill','private');
  const read=vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('disabled');});
  expect(()=>activateBrowserOwner('A')).not.toThrow();
  read.mockRestore();
  expect(localStorage.getItem('mf_detail_drill')).toBeNull();
});

it('clears local private state even when accessing sessionStorage itself throws',()=>{
  localStorage.setItem('mf_detail_drill','private');
  const getter=vi.spyOn(window,'sessionStorage','get').mockImplementation(()=>{throw Error('denied');});
  expect(()=>activateBrowserOwner('B')).not.toThrow();
  expect(localStorage.getItem('mf_detail_drill')).toBeNull();
  getter.mockRestore();
});
