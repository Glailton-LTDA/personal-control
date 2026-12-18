import React, { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { loadCarNotifications } from "../../lib/carData";
import { NOTIFICATION_DEFAULTS } from "../../lib/notificationPreferences";
export default function CarNotificationSource({
  user,
  navigate,
  publish,
  today,
  active = true,
  preferences = NOTIFICATION_DEFAULTS,
}) {
  const q = useQuery({
    queryKey: ["car-notifications", user.id, today],
    queryFn: () => loadCarNotifications(user.id, today),
    enabled: Boolean(user.id && preferences !== null),
    staleTime: 60000,
    gcTime: 0,
    refetchInterval: active ? 60000 : 300000,
    retry: 1,
  });
  const feed = useMemo(
    () => ({
      items: (q.data || []).slice(0, 50).map((row) => ({
        id: `cars:${row.id}`,
        titleKey: "carCare.notification_title",
        titleParams: { service: row.description, car: row.car_name },
        at: `${row.next_date || today}T12:00:00`,
        dateOnly: true,
        statusKey:
          preferences?.push_cars_enabled === false
            ? "pushPrefs.disabled_notice"
            : row.next_date
              ? "carCare.notification_due"
              : "carCare.notification_km",
        onOpen: () => {
          navigate("cars/list");
          window.history.replaceState(
            null,
            "",
            `/cars/list?car=${encodeURIComponent(row.car_id)}`,
          );
          window.dispatchEvent(
            new CustomEvent("pc-select-car", {
              detail: { userId: user.id, carId: row.car_id },
            }),
          );
        },
      })),
      count: Math.min(q.data?.length || 0, 50),
      lowerBound: (q.data?.length || 0) > 50,
      moreInModule: (q.data?.length || 0) > 50,
      loading: preferences === null || q.isPending,
      error: q.isError,
      refresh: q.refetch,
    }),
    [
      q.data,
      q.isPending,
      q.isError,
      q.refetch,
      today,
      preferences,
      navigate,
      user.id,
    ],
  );
  useEffect(() => publish("cars", feed), [publish, feed]);
  return null;
}
