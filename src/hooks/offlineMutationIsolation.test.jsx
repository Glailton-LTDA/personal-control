import React from 'react';
import {beforeEach,it,expect} from 'vitest';
import {renderHook,act,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {useOfflineCreateSong,useOfflineUpdateSong,useOfflineDeleteSong,useOfflineSongs} from './useOfflineSongs';
import {setOfflineIdentity} from '../lib/offline/owner';
import {db} from '../lib/offline/db';
import {supabase} from '../lib/supabase';
beforeEach(async()=>{
 await db.music_songs.clear();await db.sync_queue.clear();
 await db.music_songs.put({id:'own',user_id:'owner',title:'Private'});
 supabase.from.mockClear();
});
for(const [name,hook,input] of [['create',useOfflineCreateSong,{title:'New'}],['update',useOfflineUpdateSong,{id:'own',title:'Changed'}],['delete',useOfflineDeleteSong,'own']]){
 for(const identity of [null,'other']) it(`${name} song is blocked before requests/cache writes in session ${identity}`,async()=>{
  setOfflineIdentity(identity);const client=new QueryClient();
  const {result}=renderHook(()=>hook('owner'),{wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});
  await act(async()=>{await expect(result.current.mutateAsync(input)).rejects.toThrow(identity===null?'offline_auth_required':'offline_owner_mismatch');});
  expect(supabase.from).not.toHaveBeenCalled();expect((await db.music_songs.get('own')).title).toBe('Private');expect(await db.sync_queue.count()).toBe(0);
 });
}

it.each([null,'other'])('song queries do not request data in session %s',async(identity)=>{
 setOfflineIdentity(identity);const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const {result}=renderHook(()=>useOfflineSongs('owner'),{wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});
 await waitFor(()=>expect(result.current.isError).toBe(true));expect(supabase.from).not.toHaveBeenCalled();
});
