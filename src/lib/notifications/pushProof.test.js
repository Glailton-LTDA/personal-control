import { beforeEach, expect, it } from 'vitest';
import { consumePushProof } from './pushProof';
const intent={requestId:'request',ownerId:'owner',reminderId:'reminder',remindAt:'at',createdAt:'created',action:'take'};
beforeEach(async()=>{await new Promise(resolve=>{const request=indexedDB.deleteDatabase('pc-notification-actions');request.onsuccess=resolve;});});
async function deposit(value) {
 await new Promise((resolve,reject)=>{const request=indexedDB.open('pc-notification-actions',1);request.onupgradeneeded=()=>request.result.createObjectStore('intents',{keyPath:'requestId'});request.onerror=reject;request.onsuccess=()=>{const db=request.result;const tx=db.transaction('intents','readwrite');tx.objectStore('intents').put(value);tx.oncomplete=()=>{db.close();resolve();};};});
}
it('requires the recipient before touching storage',async()=>{expect(await consumePushProof(null,intent)).toBe(false);expect(await consumePushProof('another',intent)).toBe(false);});
it('rejects unknown proofs and consumes a matching proof only once',async()=>{
 expect(await consumePushProof('owner',intent)).toBe(false);await deposit(intent);expect(await consumePushProof('owner',intent)).toBe(true);expect(await consumePushProof('owner',intent)).toBe(false);
});
it('cannot substitute the reminder or action of a stored proof',async()=>{
 await deposit(intent);expect(await consumePushProof('owner',{...intent,action:'snooze'})).toBe(false);expect(await consumePushProof('owner',{...intent,reminderId:'different'})).toBe(false);expect(await consumePushProof('owner',intent)).toBe(true);
});
