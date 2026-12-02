import { beforeEach, it, expect, vi } from 'vitest';
vi.unmock('./supabase');
const state=vi.hoisted(()=>({getSession:vi.fn(),sign:vi.fn(),from:vi.fn()}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getSession:state.getSession},storage:{from:state.from}})}));
vi.stubEnv('VITE_SUPABASE_URL','https://example.supabase.co');
const {getSignedUrl}=await import('./supabase');
const session=(id='A')=>({data:{session:id?{user:{id}}:null}});
beforeEach(()=>{
  vi.clearAllMocks();state.getSession.mockResolvedValue(session());
  state.from.mockReturnValue({createSignedUrl:state.sign});
  state.sign.mockResolvedValue({data:{signedUrl:'https://example.supabase.co/signed'}});
});
it('signs a relative object path and rechecks the session before exposing the result',async()=>{
  expect(await getSignedUrl('trip-documents','receipts/one.pdf')).toContain('/signed');
  expect(state.sign).toHaveBeenCalledWith('receipts/one.pdf',3600);
  expect(state.getSession).toHaveBeenCalledTimes(2);
});
it.each(['public','authenticated','sign'])('normalizes a same-project %s URL without reusing old tokens',async(mode)=>{
  await getSignedUrl('trip-documents',`https://example.supabase.co/storage/v1/object/${mode}/trip-documents/a%20b.pdf?token=old`);
  expect(state.sign).toHaveBeenCalledWith('a b.pdf',3600);
});
it.each([null,42,'https://evil.test/a','javascript:alert(1)','//evil.test/x','../a','/a','./a','https://example.supabase.co/x','https://example.supabase.co/storage/v1/object/public/other/a','https://example.supabase.co/storage/v1/object/public/trip-documents/%ZZ'])('rejects invalid or untrusted input %s',async(path)=>{
  expect(await getSignedUrl('trip-documents',path)).toBeNull();
  expect(state.sign).not.toHaveBeenCalled();
});
it('makes no storage request without authentication',async()=>{
  state.getSession.mockResolvedValue(session(null));
  expect(await getSignedUrl('trip-documents','a.pdf')).toBeNull();
  expect(state.from).not.toHaveBeenCalled();
});
it('does not return an old URL on permission errors, thrown errors or missing data',async()=>{
  state.sign.mockResolvedValueOnce({error:Error('denied')}).mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({data:{}});
  for(let n=0;n<3;n++) expect(await getSignedUrl('trip-documents','a.pdf')).toBeNull();
});
it('discards a signed result after logout or account switch',async()=>{
  state.getSession.mockResolvedValueOnce(session()).mockResolvedValueOnce(session('B'));
  expect(await getSignedUrl('trip-documents','a.pdf')).toBeNull();
});
