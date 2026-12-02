import { beforeEach, it, expect, vi } from "vitest";
import {
  db,
  getMusicSong,
  getMusicSongs,
  getTripsFromDexie,
  getTripFromDexie,
  getTripExpensesFromDexie,
  cacheAuthorizedTrips,
  getAllMusicGenres,
} from "./db";
import { setOfflineIdentity } from "./owner";
import { readSheet, saveSheet, removeSheet } from "./sheetCache";
import { SyncEngine } from "./SyncEngine";
beforeEach(async () => {
  setOfflineIdentity("A");
  for (const name of [
    "trips",
    "trip_expenses",
    "music_songs",
    "music_genres",
    "sync_queue",
    "sheet_blobs",
  ])
    await db[name].clear();
  await db.music_songs.bulkPut([
    { id: "song-a", user_id: "A", title: "Private A" },
    { id: "song-b", user_id: "B", title: "Private B" },
  ]);
  await db.trips.bulkPut([
    { id: "trip-a", user_id: "A" },
    { id: "trip-b", user_id: "B" },
  ]);
  await db.trip_expenses.bulkPut([
    { id: "e-a", trip_id: "trip-a" },
    { id: "e-b", trip_id: "trip-b" },
  ]);
});
it("a known ID or owner argument never bypasses the active identity", async () => {
  expect(await getMusicSong("song-b")).toBeUndefined();
  expect(await getMusicSongs("B")).toEqual([]);
  expect(await getTripFromDexie("trip-b")).toBeUndefined();
  expect(await getTripExpensesFromDexie("trip-b")).toEqual([]);
  expect((await getTripsFromDexie()).map((r) => r.id)).toEqual(["trip-a"]);
  setOfflineIdentity(null);
  await expect(getMusicSong("song-a")).rejects.toThrow("offline_auth_required");
  await expect(getTripsFromDexie()).rejects.toThrow("offline_auth_required");
});
it("genres from another account are not joined into the current catalog", async () => {
  await db.music_genres.bulkPut([
    { id: "genre-a", user_id: "A" },
    { id: "genre-b", user_id: "B" },
  ]);
  expect((await getAllMusicGenres()).map((r) => r.id)).toEqual(["genre-a"]);
});
it("shared access belongs only to the requesting account and is removed by an authorized empty refresh", async () => {
  await cacheAuthorizedTrips("A", [{ id: "trip-b", user_id: "B" }]);
  expect(await getTripFromDexie("trip-b")).toBeTruthy();
  setOfflineIdentity("C");
  expect(await getTripFromDexie("trip-b")).toBeUndefined();
  setOfflineIdentity("A");
  await cacheAuthorizedTrips("A", []);
  expect(await getTripFromDexie("trip-b")).toBeUndefined();
  expect(await db.trips.get("trip-b")).toBeTruthy();
});
it("a stale response cannot stamp access for the new account", async () => {
  setOfflineIdentity("B");
  await expect(
    cacheAuthorizedTrips("A", [{ id: "shared", user_id: "C" }]),
  ).rejects.toThrow("offline_session_changed");
  expect(await db.trips.get("shared")).toBeUndefined();
});
it("an engine rejects results after a session switch before caching them", async () => {
  const engine = new SyncEngine("A", { providers: [] });
  const query = Promise.resolve().then(() => {
    setOfflineIdentity("B");
    return { data: [{ id: "private", user_id: "A" }] };
  });
  await expect(engine.pull("trips", query)).rejects.toThrow(
    "offline_session_changed",
  );
  expect(await db.trips.get("private")).toBeUndefined();
  engine.destroy();
});
it("local PDF blobs are partitioned by owner, even with identical song IDs", async () => {
  await saveSheet("A", "same", new Blob(["A"]), "a.pdf");
  setOfflineIdentity("B");
  expect(await readSheet("B", "same")).toBeUndefined();
  await expect(readSheet("A", "same")).rejects.toThrow(
    "offline_session_changed",
  );
  await saveSheet("B", "same", new Blob(["B"]), "b.pdf");
  await removeSheet("B", "same");
  setOfflineIdentity("A");
  expect((await readSheet("A", "same")).filename).toBe("a.pdf");
});
it("discards a PDF cache result if logout happens during its read", async () => {
  const get = vi
    .spyOn(db.sheet_blobs, "get")
    .mockImplementationOnce(async () => {
      setOfflineIdentity(null);
      return { filename: "private" };
    });
  await expect(readSheet("A", "same")).rejects.toThrow(
    "offline_session_changed",
  );
  get.mockRestore();
});
