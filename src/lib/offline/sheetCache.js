import { db } from "./db";
import { offlineIdentity } from "./owner";

async function checkOwner(owner) {
  if (!owner || (await offlineIdentity()) !== owner)
    throw new Error("offline_session_changed");
}
export async function saveSheet(owner, songId, blob, filename) {
  await checkOwner(owner);
  await db.transaction("rw", db.sheet_blobs, async () => {
    await db.sheet_blobs.put({
      owner_id: owner,
      song_id: songId,
      blob,
      filename,
    });
    await checkOwner(owner);
  });
}
export async function readSheet(owner, songId) {
  await checkOwner(owner);
  const row = await db.sheet_blobs.get([owner, songId]);
  await checkOwner(owner);
  return row;
}
export async function removeSheet(owner, songId) {
  await checkOwner(owner);
  await db.sheet_blobs.delete([owner, songId]);
}
