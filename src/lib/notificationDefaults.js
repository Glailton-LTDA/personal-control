import { createContext, useContext } from "react";
import { NOTIFICATION_DEFAULTS } from "./notificationPreferences";
export const NotificationDefaultsContext = createContext(null);
export function useNotificationDefaults(userId) {
  const value = useContext(NotificationDefaultsContext);
  return value
    ? {
      ready: value.ready && value.userId === userId,
      data: value.userId === userId ? value.data : NOTIFICATION_DEFAULTS,
    }
    : { ready: true, data: NOTIFICATION_DEFAULTS };
}
