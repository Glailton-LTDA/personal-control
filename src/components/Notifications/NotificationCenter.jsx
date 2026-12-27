import React, { useCallback, useEffect, useId, useState, useRef } from "react";
import { Bell, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import AppModal from "../AppModal";
import { useNotificationReads } from "../../hooks/useNotificationReads";
import { notificationSources } from "./registry";
import "./NotificationCenter.css";

export default function NotificationCenter(props) {
  return props.user?.id ? (
    <OwnerNotificationCenter key={props.user.id} {...props} />
  ) : null;
}
function OwnerNotificationCenter({
  user,
  navigate,
  showValues = true,
  modules,
  preferences,
  sources = notificationSources,
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const reads = useNotificationReads(
    user.id,
    sources.some((source) => !modules || modules.includes(source.id)),
  );
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const countId = useId();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [feeds, setFeeds] = useState({});
  const [busy, setBusy] = useState(null);
  const flight = useRef(false);
  const [result, setResult] = useState(null);
  const [actionError, setActionError] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const publish = useCallback(
    (id, feed) =>
      setFeeds((previous) =>
        previous[id] === feed ? previous : { ...previous, [id]: feed },
      ),
    [],
  );
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const enabled = sources.filter(
    (source) => !modules || modules.includes(source.id),
  );
  const loading =
    reads.isPending ||
    reads.isFetching ||
    enabled.some((source) => !feeds[source.id] || feeds[source.id].loading);
  const total = enabled.reduce(
    (sum, source) =>
      sum + (feeds[source.id]?.error ? 0 : feeds[source.id]?.count || 0),
    0,
  );
  const partial = enabled.some(
    (source) => feeds[source.id]?.lowerBound || feeds[source.id]?.error,
  );
  const selected =
    filter === "all" || enabled.some((source) => source.id === filter)
      ? filter
      : "all";
  const visible = enabled.filter(
    (source) => selected === "all" || source.id === selected,
  );
  const close = () => {
    setOpen(false);
    setResult(null);
    setActionError(false);
  };
  const dismiss = async (item, action = item.onDismiss) => {
    if (flight.current) return;
    flight.current = true;
    setResult(null);
    setBusy(item.id);
    setActionError(false);
    try {
      const value = await action();
      if (value)
        setResult(
          ["taken", "snoozed", "already_handled"].includes(value)
            ? value
            : "action_done",
        );
    } catch {
      setActionError(true);
    } finally {
      flight.current = false;
      setBusy(null);
    }
  };
  const markRead = async (item, source, openItem = false) => {
    if (flight.current) return;
    flight.current = true;
    setBusy(item?.id || "all");
    setActionError(false);
    setResult(null);
    try {
      await reads.mark(
        item
          ? {
              items: [
                { source, key: item.id, event_at: item.readEventAt || item.at },
              ],
            }
          : {
              sources: visible.map((row) => row.id),
            },
      );
      if (!alive.current) return;
      if (openItem) {
        close();
        item.onOpen();
      } else setResult(item ? "marked_read" : "all_marked_read");
    } catch (error) {
      if (alive.current)
        setActionError(
          error.message === "notifications.read_limit"
            ? "read_limit"
            : "read_error",
        );
    } finally {
      flight.current = false;
      if (alive.current) setBusy(null);
    }
  };
  const badge =
    total === 0 && partial
      ? "•"
      : total > 99
        ? "99+"
        : `${total}${partial ? "+" : ""}`;
  if (!user?.id) return null;
  return (
    <>
      {enabled.map(({ id, Source }) =>
        React.createElement(Source, {
          key: id,
          user,
          preferences,
          active: open,
          client,
          navigate,
          publish,
          today,
          now: now.getTime(),
          readState: reads.data,
          readReady: reads.isSuccess && !reads.isFetching,
        }),
      )}
      <button
        type="button"
        className="icon-btn notification-center-trigger"
        data-testid="global-notifications-bell"
        aria-label={t("notifications.title")}
        title={t("notifications.title")}
        aria-describedby={
          !loading && (total > 0 || partial) ? countId : undefined
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (enabled.length) reads.refresh().catch(() => {});
          setOpen(true);
          setActionError(false);
        }}
      >
        <Bell size={20} />
        {!loading && (total > 0 || partial) && (
          <span
            className="notification-center-count"
            id={countId}
            aria-live="polite"
            aria-label={t(
              partial && total === 0
                ? "notifications.count_unknown"
                : partial
                  ? "notifications.count_more"
                  : "notifications.count",
              { count: total },
            )}
          >
            {badge}
          </span>
        )}
      </button>
      {open && (
        <AppModal
          title={t("notifications.title")}
          aria-describedby={
            !loading && (total > 0 || partial) ? countId : undefined
          }
          closeLabel={t("notifications.close")}
          onClose={close}
          className="notification-center-panel"
        >
          <p className="notification-center-hint">{t("notifications.hint")}</p>
          <div className="notification-center-readbar">
            <button
              type="button"
              className="btn-secondary"
              disabled={
                loading ||
                !reads.isSuccess ||
                !!busy ||
                !visible.some(
                  (source) =>
                    feeds[source.id]?.count || feeds[source.id]?.lowerBound,
                )
              }
              onClick={() => markRead()}
            >
              {t("notifications.mark_all_read")}
            </button>
          </div>
          {reads.isError && (
            <div role="alert">
              <p>{t("notifications.read_error")}</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => reads.refetch()}
              >
                {t("notifications.retry")}
              </button>
            </div>
          )}
          <div
            className="notification-center-filters"
            role="group"
            aria-label={t("notifications.filter")}
          >
            {[{ id: "all", labelKey: "notifications.all" }, ...enabled].map(
              (source) => (
                <button
                  type="button"
                  key={source.id}
                  className="btn-secondary"
                  aria-pressed={selected === source.id}
                  onClick={() => {
                    setFilter(source.id);
                    setActionError(false);
                  }}
                >
                  {t(source.labelKey)}
                </button>
              ),
            )}
          </div>
          {result && <p role="status">{t(`notifications.${result}`)}</p>}
          {actionError && (
            <p role="alert" className="notification-center-error">
              {t(
                typeof actionError === "string"
                  ? `notifications.${actionError}`
                  : "notifications.action_error",
              )}
            </p>
          )}
          {!enabled.length && <p>{t("notifications.empty")}</p>}
          {visible.map((source) => {
            const feed = feeds[source.id];
            return (
              <section
                className="notification-center-source"
                key={source.id}
                aria-label={t(source.labelKey)}
              >
                <header>
                  <h3>{t(source.labelKey)}</h3>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => feed?.refresh()}
                    disabled={!feed || feed.loading}
                  >
                    {t("notifications.refresh")}
                  </button>
                </header>
                {!feed || feed.loading ? (
                  <p role="status">
                    <Loader2 size={18} /> {t("notifications.loading")}
                  </p>
                ) : feed.error ? (
                  <div role="alert">
                    <p>{t("notifications.source_error")}</p>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={feed.refresh}
                    >
                      {t("notifications.retry")}
                    </button>
                  </div>
                ) : (
                  <>
                    {!feed.items.length && <p>{t("notifications.empty")}</p>}
                    <ul>
                      {feed.items.map((item) => (
                        <li
                          key={item.id}
                          data-testid={`notification-${item.id}`}
                        >
                          <strong>
                            {item.title || t(item.titleKey, item.titleParams)}
                          </strong>
                          <span className="notification-center-status">
                            {t(item.statusKey, item.statusParams)}
                          </span>
                          <time dateTime={item.at}>
                            {new Intl.DateTimeFormat(i18n.language, {
                              dateStyle: "medium",
                              ...(item.dateOnly ? {} : { timeStyle: "short" }),
                            }).format(new Date(item.at))}
                          </time>
                          {item.amount && (
                            <b className="notification-center-amount">
                              {showValues
                                ? new Intl.NumberFormat(i18n.language, {
                                    style: "currency",
                                    currency: item.amount.currency || "BRL",
                                  }).format(item.amount.value)
                                : "•••"}
                            </b>
                          )}
                          <div className="notification-center-actions">
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={
                                !!busy || !reads.isSuccess || reads.isFetching
                              }
                              onClick={() => markRead(item, source.id, true)}
                            >
                              {t("notifications.open")}
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={
                                !!busy || !reads.isSuccess || reads.isFetching
                              }
                              onClick={() => markRead(item, source.id)}
                            >
                              {t("notifications.mark_read")}
                            </button>
                            {item.actions?.map((action) => (
                              <button
                                key={action.id}
                                type="button"
                                className="btn-secondary"
                                disabled={!!busy}
                                onClick={() => dismiss(item, action.onRun)}
                              >
                                {t(action.labelKey)}
                              </button>
                            ))}
                            {item.onDismiss && (
                              <button
                                type="button"
                                className="btn-secondary"
                                disabled={!!busy}
                                onClick={() => dismiss(item)}
                              >
                                {t("notifications.dismiss")}
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    {feed.hasMore && (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={feed.fetching}
                        onClick={feed.loadMore}
                      >
                        {t("notifications.load_more")}
                      </button>
                    )}
                    {feed.moreInModule && (
                      <p className="notification-center-hint">
                        {t("notifications.more_in_module")}
                      </p>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </AppModal>
      )}
    </>
  );
}
