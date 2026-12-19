import ActionBar from "../ui/ActionBar";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { motion as Motion, AnimatePresence } from "framer-motion";
import {
  Car,
  Plus,
  Wrench,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Clock,
  Edit2,
  Users,
  Mail,
  Share2,
  MessageSquare,
  Eye,
  EyeOff,
  Filter,
  FileText,
  LayoutDashboard,
  Trash2,
  User,
  Send,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { supabase } from "../../lib/supabase";
import { confirmToast } from "../../lib/toast";
import toast from "react-hot-toast";
import CarModal from "./CarModal";
import ServiceTemplatesManager from "./ServiceTemplatesManager";
import CarSharesManager from "./CarSharesManager";

import { useQueryClient } from "@tanstack/react-query";
import CarMaintenancePanel from "./CarMaintenancePanel";
import CarServiceHistory from "./CarServiceHistory";
import CarRevisionHistory from "./CarRevisionHistory";
import { carQueryKey } from "../../hooks/useCarMaintenance";

const CAR_FIELDS =
  "id,user_id,name,plate,renavam,current_km,created_at,is_hidden,manufacturer,model,model_year,engine,manual_url";
const CAR_SHARE_FIELDS = `id,shared_by,shared_with_email,permission,status,created_at,car_id(${CAR_FIELDS})`;

export default function MyCars(props) {
  if (!props.user?.id) return null;
  return <MyCarsAuthenticated key={props.user.id} {...props} />;
}
function MyCarsAuthenticated({ user, refreshKey, mode = "list" }) {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const [cars, setCars] = useState([]);
  const [sharedCars, setSharedCars] = useState([]);
  const [activeShares, setActiveShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const requests = useRef(null),
    alive = useRef(true),
    lists = useRef({ own: [], incoming: [], outgoing: [], offset: 0 });
  const [hasMoreCars, setHasMoreCars] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      requests.current?.abort();
    };
  }, []);
  const [selectedCar, setSelectedCar] = useState(null);
  const [createdRevision, setCreatedRevision] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalType, setModalType] = useState("add_car");
  const [activeSubTab, setActiveSubTab] = useState(() => {
    return localStorage.getItem("personal-control-car-subtab") || "summary";
  });
  const [showHidden, setShowHidden] = useState(false);

  const [serviceTemplates, setServiceTemplates] = useState([]);

  const [invitations, setInvitations] = useState([]);

  useEffect(() => {
    localStorage.setItem("personal-control-car-subtab", activeSubTab);
  }, [activeSubTab]);

  const fetchServiceTemplates = useCallback(async () => {
    if (!alive.current) return;
    try {
      const data = await queryClient.fetchQuery({
        queryKey: ["car-templates", user.id],
        staleTime: 300000,
        queryFn: async () => {
          const result = await supabase
            .from("car_service_templates")
            .select(
              "id,description,km_milestone,user_id,interval_km,interval_months",
            )
            .order("id")
            .limit(501);
          if (result.error) throw new Error("carCare.error");
          return result.data || [];
        },
      });
      if (alive.current) setServiceTemplates(data);
    } catch {
      if (alive.current) setServiceTemplates([]);
    }
  }, [queryClient, user.id]);

  const fetchCars = useCallback(
    async (more = false) => {
      if (!alive.current) return;
      const offset = more ? lists.current.offset + 200 : 0;
      requests.current?.abort();
      const controller = new AbortController();
      requests.current = controller;
      setLoading(true);
      setFetchError(false);
      try {
        const [owned, incoming, outgoing] = await Promise.all([
          supabase
            .from("cars")
            .select(CAR_FIELDS)
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .order("id")
            .range(offset, offset + 200)
            .abortSignal(controller.signal),
          user.email
            ? supabase
                .from("car_shares")
                .select(CAR_SHARE_FIELDS)
                .eq("shared_with_email", user.email)
                .in("status", ["ACCEPTED", "PENDING"])
                .order("id")
                .range(offset, offset + 200)
                .abortSignal(controller.signal)
            : Promise.resolve({ data: [] }),
          mode === "admin"
            ? supabase
                .from("car_shares")
                .select(CAR_SHARE_FIELDS)
                .eq("shared_by", user.id)
                .order("id")
                .range(offset, offset + 200)
                .abortSignal(controller.signal)
            : Promise.resolve({ data: [] }),
        ]);
        if (controller.signal.aborted || !alive.current) return;
        if ([owned, incoming, outgoing].some((result) => result.error))
          throw new Error("carCare.error");
        const chunks = [
          owned.data || [],
          incoming.data || [],
          outgoing.data || [],
        ];
        setHasMoreCars(chunks.some((rows) => rows.length > 200));
        const all = {
          offset,
          own: [...(more ? lists.current.own : []), ...chunks[0].slice(0, 200)],
          incoming: [
            ...(more ? lists.current.incoming : []),
            ...chunks[1].slice(0, 200),
          ],
          outgoing: [
            ...(more ? lists.current.outgoing : []),
            ...chunks[2].slice(0, 200),
          ],
        };
        lists.current = all;
        const own = all.own,
          shared = all.incoming
            .filter((row) => row.status === "ACCEPTED" && row.car_id)
            .map((row) => ({
              ...row.car_id,
              _canWrite: row.permission === "WRITE",
            }));
        setCars(own);
        setSharedCars(shared);
        setInvitations(all.incoming.filter((row) => row.status === "PENDING"));
        setActiveShares(all.outgoing);
        const requested = new URLSearchParams(window.location.search).get(
            "car",
          ),
          available = [...own, ...shared];
        setSelectedCar(
          (current) =>
            available.find((c) => c.id === (requested || current?.id)) ||
            available.find((c) => !c.is_hidden) ||
            available[0] ||
            null,
        );
      } catch {
        if (!controller.signal.aborted && alive.current) setFetchError(true);
      } finally {
        if (!controller.signal.aborted && alive.current) setLoading(false);
      }
    },
    [user.id, user.email, mode],
  );

  useEffect(() => {
    const select = (event) => {
      if (event.detail?.userId !== user.id) return;
      const car = [...cars, ...sharedCars].find(
        (row) => row.id === event.detail.carId,
      );
      if (car) {
        setSelectedCar(car);
        setActiveSubTab("summary");
      }
    };
    window.addEventListener("pc-select-car", select);
    return () => window.removeEventListener("pc-select-car", select);
  }, [cars, sharedCars, user.id]);

  useEffect(() => {
    fetchCars();
    fetchServiceTemplates();
  }, [refreshKey, fetchCars, fetchServiceTemplates]);

  useEffect(() => {
    const handleAddCar = () => {
      setModalType("add_car");
      setIsModalOpen(true);
    };
    window.addEventListener("open-add-car-modal", handleAddCar);
    return () => window.removeEventListener("open-add-car-modal", handleAddCar);
  }, []);

  async function handleAcceptInvitation(inviteId) {
    const { error } = await supabase
      .from("car_shares")
      .update({ status: "ACCEPTED" })
      .eq("id", inviteId);

    if (!error) {
      toast.success(t("cars.success.invite_accepted", "Convite aceito!"));
      fetchCars();
    }
  }

  async function handleRejectInvitation(inviteId) {
    const { error } = await supabase
      .from("car_shares")
      .update({ status: "REJECTED" })
      .eq("id", inviteId);

    if (!error) {
      toast.success(t("cars.success.invite_rejected", "Convite recusado."));
      fetchCars();
    }
  }

  async function handleRevokeShare(shareId) {
    confirmToast(
      t("cars.confirm.revoke_share", "Revogar acesso deste usuário?"),
      async () => {
        const { error } = await supabase
          .from("car_shares")
          .delete()
          .eq("id", shareId);

        if (!error) {
          toast.success(t("cars.success.share_revoked", "Acesso revogado"));
          fetchCars();
        }
      },
      { danger: true },
    );
  }

  async function handleDeleteCar(carId) {
    confirmToast(
      t(
        "cars.confirm.delete_car",
        "Tem certeza que deseja excluir este veículo? Todos os dados de manutenção serão perdidos.",
      ),
      async () => {
        const { error } = await supabase.from("cars").delete().eq("id", carId);
        if (!error) {
          toast.success(t("cars.success.car_deleted", "Veículo excluído"));
          setSelectedCar(null);
          fetchCars();
        }
      },
      { danger: true },
    );
  }

  async function handleToggleArchive(car) {
    const { error } = await supabase
      .from("cars")
      .update({ is_hidden: !car.is_hidden })
      .eq("id", car.id);

    if (!error) {
      toast.success(
        car.is_hidden
          ? t("cars.success.car_restored", "Veículo restaurado")
          : t("cars.success.car_archived", "Veículo arquivado"),
      );
      if (!car.is_hidden) setSelectedCar(null);
      fetchCars();
    } else {
      toast.error(
        t("common.error_updating", "Erro ao atualizar status do veículo."),
      );
    }
  }

  if (fetchError)
    return (
      <div role="alert">
        <p>{t("carCare.error")}</p>
        <button className="btn-secondary" onClick={() => fetchCars()}>
          {t("carCare.retry")}
        </button>
      </div>
    );

  if (mode === "admin") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
        <div className="glass-card" style={{ padding: "2rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              marginBottom: "1.5rem",
            }}
          >
            <div
              className="cat-icon-wrap"
              style={{
                "--cat-color": "var(--primary)",
                width: 44,
                height: 44,
                borderRadius: 12,
              }}
            >
              <Filter size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: "1.15rem", fontWeight: 800, margin: 0 }}>
                {t("cars.admin.prefs_title")}
              </h3>
              <p
                style={{
                  fontSize: "0.85rem",
                  color: "var(--text-muted)",
                  margin: 0,
                }}
              >
                {t("cars.admin.prefs_desc")}
              </p>
            </div>
          </div>

          <div
            onClick={() => setShowHidden(!showHidden)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              padding: "1.25rem",
              background: "var(--card-action-bg)",
              borderRadius: "16px",
              cursor: "pointer",
              border: "1px solid var(--glass-border)",
              transition: "all 0.2s",
            }}
          >
            <input
              type="checkbox"
              checked={showHidden}
              onChange={() => {}}
              style={{ width: "20px", height: "20px", cursor: "pointer" }}
            />
            <div>
              <p style={{ fontWeight: 800, fontSize: "0.95rem", margin: 0 }}>
                {t("cars.admin.show_archived")}
              </p>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "var(--text-muted)",
                  margin: 0,
                }}
              >
                {t("cars.admin.show_archived_desc")}
              </p>
            </div>
          </div>
        </div>

        <div className="glass-card" style={{ padding: "2rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              marginBottom: "1.5rem",
            }}
          >
            <div
              className="cat-icon-wrap"
              style={{
                "--cat-color": "var(--pending)",
                width: 44,
                height: 44,
                borderRadius: 12,
              }}
            >
              <EyeOff size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: "1.15rem", fontWeight: 800, margin: 0 }}>
                {t("cars.admin.archived_title")}
              </h3>
              <p
                style={{
                  fontSize: "0.85rem",
                  color: "var(--text-muted)",
                  margin: 0,
                }}
              >
                {t("cars.admin.archived_desc")}
              </p>
            </div>
          </div>

          <div
            style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}
          >
            {cars.filter((c) => c.is_hidden).length === 0 &&
            sharedCars.filter((c) => c.is_hidden).length === 0 ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "3rem",
                  color: "var(--text-muted)",
                  background: "var(--card-action-bg)",
                  borderRadius: "16px",
                }}
              >
                <Car size={48} style={{ opacity: 0.1, marginBottom: "1rem" }} />
                <p style={{ margin: 0 }}>{t("cars.admin.no_archived")}</p>
              </div>
            ) : (
              <>
                {cars
                  .filter((c) => c.is_hidden)
                  .map((car) => (
                    <div
                      key={car.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "1.25rem",
                        background: "var(--card-action-bg)",
                        borderRadius: "16px",
                        border: "1px solid var(--glass-border)",
                      }}
                    >
                      <div>
                        <p
                          style={{
                            fontWeight: 800,
                            fontSize: "1rem",
                            margin: 0,
                            color: "var(--text-main)",
                          }}
                        >
                          {car.name}
                        </p>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            margin: 0,
                          }}
                        >
                          {car.plate} • {car.make} {car.model}
                        </p>
                      </div>
                      <button
                        className="btn-secondary"
                        onClick={() => handleToggleArchive(car)}
                        style={{ padding: "8px 16px", fontSize: "0.85rem" }}
                      >
                        <Eye size={16} /> {t("cars.admin.restore")}
                      </button>
                    </div>
                  ))}
                {sharedCars
                  .filter((c) => c.is_hidden)
                  .map((car) => (
                    <div
                      key={car.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "1.25rem",
                        background: "var(--card-action-bg)",
                        borderRadius: "16px",
                        border: "1px solid var(--glass-border)",
                      }}
                    >
                      <div>
                        <p
                          style={{
                            fontWeight: 800,
                            fontSize: "1rem",
                            margin: 0,
                            color: "var(--text-main)",
                          }}
                        >
                          {car.name}{" "}
                          <span
                            style={{
                              fontSize: "0.65rem",
                              color: "var(--primary)",
                              background: "rgba(99,102,241,0.1)",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              marginLeft: "0.5rem",
                            }}
                          >
                            {t("common.shared", "Compartilhado")}
                          </span>
                        </p>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            margin: 0,
                          }}
                        >
                          {car.plate}
                        </p>
                      </div>
                      <button
                        className="btn-secondary"
                        onClick={() => handleToggleArchive(car)}
                        style={{ padding: "8px 16px", fontSize: "0.85rem" }}
                      >
                        <Eye size={16} /> {t("cars.admin.restore")}
                      </button>
                    </div>
                  ))}
              </>
            )}
          </div>
        </div>

        <ServiceTemplatesManager user={user} />
        {hasMoreCars && (
          <button className="btn-secondary" onClick={() => fetchCars(true)}>
            {t("carCare.more_vehicles")}
          </button>
        )}
        <CarSharesManager
          activeShares={activeShares}
          onRevoke={handleRevokeShare}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "4rem",
          gap: "1rem",
        }}
      >
        <Car
          size={48}
          className="animate-spin"
          style={{ color: "var(--primary)", opacity: 0.5 }}
        />
        <span style={{ fontWeight: 600, color: "var(--text-muted)" }}>
          {t("cars.loading")}
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="my-cars-container"
      style={{ display: "flex", flexDirection: "column", gap: "2rem" }}
    >
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "2.5rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <div
            className="cat-icon-wrap"
            style={{ "--cat-color": "var(--primary)" }}
          >
            <Car size={24} />
          </div>
          <h2 style={{ fontSize: "1.75rem", fontWeight: 800, margin: 0 }}>
            {t("cars.title")}
          </h2>
        </div>
        <button
          onClick={() => {
            setModalType("add_car");
            setIsModalOpen(true);
          }}
          className="btn-primary"
          aria-label={t("cars.add_car")}
        >
          <Plus size={18} />{" "}
          <span className="car-care-add-label">{t("cars.add_car")}</span>
        </button>
      </header>

      {hasMoreCars && (
        <button className="btn-secondary" onClick={() => fetchCars(true)}>
          {t("carCare.more_vehicles")}
        </button>
      )}
      {invitations.length > 0 && (
        <Motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card"
          style={{
            border: "1px solid var(--primary)",
            background: "rgba(99, 102, 241, 0.05)",
            padding: "1.5rem",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              marginBottom: "1.25rem",
            }}
          >
            <div
              className="cat-icon-wrap"
              style={{
                "--cat-color": "var(--primary)",
                width: 42,
                height: 42,
                borderRadius: 12,
              }}
            >
              <Mail size={24} />
            </div>
            <div>
              <h3 style={{ fontSize: "1.1rem", fontWeight: 800 }}>
                {t("cars.invitations.title")}
              </h3>
              <p style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                {t("cars.invitations.desc")}
              </p>
            </div>
          </div>
          <div
            style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}
          >
            {invitations.map((invite) => (
              <div
                key={invite.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "1rem",
                  background: "var(--card-action-bg)",
                  borderRadius: "14px",
                  border: "1px solid var(--glass-border)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                  }}
                >
                  <Car size={18} className="text-primary" />
                  <span style={{ fontWeight: 700 }}>
                    {invite.car_id.name}{" "}
                    <small style={{ opacity: 0.6, fontWeight: 500 }}>
                      ({invite.car_id.plate})
                    </small>
                  </span>
                </div>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    className="btn-primary"
                    onClick={() => handleAcceptInvitation(invite.id)}
                    style={{
                      padding: "8px 16px",
                      fontSize: "0.8rem",
                      height: "36px",
                    }}
                  >
                    {t("common.accept")}
                  </button>
                  <button
                    className="action-btn danger"
                    onClick={() => handleRejectInvitation(invite.id)}
                  >
                    <XCircle size={18} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Motion.div>
      )}

      {selectedCar ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
          <div
            className="glass-card car-section-tabs"
            style={{
              padding: "0.5rem",
              marginBottom: "2.5rem",
              display: "flex",
              gap: "0.5rem",
            }}
          >
            {[
              {
                id: "summary",
                label: t("cars.tabs.summary"),
                icon: LayoutDashboard,
              },
              {
                id: "revision",
                label: t("carCare.revisions_tab"),
                icon: Wrench,
              },
              {
                id: "services",
                label: t("carCare.revision_filter_service"),
                icon: Wrench,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                className={`tab-btn ${activeSubTab === tab.id ? "active" : ""}`}
                onClick={() => setActiveSubTab(tab.id)}
              >
                <tab.icon size={16} /> {tab.label}
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait">
            <Motion.div
              key={activeSubTab}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
            >
              {activeSubTab === "revision" ? (
                <CarRevisionHistory
                  key={`${user.id}-${selectedCar.id}`}
                  user={user}
                  car={selectedCar}
                  templates={serviceTemplates}
                  initialServiceId={
                    createdRevision?.carId === selectedCar.id
                      ? createdRevision.id
                      : null
                  }
                  onInitialConsumed={() => setCreatedRevision(null)}
                  canWrite={
                    selectedCar.user_id === user.id || selectedCar._canWrite
                  }
                />
              ) : activeSubTab === "services" ? (
                <CarServiceHistory
                  key={selectedCar.id}
                  user={user}
                  car={selectedCar}
                  canWrite={
                    selectedCar.user_id === user.id || selectedCar._canWrite
                  }
                />
              ) : (
                <>
                  <CarMaintenancePanel
                    key={`${selectedCar.id}-${activeSubTab}`}
                    view="summary"
                    user={user}
                    car={selectedCar}
                    cars={[...cars, ...sharedCars].filter(
                      (c) => showHidden || !c.is_hidden,
                    )}
                    onSelect={(car) => {
                      setSelectedCar(car);
                      const url = new URL(window.location.href);
                      url.searchParams.set("car", car.id);
                      window.history.replaceState(null, "", url);
                    }}
                    templates={serviceTemplates}
                    onEdit={() => {
                      setModalType("edit_car");
                      setIsModalOpen(true);
                    }}
                    onDelete={() => handleDeleteCar(selectedCar.id)}
                    onShare={() => {
                      setModalType("share_car");
                      setIsModalOpen(true);
                    }}
                    onArchive={() => handleToggleArchive(selectedCar)}
                    onCarSaved={fetchCars}
                    onRevisionCreated={(id) => {
                      setCreatedRevision({ carId: selectedCar.id, id });
                      setActiveSubTab("revision");
                    }}
                    canWrite={
                      selectedCar.user_id === user.id || selectedCar._canWrite
                    }
                    isOwner={selectedCar.user_id === user.id}
                  />
                </>
              )}
            </Motion.div>
          </AnimatePresence>
        </div>
      ) : (
        <div
          className="glass-card"
          style={{
            padding: "6rem 2rem",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
          }}
        >
          <div
            className="premium-gradient"
            style={{
              width: 80,
              height: 80,
              borderRadius: "24px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "white",
              marginBottom: "2rem",
              opacity: 0.8,
            }}
          >
            <Car size={40} />
          </div>
          <h2
            style={{
              fontSize: "1.5rem",
              fontWeight: 800,
              marginBottom: "0.75rem",
            }}
          >
            {t("cars.empty.title")}
          </h2>
          <p
            style={{
              color: "var(--text-muted)",
              fontSize: "1rem",
              maxWidth: "400px",
              margin: "0 auto 2.5rem",
            }}
          >
            {t("cars.empty.desc")}
          </p>
          <button
            className="btn-primary"
            onClick={() => {
              setModalType("add_car");
              setIsModalOpen(true);
            }}
          >
            <Plus size={20} /> {t("cars.add_car")}
          </button>
        </div>
      )}

      {isModalOpen && (
        <CarModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          type={modalType}
          car={selectedCar}
          user={user}
          onSuccess={() => {
            setIsModalOpen(false);
            if (selectedCar)
              queryClient.invalidateQueries({
                queryKey: carQueryKey(user.id, selectedCar.id),
              });
            fetchCars();
          }}
        />
      )}
    </div>
  );
}
