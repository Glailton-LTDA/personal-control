import { useQuery } from "@tanstack/react-query";
import { loadCarOverview, listCarServices } from "../lib/carData";
export const carQueryKey = (userId, carId) => ["cars", userId, carId];
export function useCarOverview(userId, carId) {
  return useQuery({
    queryKey: [...carQueryKey(userId, carId), "overview"],
    queryFn: () => loadCarOverview(userId, carId),
    enabled: Boolean(userId && carId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
}
export function useCarServices(userId, carId, page) {
  return useQuery({
    queryKey: [...carQueryKey(userId, carId), "services", page],
    queryFn: () => listCarServices(userId, carId, page),
    enabled: Boolean(userId && carId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
}

export function refreshCarRevision(client, userId, carId) {
  const queryKey = carQueryKey(userId, carId);
  client.invalidateQueries({ queryKey, refetchType: "none" });
  client.refetchQueries({
    queryKey,
    type: "active",
    predicate: (q) =>
      ["revisions", "revision-service", "revision-items", "services"].includes(
        q.queryKey[3],
      ),
  });
  client.invalidateQueries({ queryKey: ["car-notifications", userId] });
}
