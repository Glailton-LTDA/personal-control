import { useQuery } from "@tanstack/react-query";
import {
  notificationPreferencesKey,
  readNotificationPreferences,
} from "../lib/notificationPreferences";
export function useNotificationPreferences(userId, enabled = true) {
  return useQuery({
    queryKey: notificationPreferencesKey(userId),
    queryFn: () => readNotificationPreferences(userId),
    enabled: Boolean(userId) && enabled,
    staleTime: 300000,
    gcTime: 300000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}
