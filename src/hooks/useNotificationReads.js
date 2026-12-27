import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  loadNotificationReads,
  markNotificationsRead,
  notificationReadsKey,
  notificationReadVersion,
} from "../lib/notificationReadState";
export function useNotificationReads(userId, enabled = true) {
  const client = useQueryClient();
  const key = notificationReadsKey(userId);
  const query = useQuery({
    queryKey: key,
    queryFn: () => loadNotificationReads(userId),
    enabled: Boolean(userId && enabled),
    staleTime: 60000,
    gcTime: 0,
    refetchInterval: 300000,
    retry: 1,
  });
  const healthVersion = useMemo(
    () => notificationReadVersion(query.data, "health"),
    [query.data],
  );
  const previous = useRef(null);
  useEffect(() => {
    if (!query.isSuccess) return;
    if (previous.current !== null && previous.current !== healthVersion)
      client.invalidateQueries(
        { queryKey: ["health", userId, "notification-feed"] },
        { cancelRefetch: false },
      );
    previous.current = healthVersion;
  }, [query.isSuccess, healthVersion, client, userId]);
  const mark = async (request) => {
    // A pending read from another device must not overwrite the completed write.
    await client.cancelQueries({ queryKey: notificationReadsKey(userId) });
    const value = await markNotificationsRead(userId, request);
    const changed =
      previous.current !== notificationReadVersion(value, "health");
    previous.current = notificationReadVersion(value, "health");
    client.setQueryData(notificationReadsKey(userId), value);
    if (changed)
      await client.invalidateQueries(
        { queryKey: ["health", userId, "notification-feed"] },
        { cancelRefetch: false },
      );
  };
  const refresh = () =>
    client.fetchQuery({
      queryKey: key,
      queryFn: () => loadNotificationReads(userId),
      staleTime: 1000,
    });
  return { ...query, mark, refresh };
}
