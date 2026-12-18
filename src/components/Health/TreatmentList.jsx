import React, { useState } from "react";
import { Search, Pill, CalendarCheck, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  useTreatmentList,
  useTreatmentDashboard,
} from "../../hooks/useTreatments";
import { useHealthSearch } from "../../hooks/useHealth";
import { deviceTimeZone } from "../../lib/treatmentEngine";
import {
  HealthEmpty,
  HealthError,
  HealthLoading,
  HealthPagination,
} from "./HealthUI";

import TreatmentCard from "./TreatmentCard";

export default function TreatmentList({
  userId,
  navigate,
  onForm,
  group = "active",
  overview = true,
}) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState("");
  const [statusGroup, setStatusGroup] = useState(group);
  const [page, setPage] = useState(0);
  const prefix = useHealthSearch(search);
  const query = useTreatmentList(userId, { group: statusGroup, prefix, page });
  const dashboard = useTreatmentDashboard(
    userId,
    deviceTimeZone() || "UTC",
    overview,
  );
  const stats = dashboard.data;
  const rows = query.data?.rows || [];
  return (
    <section className="health-section">
      {overview && (
        <div
          className="health-actions"
          role="group"
          aria-label={t("health.status")}
        >
          {["active", "finished", "all"].map((value) => (
            <button
              key={value}
              aria-pressed={statusGroup === value}
              className={
                statusGroup === value ? "btn-primary" : "btn-secondary"
              }
              onClick={() => {
                setStatusGroup(value);
                setPage(0);
              }}
            >
              {t(
                value === "all"
                  ? "health.all"
                  : value === "finished"
                    ? "health.treatment_status_closed"
                    : `health.treatment_status_${value}`,
              )}
            </button>
          ))}
        </div>
      )}
      {overview &&
        (dashboard.isError ? (
          <HealthError query={dashboard} />
        ) : dashboard.isLoading ? (
          <HealthLoading />
        ) : (
          <div className="health-medication-overview">
            <div className="health-overview-active">
              <Pill aria-hidden="true" size={22} />
              <div>
                <span>{t("health.active_treatments")}</span>
                <strong>{stats?.active_count ?? 0}</strong>
                {Boolean(stats?.continuous_count) && (
                  <small>
                    {t("health.continuous_count", {
                      count: stats.continuous_count,
                    })}
                  </small>
                )}
              </div>
            </div>
            <div className="health-overview-today">
              <CalendarCheck aria-hidden="true" size={22} />
              <div>
                <span>{t("health.today_doses")}</span>
                <strong>
                  {t("health.today_progress", {
                    taken: stats?.today?.taken ?? 0,
                    planned: stats?.today?.planned ?? 0,
                  })}
                </strong>
              </div>
            </div>
            <div className="health-overview-next">
              <Clock aria-hidden="true" size={22} />
              <div>
                <span>{t("health.next_dose")}</span>
                <strong>
                  {stats?.next?.scheduled_at
                    ? new Intl.DateTimeFormat(i18n.language, {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: stats.timezone || deviceTimeZone() || "UTC",
                      }).format(new Date(stats.next.scheduled_at))
                    : t("health.no_date")}
                </strong>
                {stats?.next?.name && <small>{stats.next.name}</small>}
              </div>
            </div>
          </div>
        ))}
      {overview && (
        <label className="health-search-wrap">
          <Search size={18} />
          <input
            aria-label={t("health.search")}
            placeholder={t("health.search")}
            maxLength={120}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </label>
      )}
      {query.isLoading ? (
        <HealthLoading />
      ) : query.isError ? (
        <HealthError query={query} />
      ) : !rows.length ? (
        <HealthEmpty />
      ) : (
        <div
          className={
            overview ? "health-list health-medication-list" : "health-list"
          }
        >
          {rows.map((record) => (
            <TreatmentCard
              key={record.id}
              compact={!overview}
              record={record}
              userId={userId}
              navigate={navigate}
              onForm={onForm}
            />
          ))}
        </div>
      )}
      <HealthPagination
        page={page}
        hasNext={Boolean(query.data?.has_more)}
        onPage={setPage}
      />
    </section>
  );
}
