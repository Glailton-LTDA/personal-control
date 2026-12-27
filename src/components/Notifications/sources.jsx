import { EMPTY_NOTIFICATION_READS, notificationIsRead, notificationEventAt } from "../../lib/notificationReadState";
import { NOTIFICATION_DEFAULTS, NOTIFICATION_TYPES } from '../../lib/notificationPreferences';
import { createNotificationIntent, runHealthNotificationAction } from '../../lib/notifications/healthActions';
import { useEffect, useMemo, useRef } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { listHealth, dismissHealth } from "../../lib/health";
import { useHealthReminderSync } from "../../hooks/useHealth";
import { loadFinanceNotifications } from "../../lib/notifications/finance";
import { writeMonthKey } from "../MinhasFinancas/mfViewState";

function usePublishFeed(id, feed, publish) {
  // Components call this custom hook in a fixed order; modules are registered
  // as components, never by conditionally calling hooks in the toolbar.
  useEffect(() => {
    publish(id, feed);
  }, [id, feed, publish]);
}

function useRefreshOnOpen(active, ready, refetch) {
  const previous = useRef(active);
  useEffect(() => {
    if (active && !previous.current && ready) refetch();
    previous.current = active;
  }, [active, ready, refetch]);
}

export function HealthNotificationSource({
  user,
  navigate,
  publish,
  client,
  now,
  active = true,
  preferences = NOTIFICATION_DEFAULTS,
  readReady = true,
}) {
  const uid = user.id;
  const commands = useRef(new Map());
  const sync = useHealthReminderSync(uid, active ? 60000 : 300000);
  const query = useInfiniteQuery({
    queryKey: ["health", uid, "notification-feed"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      listHealth(uid, "reminders", { page: pageParam, withCount: true, inbox: true }),
    getNextPageParam: (last, pages) =>
      last.hasNext ? pages.length : undefined,
    enabled: sync.isSuccess && readReady,
    staleTime: 30000,
    gcTime: 0,
    refetchInterval: active ? 60000 : 300000,
    retry: 1,
  });
  const refreshOnOpen = query.refetch;
  useRefreshOnOpen(active, sync.isSuccess && readReady, refreshOnOpen);
  const dismiss = useMutation({
    mutationFn: (id) => dismissHealth(uid, id),
    onSuccess: () => client.invalidateQueries({ queryKey: ["health", uid] }),
  });
  const { fetchNextPage, refetch } = query;
  const { refetch: syncRefresh } = sync;
  const { mutateAsync: dismissReminder } = dismiss;
  const feed = useMemo(() => {
    const rows = query.data?.pages.flatMap((page) => page.rows) || [];
    return {
      items: rows.map((row) => {
        const kind = row.medication_id
          ? "medications"
          : row.appointment_id
            ? "appointments"
            : "exams";
        const id = row.medication_id || row.appointment_id || row.exam_id;
        return {
          id: `health:${row.id}`,
          readEventAt: row.event_at || row.remind_at,
          title:
            row.medication?.name || row.appointment?.name || row.exam?.name,
          titleKey: `health.${kind}`,
          at: row.remind_at,
          statusKey: row.suppressed_at ? 'pushPrefs.suppressed' : row.delivered_at
            ? "health.notification_sent"
            : preferences?.[NOTIFICATION_TYPES[kind]] === false ? 'pushPrefs.disabled_notice'
            : new Date(row.remind_at).getTime() <= now
              ? "health.notification_due"
              : "health.notification_scheduled",
          onOpen: () => navigate(`health/${kind}/${id}`),
          onDismiss: () => dismissReminder(row.id),
          actions: !row.dismissed_at && new Date(row.remind_at).getTime() <= now ? [
            ...(row.medication_id && new Date(row.scheduled_at).getTime() <= now ? ['take'] : []), 'snooze',
          ].map(action => ({ id: action, labelKey: `notifications.${action}`, onRun: async () => {
            const key = `${row.id}:${row.remind_at}:${action}`;
            if (!commands.current.has(key)) commands.current.set(key, createNotificationIntent(uid, row, action));
            const result = await runHealthNotificationAction(uid, commands.current.get(key));
            commands.current.delete(key);
            for (const key of [['health', uid, 'notification-feed'], ['health', uid, 'reminders'], ['health', uid, 'doses'], ['treatments', uid], ['my-day', uid]]) client.invalidateQueries({ queryKey: key });
            return result;
          } })) : [],
        };
      }),
      count: query.data?.pages[0]?.total ?? rows.length,
      lowerBound: query.data?.pages[0]?.total == null && !!query.hasNextPage,
      loading: sync.isLoading || query.isLoading,
      error: sync.isError || query.isError,
      hasMore: query.hasNextPage,
      loadMore: () => fetchNextPage(),
      fetching: query.isFetchingNextPage,
      refresh: () => {
        syncRefresh();
        refetch();
      },
    };
  }, [
    now,
    preferences,
    uid,
    client,
    query.data,
    query.isLoading,
    query.isError,
    query.hasNextPage,
    query.isFetchingNextPage,
    fetchNextPage,
    refetch,
    sync.isLoading,
    sync.isError,
    syncRefresh,
    navigate,
    dismissReminder,
  ]);
  usePublishFeed("health", feed, publish);
  return null;
}

export function FinanceNotificationSource({ user, navigate, publish, today, active = true, preferences = NOTIFICATION_DEFAULTS, readState = EMPTY_NOTIFICATION_READS, readReady = true }) {
  const advanceDays=preferences?.finance_reminder_days ?? 3;
  const readBefore = readState?.watermarks?.minhasfinancas;
  const query = useQuery({
    queryKey: ["mf-global-notifications", user.id, today, advanceDays, readBefore || ""],
    queryFn: () => loadFinanceNotifications(user.id, today, advanceDays, ...(readBefore ? [readBefore] : [])),
    enabled: preferences !== null && readReady,
    staleTime: 60000,
    gcTime: 0,
    refetchInterval: active ? 60000 : 300000,
    retry: 1,
  });
  const refreshOnOpen = query.refetch;
  useRefreshOnOpen(active, preferences !== null && readReady, refreshOnOpen);
  const unreadRows = useMemo(() => (query.data?.reminders || []).filter(row => !notificationIsRead(readState, "minhasfinancas", `minhasfinancas:${row.key}`, notificationEventAt(today, row.updated_at))), [query.data, readState, today]);
  const feed = useMemo(
    () => ({
      items: unreadRows.slice(0, 60).map((row) => ({
        id: `minhasfinancas:${row.key}`,
        readEventAt: notificationEventAt(today, row.updated_at),
        title: row.kind === "invoice_closed" ? undefined : row.description,
        titleKey: "minhasfinancas.rem_invoice_title",
        titleParams: { card: row.cardName },
        at: `${row.dueISO || row.closeISO}T12:00:00`,
        dateOnly: true,
        amount: {
          value: row.kind === "invoice_closed" ? row.total : row.amount,
          currency: row.currency,
        },
        statusParams: {count:advanceDays},
        statusKey: row.kind === "upcoming" ? "pushPrefs.finance_upcoming" : `minhasfinancas.${{ overdue: "rem_overdue", today: "rem_today", upcoming: "rem_upcoming", invoice_closed: "rem_invoice_closed" }[row.kind]}`,
        onOpen: () => {
          if (row.dueISO) writeMonthKey(row.dueISO.slice(0, 7));
          navigate(
            row.kind === "invoice_closed"
              ? "minhasfinancas/cards"
              : "minhasfinancas/transactions",
          );
        },
      })),
      count: unreadRows.length,
      lowerBound: !!query.data?.hasMore,
      loading: preferences === null || query.isLoading,
      error: query.isError,
      refresh: query.refetch,
      moreInModule: !!query.data?.hasMore || unreadRows.length > 60,
    }),
    [query.data, query.isLoading, query.isError, query.refetch, navigate, preferences, advanceDays, today, unreadRows],
  );
  usePublishFeed("minhasfinancas", feed, publish);
  return null;
}
