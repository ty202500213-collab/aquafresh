import { useEffect, useMemo, useState } from "react";
import { api, type CrewMember, type GallonStock, type TripCandidate, type TripDetail, type TripSummary, type VehicleType } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import {
  DAMAGE_LABELS, FAIL_LABELS, PAYMENT_SHORT, REMIT_LABELS, REMIT_TONE, STATUS_LABELS, TRIP_STATUS_LABELS, stopEmpties, stopLabel, stopText, TRIP_STATUS_TONE, addDays, fmtDateTime, fmtDay, fmtPhone, fmtTime, peso, telLink, today, crewText, plural, VEHICLE_LABELS, VEHICLE_CAPACITY } from "../lib/format";
import { navigate, setQuery, useRoute } from "../lib/router";
import { Icon } from "../ui/Icon";
import {
  Alert, Badge, Button, Checkbox, EmptiesBadge, EmptyState, Input, KeyValue, LoadError, Modal, Select, Segmented, Spinner, Textarea, useConfirm, useToast, Avatar,
} from "../ui/kit";
import { RouteMap } from "../ui/Map";
import { useActiveBranch, useAdmin } from "./AdminApp";
import { StopActions } from "../driver/StopActions";

export function Trips() {
  const { branchId, isManager } = useAdmin();
  const { query } = useRoute();
  const date = query.get("date") ?? "";
  const status = query.get("status") ?? "";
  const list = useResource(
    () => api.trips({ branch_id: branchId, date: date || undefined, status, from: date ? undefined : addDays(today(), -7), to: date ? undefined : addDays(today(), 7) }),
    [branchId, date, status],
    30000,
  );
  const newOpen = query.get("new") === "1";

  const groups = useMemo(() => {
    const g = new Map<string, TripSummary[]>();
    for (const t of list.data?.trips ?? []) g.set(t.trip_date, [...(g.get(t.trip_date) ?? []), t]);
    return [...g.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [list.data]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">DISPATCH</span>
          <h1>Trips</h1>
          <p className="muted">Plan each load on a truck or tricycle, assign crew and follow each stop.</p>
        </div>
        {isManager && <div className="head-actions"><Button icon="plus" onClick={() => setQuery({ new: 1 })}>Plan a trip</Button></div>}
      </div>
      <div className="filter-bar">
        <input type="date" value={date} onChange={(e) => setQuery({ date: e.target.value })} aria-label="Trip date" />
        <Button size="sm" variant={date === today() ? "primary" : "secondary"} onClick={() => setQuery({ date: today() })}>Today</Button>
        <Button size="sm" variant={date === addDays(today(), 1) ? "primary" : "secondary"} onClick={() => setQuery({ date: addDays(today(), 1) })}>Tomorrow</Button>
        <select value={status} onChange={(e) => setQuery({ status: e.target.value })} aria-label="Status">
          <option value="">All statuses</option>
          <option value="planned">Planned</option>
          <option value="on_the_way">On the way</option>
          <option value="completed">Completed</option>
          <option value="unremitted">Needs remittance</option>
          <option value="cancelled">Cancelled</option>
        </select>
        {(date || status) && <button type="button" className="link-btn" onClick={() => setQuery({ date: null, status: null })}>Clear</button>}
      </div>

      {list.loading && !list.data ? <Spinner /> : list.error ? <LoadError error={list.error} onRetry={list.reload} /> : !groups.length ? (
        <EmptyState icon="truck" title="No trips found" action={isManager ? <Button icon="plus" onClick={() => setQuery({ new: 1 })}>Plan a trip</Button> : undefined}>
          {date ? `Nothing scheduled on ${fmtDay(date)}.` : "No trips in the last or next 7 days."}
        </EmptyState>
      ) : (
        groups.map(([d, trips]) => (
          <section key={d} className="trip-day">
            <h2 className="day-heading">{d === today() ? "Today" : d === addDays(today(), 1) ? "Tomorrow" : fmtDay(d)}</h2>
            <div className="trip-grid">
              {trips.map((t) => <TripCard key={t.id} t={t} showBranch={branchId === null} />)}
            </div>
          </section>
        ))
      )}

      {isManager && newOpen && (
        <TripFormModal
          onClose={() => setQuery({ new: null, order: null, orders: null, branch: null, trip_date: null })}
          preselectOrders={(query.get("orders") ?? query.get("order") ?? "").split(",").map(Number).filter((n) => n > 0)}
          preselectBranch={query.get("branch") ? Number(query.get("branch")) : undefined}
          defaultDate={query.get("trip_date") ?? undefined}
          onSaved={(t) => navigate(`/trips/${t.id}`, true)}
        />
      )}
    </div>
  );
}

function TripCard({ t, showBranch }: { t: TripSummary; showBranch: boolean }) {
  const load = t.deliver_qty;
  const pct = Math.min(100, (load / Math.max(1, t.gallons_capacity)) * 100);
  return (
    <a href={`#/trips/${t.id}`} className="trip-card">
      <div className="trip-card-top">
        <div>
          <strong className="trip-vehicle"><Icon name={t.vehicle_type} size={17} /> Trip {t.trip_no} · {t.truck_name}</strong>
          <small>{t.departure_time ? fmtTime(t.departure_time) : "No time set"}{t.empties_qty ? ` · ${plural(t.empties_qty, "empty")} to swap` : ""}{showBranch && t.branch_name ? ` · ${t.branch_name}` : ""}</small>
        </div>
        <Badge tone={TRIP_STATUS_TONE[t.status]}>{TRIP_STATUS_LABELS[t.status]}</Badge>
      </div>
      <div className="trip-card-crew"><Icon name="user" size={15} /> {crewText(t.crew)}</div>
      <div className="capacity">
        <i className={t.over_capacity ? "over" : ""} style={{ width: `${pct}%` }} />
      </div>
      <div className="trip-card-meta">
        <span>{t.stops_done + t.stops_failed}/{plural(t.stops_count, "stop")}{t.stops_failed ? ` · ${t.stops_failed} failed` : ""}</span>
        <span>{load}/{t.gallons_capacity} gal</span>
      </div>
      <RemitBadge t={t} />
    </a>
  );
}

/** Where a finished trip's cash is: waiting, handed over, received, verified or off. */
function RemitBadge({ t }: { t: TripSummary }) {
  const r = t.remittance;
  if (t.status !== "completed" || t.cash_collected <= 0) return null;
  if (!r) return <Badge tone="warn">Cash to remit {peso(t.cash_collected)}</Badge>;
  if (r.status === "pending") return <Badge tone="warn">Driver handed over {peso(r.submitted_amount ?? 0)} · count it</Badge>;
  if (r.status === "discrepancy" && r.difference !== null) {
    return <Badge tone="bad">Remittance {r.difference < 0 ? "short" : "over"} {peso(Math.abs(r.difference))}</Badge>;
  }
  return (
    <Badge tone={REMIT_TONE[r.status]}>Remittance {REMIT_LABELS[r.status].toLowerCase()}</Badge>
  );
}

// ------------------------------------------------------------------ create / edit

function TripFormModal({ trip, onClose, onSaved, preselectOrders = [], preselectBranch, defaultDate }: {
  trip?: TripDetail; onClose: () => void; onSaved: (t: TripDetail) => void; preselectOrders?: number[]; preselectBranch?: number; defaultDate?: string;
}) {
  const { branches } = useAdmin();
  const active = useActiveBranch();
  const [branchId, setBranchId] = useState<number | null>(trip?.branch_id ?? preselectBranch ?? active?.id ?? (branches.length === 1 ? branches[0].id : null));
  const branch = branches.find((b) => b.id === branchId);
  const [form, setForm] = useState({
    // Default to today while the branch is still open; after closing, plan for tomorrow.
    trip_date: trip?.trip_date ?? (defaultDate && defaultDate >= today() ? defaultDate : today()),
    departure_time: trip?.departure_time ?? "",
    trip_type: trip?.trip_type ?? "mixed",
    vehicle_type: trip?.vehicle_type ?? ("truck" as VehicleType),
    truck_name: trip?.truck_name ?? "Truck 1",
    gallons_capacity: String(trip?.gallons_capacity ?? 50),
    driver_id: String(trip?.driver?.id ?? ""),
  });
  const pickVehicle = (v: VehicleType) => setForm((f) => {
    const was = f.vehicle_type;
    const name = f.truck_name.trim();
    const defaultName = name === "" || new RegExp(`^${VEHICLE_LABELS[was]} \\d+$`, "i").test(name);
    const defaultCap = f.gallons_capacity === "" || Number(f.gallons_capacity) === VEHICLE_CAPACITY[was];
    return {
      ...f,
      vehicle_type: v,
      truck_name: defaultName ? `${VEHICLE_LABELS[v]} ${name.match(/\d+$/)?.[0] ?? 1}` : f.truck_name,
      gallons_capacity: defaultCap ? String(VEHICLE_CAPACITY[v]) : f.gallons_capacity,
    };
  });
  const [helpers, setHelpers] = useState<number[]>(trip?.crew.filter((c) => c.role === "helper").map((c) => c.id) ?? []);
  const [selected, setSelected] = useState<number[]>(preselectOrders);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [cands, setCands] = useState<TripCandidate[] | null>(null);
  const [stock, setStock] = useState<GallonStock | null>(null);
  const [onlyDue, setOnlyDue] = useState(true);
  const save = useAction();

  useEffect(() => {
    if (!branchId) return;
    api.crew(branchId).then((r) => {
      setCrew(r.crew);
      if (!trip) {
        // Suggest whoever drives most often and isn't out on a trip right now.
        const canDrive = r.crew.filter((c) => c.has_login !== false);
        const d = [...canDrive].sort((a, b) => Number(!!a.on_trip) - Number(!!b.on_trip) || (b.trips_driven ?? 0) - (a.trips_driven ?? 0))[0];
        setForm((f) => {
          const driverId = f.driver_id || String(d?.id ?? "");
          // Every free delivery staff member (not the driver, not out on a trip) rides along as a helper by default.
          setHelpers(r.crew.filter((c) => String(c.id) !== driverId && !c.on_trip).map((c) => c.id));
          return { ...f, driver_id: driverId };
        });
      }
    }).catch(() => setCrew([]));
    if (!trip) api.tripCandidates(branchId).then((r) => { setCands(r.orders); setStock(r.gallon_stock); }).catch(() => setCands([]));
  }, [branchId, trip]);

  useEffect(() => {
    if (!branch || trip) return;
    const hhmm = (t: string) => t.slice(0, 5);
    const nowTime = new Date().toTimeString().slice(0, 5);
    // Past closing time with no date chosen yet: move the default to tomorrow.
    if (!defaultDate && form.trip_date === today() && nowTime >= hhmm(branch.close_time)) {
      setForm((f) => ({ ...f, trip_date: addDays(today(), 1), departure_time: "" }));
      return;
    }
    if (form.departure_time) return;
    if (form.trip_date === today() && nowTime > hhmm(branch.first_trip_time)) {
      // Later today: suggest the next quarter hour instead of a time that has already passed.
      const d = new Date(Date.now() + 15 * 60000);
      d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
      setForm((f) => ({ ...f, departure_time: d.toTimeString().slice(0, 5) }));
    } else {
      setForm((f) => ({ ...f, departure_time: branch.first_trip_time }));
    }
  }, [branch, trip, form.departure_time, form.trip_date, defaultDate]);

  const shown = (cands ?? []).filter((c) => !onlyDue || c.preferred_date <= form.trip_date || selected.includes(c.id));
  const sel = (cands ?? []).filter((c) => selected.includes(c.id));
  const swap = sel.reduce((s, c) => s + stopEmpties(c), 0);
  const deliver = sel.filter((c) => c.stop_type === "deliver_full").reduce((s, c) => s + c.qty, 0);
  const cap = Number(form.gallons_capacity) || 0;
  const load = deliver;

  const submit = async () => {
    const body = { ...form, branch_id: branchId, gallons_capacity: Number(form.gallons_capacity), driver_id: Number(form.driver_id) || null, helper_ids: helpers.filter((id) => String(id) !== form.driver_id), order_ids: selected };
    const r = await save.run(() => (trip ? api.updateTrip(trip.id, body) : api.createTrip(body)));
    if (r) onSaved(r.trip);
  };

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Modal open onClose={onClose} size="xl" kicker={trip ? "EDIT TRIP" : "NEW TRIP"} title={trip ? `Trip ${trip.trip_no} · ${fmtDay(trip.trip_date)}` : "Plan a trip"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={submit} disabled={!branchId}>{trip ? "Save changes" : `Create trip${selected.length ? ` with ${selected.length} stop${selected.length > 1 ? "s" : ""}` : ""}`}</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        {!trip && branches.length > 1 && (
          <Select label="Branch" value={branchId ?? ""} onChange={(e) => { setBranchId(Number(e.target.value) || null); setSelected([]); }}>
            <option value="">Choose…</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        )}
        <div className="grid-2">
          {!trip && (
            <div>
              <Input label="Date" type="date" min={today()} value={form.trip_date} error={save.fields.trip_date} onChange={(e) => { set("trip_date", e.target.value); set("departure_time", ""); }} />
              <div className="chip-row" style={{ marginTop: 6, display: "flex", gap: 6 }}>
                <Button size="sm" variant={form.trip_date === today() ? "primary" : "secondary"} onClick={() => { set("trip_date", today()); set("departure_time", ""); }}>Today</Button>
                <Button size="sm" variant={form.trip_date === addDays(today(), 1) ? "primary" : "secondary"} onClick={() => { set("trip_date", addDays(today(), 1)); set("departure_time", ""); }}>Tomorrow</Button>
              </div>
            </div>
          )}
          <Input label="Departure" type="time" value={form.departure_time} error={save.fields.departure_time} onChange={(e) => set("departure_time", e.target.value)} />
        </div>
        <div className="field">
          <span className="field-label">Vehicle</span>
          <Segmented value={form.vehicle_type} onChange={pickVehicle} options={[
            { value: "truck", label: "Truck", icon: "truck" },
            { value: "tricycle", label: "Tricycle", icon: "tricycle" },
          ]} />
        </div>
        <div className="grid-2">
          <Input label="Vehicle name or plate" value={form.truck_name} error={save.fields.truck_name} onChange={(e) => set("truck_name", e.target.value)} />
          <Input label="Capacity (gallons)" inputMode="numeric" value={form.gallons_capacity} error={save.fields.gallons_capacity} onChange={(e) => set("gallons_capacity", e.target.value.replace(/\D/g, ""))} />
        </div>
        <div className="grid-2">
          <Select label="Driver" value={form.driver_id} error={save.fields.driver_id} hint="Hands over the trip's cash" onChange={(e) => {
            const next = e.target.value;
            const prev = Number(form.driver_id);
            // Swapping roles: the old driver stays on the crew as a helper.
            if (prev && helpers.includes(Number(next))) setHelpers((h) => [...h.filter((x) => x !== Number(next)), prev]);
            set("driver_id", next);
          }}>
            <option value="">Choose a driver…</option>
            {crew.filter((c) => c.has_login !== false).map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}{c.on_trip ? " (on a trip now)" : ""}</option>
            ))}
          </Select>
          <div className="field">
            <label>Helpers {!trip && crew.length > 1 && <span className="muted small">· free staff are added; tap to remove</span>}</label>
            <div className="chip-select">
              {crew.filter((c) => String(c.id) !== form.driver_id).map((c) => (
                <button key={c.id} type="button" className={helpers.includes(c.id) ? "on" : ""} onClick={() => setHelpers((h) => (h.includes(c.id) ? h.filter((x) => x !== c.id) : [...h, c.id]))}>
                  {helpers.includes(c.id) && <Icon name="check" size={14} />} {c.full_name}{c.on_trip ? " (on a trip)" : ""}
                </button>
              ))}
              {!crew.some((c) => String(c.id) !== form.driver_id) && <span className="muted small">No other delivery staff at this branch.</span>}
            </div>
          </div>
        </div>

        {!trip && branchId && (
          <div className="stop-picker">
            <div className="stop-picker-head">
              <h3>Stops <span className="muted">· {selected.length} selected</span></h3>
              <Checkbox label="Only orders due by this date" checked={onlyDue} onChange={setOnlyDue} />
            </div>
            <div className={`capacity-meter ${load > cap ? "over" : ""}`}>
              <div className="capacity"><i className={load > cap ? "over" : ""} style={{ width: `${Math.min(100, (load / Math.max(1, cap)) * 100)}%` }} /></div>
              <span>Full gallons {deliver} / {cap} · Empties to swap {swap}</span>
            </div>
            {load > cap && <Alert tone="warn">This load is over the {VEHICLE_LABELS[form.vehicle_type].toLowerCase()}'s {cap}-gallon capacity. Split it into another trip or raise the capacity.</Alert>}
            {stock && swap > stock.filled && (
              <Alert tone="warn">
                The swaps need {swap} filled gallons but the branch has only {stock.filled} ready
                {stock.empty ? ` (${stock.empty} empties waiting to be refilled)` : ""}. Refill on the Inventory page before starting this trip.
              </Alert>
            )}
            {cands === null ? <Spinner /> : !shown.length ? <p className="muted small">No orders waiting for a trip at this branch.</p> : (
              <div className="pick-list">
                {shown.map((c) => (
                  <label key={c.id} className={`pick-row check ${selected.includes(c.id) ? "on" : ""}`}>
                    <input type="checkbox" checked={selected.includes(c.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
                    <span>
                      <strong>{c.order_no} · {c.customer_name}</strong>
                      <small>{stopText(c)} · {c.address}</small>
                      <small>{STATUS_LABELS[c.status]} · due {fmtDay(c.preferred_date)} · {PAYMENT_SHORT[c.payment_method]} {peso(c.total)}</small>
                    </span>
                    <span className="badge-stack">
                      {c.is_express && <Badge tone="bad">Express</Badge>}
                      <Badge tone={stopEmpties(c) ? "info" : "accent"}>{stopLabel(c)}</Badge>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ detail

export function TripPage({ id }: { id: number }) {
  const { isManager, isOwner, user } = useAdmin();
  const trip = useResource(() => api.trip(id).then((r) => r.trip), [id], 20000);
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [remitOpen, setRemitOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const act = useAction();
  const toast = useToast();
  const confirm = useConfirm();

  if (trip.loading && !trip.data) return <Spinner />;
  if (trip.error || !trip.data) return <LoadError error={trip.error} onRetry={trip.reload} />;
  const t = trip.data;

  const run = async (fn: () => Promise<{ trip: TripDetail }>, msg: string) => {
    const r = await act.run(fn);
    if (r) {
      trip.setData(r.trip);
      toast(msg);
    } else toast(act.error || "Action failed", "bad");
  };

  const move = (idx: number, dir: -1 | 1) => {
    const ids = t.stops.map((s) => s.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    void run(() => api.reorderStops(t.id, ids), "Stop order updated");
  };

  const load = t.deliver_qty;
  const editable = isManager && t.status === "planned";

  return (
    <div className="page">
      <button type="button" className="back-link" onClick={() => navigate("/trips")}><Icon name="back" size={18} /> Trips</button>
      <div className="page-head">
        <div>
          <span className="kicker">{t.branch.name.toUpperCase()} · {fmtDay(t.trip_date).toUpperCase()}</span>
          <h1>Trip {t.trip_no} · {t.truck_name}</h1>
          <p className="muted">{VEHICLE_LABELS[t.vehicle_type]} · {t.departure_time ? `Leaves ${fmtTime(t.departure_time)} · ` : ""}{plural(t.deliver_qty, "full gallon")} out · {plural(t.empties_qty, "empty")} to swap</p>
        </div>
        <div className="head-actions">
          <Badge tone={TRIP_STATUS_TONE[t.status]}>{TRIP_STATUS_LABELS[t.status]}</Badge>
        </div>
      </div>

      <div className="card action-card">
        <div className="trip-stats">
          <div><span>Stops</span><strong>{t.stops_done + t.stops_failed}/{t.stops_count}</strong></div>
          <div><span>Load</span><strong className={t.over_capacity ? "text-bad" : ""}>{load}/{t.gallons_capacity} gal</strong></div>
          <div><span>Cash collected</span><strong>{peso(t.cash_collected)}</strong></div>
          <div><span>Started</span><strong>{t.started_at ? fmtDateTime(t.started_at) : "—"}</strong></div>
        </div>
        {t.over_capacity && <Alert tone="warn">Over capacity: {t.deliver_qty} full gallons on a {t.gallons_capacity}-gallon {VEHICLE_LABELS[t.vehicle_type].toLowerCase()}.</Alert>}
        {t.status === "planned" && t.pool_qty > 0 && (
          t.pool_qty > t.gallon_stock.filled ? (
            <Alert tone="warn">
              Needs {t.pool_qty} filled gallons, but only {t.gallon_stock.filled} are ready{t.gallon_stock.empty ? ` (${t.gallon_stock.empty} empties to refill)` : ""}.
              The trip can't start until there are enough. <a className="link" href="#/inventory">Go to Inventory</a>
            </Alert>
          ) : (
            <p className="muted small">Starting takes {t.pool_qty} filled gallons from stock ({t.gallon_stock.filled} ready).</p>
          )
        )}
        <div className="action-row">
          {t.status === "planned" && <Button icon="truck" busy={act.busy} disabled={!t.stops_count} onClick={async () => {
            const early = t.trip_date > today();
            if (early && !(await confirm({ title: `This trip is planned for ${fmtDay(t.trip_date)}`, message: "Start it today instead? The trip and its orders will move to today's date.", confirmLabel: "Start today" }))) return;
            await run(() => api.startTrip(t.id, early), "Trip started");
          }}>Start trip</Button>}
          {t.status === "on_the_way" && (
            <Button icon="check" busy={act.busy} disabled={t.stops.some((s) => s.status === "pending")} onClick={() => run(() => api.finishTrip(t.id), "Trip finished")}>Finish trip</Button>
          )}
          {t.status === "completed" && (!t.remittance || t.remittance.status === "pending") && t.cash_collected > 0 && (
            <Button icon="wallet" onClick={() => setRemitOpen(true)}>Receive cash · {peso(t.cash_collected)}</Button>
          )}
          {isManager && t.remittance && ["received", "discrepancy"].includes(t.remittance.status) && (
            t.remittance.received_by_id === user.id && !isOwner
              ? <Badge tone="warn">Counted by you · another manager or the owner verifies it</Badge>
              : <Button icon="shield" variant={t.remittance.status === "discrepancy" ? "danger" : "primary"} onClick={() => setVerifyOpen(true)}>Verify remittance</Button>
          )}
          {t.status === "completed" && !t.remittance && t.cash_collected === 0 && <Badge tone="neutral">No cash collected — nothing to remit</Badge>}
          {isManager && ["planned", "on_the_way"].includes(t.status) && <Button variant="secondary" icon="plus" onClick={() => setAddOpen(true)}>Add stops</Button>}
          {editable && <Button variant="secondary" icon="edit" onClick={() => setEditOpen(true)}>Edit trip</Button>}
          {isManager && (t.status === "planned" || (t.status === "on_the_way" && t.stops.every((s) => s.status === "pending"))) && (
            <Button variant="danger" icon="x" onClick={async () => {
              const loaded = t.status === "on_the_way";
              if (await confirm({ title: loaded ? "Turn back and cancel this trip?" : "Cancel this trip?", message: loaded ? "The loaded full gallons go back into stock and the orders go back to the queue." : "Its orders go back to the queue.", confirmLabel: "Cancel trip", tone: "danger" })) {
                await run(() => api.cancelTrip(t.id), "Trip cancelled");
              }
            }}>Cancel trip</Button>
          )}
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">Crew</h2>
        <div className="crew-list">
          {t.crew.map((c) => (
            <div key={c.id} className="crew-member">
              <Avatar name={c.full_name} size={40} />
              <div>
                <strong>{c.full_name}</strong>
                <Badge tone={c.role === "driver" ? "info" : "neutral"}>{c.role === "driver" ? "Driver" : "Helper"}</Badge>
              </div>
              {c.phone && <a className="icon-btn sm" href={telLink(c.phone)} aria-label={`Call ${c.full_name}`}><Icon name="phone" size={16} /></a>}
            </div>
          ))}
          {!t.crew.some((c) => c.role === "helper") && <p className="muted small">No helper assigned.{isManager && t.status === "planned" ? " Use Edit trip to add one." : ""}</p>}
        </div>
      </div>

      {t.remittance && <RemittanceCard r={t.remittance} />}

      <div className="detail-grid">
        <div className="detail-main">
          <div className="card">
            <h2 className="card-title">Stops</h2>
            {!t.stops.length ? <EmptyState icon="pin" title="No stops yet" action={isManager && t.status === "planned" ? <Button size="sm" icon="plus" onClick={() => setAddOpen(true)}>Add stops</Button> : undefined} /> : (
              <ol className="stop-list">
                {t.stops.map((s, i) => (
                  <li key={s.id} className={`stop-row ${s.status}`}>
                    <span className={`stop-no ${s.stop_type === "collect_empty" ? "collect" : "deliver"}`}>{s.stop_no}</span>
                    <div className="stop-body">
                      <div className="stop-title">
                        <strong>{s.customer_name}</strong>
                        <Badge tone={stopEmpties(s) ? "info" : "accent"}>{stopLabel(s)} · {stopText(s)}</Badge>
                        {s.status !== "pending" && <Badge tone={s.status === "done" ? "ok" : "bad"}>{s.status === "done" ? "Done" : "Failed"}</Badge>}
                      </div>
                      <small>{s.address}{s.landmark ? ` · ${s.landmark}` : ""}</small>
                      <small>
                        <a href={`#/orders/${s.order.id}`} className="link">{s.order.order_no}</a> · {s.order.items_text} · {PAYMENT_SHORT[s.order.payment_method]} {s.amount_due ? `· collect ${peso(s.amount_due)}` : "· paid"}
                        {s.phone && <> · <a className="link" href={telLink(s.phone)}>{fmtPhone(s.phone)}</a></>}
                      </small>
                      {s.status === "done" && (stopEmpties(s) > 0 || s.empties_damaged > 0 || s.charges > 0) && (
                        <span className="badge-row">
                          {stopEmpties(s) > 0 && <EmptiesBadge collected={s.empties_collected} expected={stopEmpties(s)} />}
                          {s.empties_damaged > 0 && <Badge tone="bad">{s.empties_damaged} damaged{s.damage_reason ? ` · ${DAMAGE_LABELS[s.damage_reason]}` : ""}</Badge>}
                          {s.charges > 0 && <Badge tone="warn">+{peso(s.charges)} charges</Badge>}
                          {s.damage_photo_url && <a className="link small" href={s.damage_photo_url} target="_blank" rel="noreferrer">damage photo</a>}
                        </span>
                      )}
                      {s.status === "done" && <small className="text-ok">{s.done_at && fmtDateTime(s.done_at)}{s.cash_collected ? ` · ${peso(s.cash_collected)} cash` : ""}{!stopEmpties(s) && s.empties_collected ? ` · ${s.empties_collected} extra empties` : ""}{s.proof_photo_url && <> · <a className="link" href={s.proof_photo_url} target="_blank" rel="noreferrer">proof photo</a></>}</small>}
                      {s.status === "failed" && <small className="text-bad">{s.failed_reason ? FAIL_LABELS[s.failed_reason] : ""}{s.notes ? ` · ${s.notes}` : ""}</small>}
                      {t.status === "on_the_way" && s.status === "pending" && (
                        <StopActions stop={s} fees={t.fees} compact onDone={(nt) => { trip.setData(nt); toast("Stop recorded"); }} />
                      )}
                    </div>
                    {["planned", "on_the_way"].includes(t.status) && s.status === "pending" && (
                      <div className="stop-tools">
                        <button type="button" className="icon-btn sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
                        <button type="button" className="icon-btn sm" aria-label="Move down" disabled={i === t.stops.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
                        {isManager && (
                          <button type="button" className="icon-btn sm" aria-label="Remove stop" onClick={async () => {
                            if (await confirm({ title: `Remove ${s.order.order_no} from this trip?`, confirmLabel: "Remove", tone: "danger" })) {
                              await run(() => api.removeStop(t.id, s.id), "Stop removed");
                            }
                          }}><Icon name="trash" size={16} /></button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
        <aside className="detail-side">
          <div className="card">
            <h2 className="card-title">Route</h2>
            <RouteMap
              height={360}
              origin={{ ...t.branch }}
              stops={t.stops.map((s) => ({
                lat: s.lat, lng: s.lng, label: String(s.stop_no), title: `${s.stop_no}. ${s.customer_name}`,
                tone: s.status === "done" ? "done" : s.status === "failed" ? "failed" : s.stop_type === "collect_empty" ? "collect" : "deliver",
              }))}
            />
            <p className="muted small">Stop order as planned. Drivers see the road route to each customer's exact pin in the app.</p>
          </div>
        </aside>
      </div>

      {editOpen && <TripFormModal trip={t} onClose={() => setEditOpen(false)} onSaved={(nt) => { trip.setData(nt); setEditOpen(false); toast("Trip updated"); }} />}
      {addOpen && <AddStopsModal trip={t} onClose={() => setAddOpen(false)} onSaved={(nt) => { trip.setData(nt); setAddOpen(false); toast("Stops added"); }} />}
      {remitOpen && <RemitModal trip={t} onClose={() => setRemitOpen(false)} onSaved={(nt) => { trip.setData(nt); setRemitOpen(false); toast(nt.remittance?.status === "discrepancy" ? "Recorded — flagged as a discrepancy" : "Cash received"); }} />}
      {verifyOpen && t.remittance && <VerifyModal trip={t} onClose={() => setVerifyOpen(false)} onSaved={(nt) => { trip.setData(nt); setVerifyOpen(false); toast("Remittance verified"); }} />}
    </div>
  );
}

function AddStopsModal({ trip, onClose, onSaved }: { trip: TripDetail; onClose: () => void; onSaved: (t: TripDetail) => void }) {
  const cands = useResource(() => api.tripCandidates(trip.branch_id).then((r) => r.orders), []);
  const [selected, setSelected] = useState<number[]>([]);
  const save = useAction();
  const sel = (cands.data ?? []).filter((c) => selected.includes(c.id));
  const swap = trip.empties_qty + sel.reduce((s, c) => s + stopEmpties(c), 0);
  const deliver = trip.deliver_qty + sel.filter((c) => c.stop_type === "deliver_full").reduce((s, c) => s + c.qty, 0);
  const over = deliver > trip.gallons_capacity;
  return (
    <Modal open onClose={onClose} size="lg" title="Add stops" kicker={`TRIP ${trip.trip_no}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} disabled={!selected.length} icon="plus" onClick={async () => {
        const r = await save.run(() => api.addStops(trip.id, selected));
        if (r) onSaved(r.trip);
      }}>Add {selected.length || ""} stop{selected.length === 1 ? "" : "s"}</Button></>}>
      <Alert>{save.error}</Alert>
      <div className={`capacity-meter ${over ? "over" : ""}`}>
        <span>After adding: full gallons {deliver} / {trip.gallons_capacity} · empties to swap {swap}</span>
      </div>
      {over && <Alert tone="warn">This would be over capacity.</Alert>}
      {cands.loading ? <Spinner /> : !cands.data?.length ? <EmptyState icon="orders" title="No orders waiting">All delivery orders at this branch are already on trips.</EmptyState> : (
        <div className="pick-list">
          {cands.data.map((c) => (
            <label key={c.id} className={`pick-row check ${selected.includes(c.id) ? "on" : ""}`}>
              <input type="checkbox" checked={selected.includes(c.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
              <span>
                <strong>{c.order_no} · {c.customer_name}</strong>
                <small>{stopText(c)} · {c.address}</small>
                <small>Due {fmtDay(c.preferred_date)} · {PAYMENT_SHORT[c.payment_method]} {peso(c.total)}</small>
              </span>
              <Badge tone={stopEmpties(c) ? "info" : "accent"}>{stopLabel(c)}</Badge>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

function RemittanceCard({ r }: { r: NonNullable<TripDetail["remittance"]> }) {
  const steps: { key: string; label: string; done: boolean; who: string | null; at: string | null }[] = [
    { key: "pending", label: "Handed over", done: r.submitted_at !== null, who: r.submitted_by, at: r.submitted_at },
    { key: "received", label: "Counted", done: r.received_at !== null, who: r.received_by, at: r.received_at },
    { key: "verified", label: "Verified", done: r.status === "verified", who: r.verified_by, at: r.verified_at },
  ];
  return (
    <div className="card">
      <div className="card-title-row">
        <h2 className="card-title">Remittance</h2>
        <Badge tone={REMIT_TONE[r.status]}>{REMIT_LABELS[r.status]}</Badge>
      </div>
      <div className="trip-stats">
        <div><span>Expected</span><strong>{peso(r.expected_amount)}</strong></div>
        <div><span>Driver handed over</span><strong>{r.submitted_amount === null ? "—" : peso(r.submitted_amount)}</strong></div>
        <div><span>Counted</span><strong>{r.received_amount === null ? "—" : peso(r.received_amount)}</strong></div>
        <div>
          <span>Difference</span>
          <strong className={r.difference !== null && r.difference < 0 ? "text-bad" : r.difference ? "text-warn" : ""}>{r.difference === null ? "—" : peso(r.difference)}</strong>
        </div>
      </div>
      <ol className="remit-steps">
        {steps.map((s) => (
          <li key={s.key} className={s.done ? "done" : ""}>
            <i>{s.done ? <Icon name="check" size={12} /> : null}</i>
            <span><strong>{s.label}</strong><small>{s.done ? `${s.who ?? ""}${s.at ? ` · ${fmtDateTime(s.at)}` : ""}` : "Waiting"}</small></span>
          </li>
        ))}
      </ol>
      {r.submit_notes && <p className="muted small">Driver: {r.submit_notes}</p>}
      {r.notes && <p className="muted small">Count note: {r.notes}</p>}
      {r.verify_notes && <p className="muted small">Verification: {r.verify_notes}</p>}
    </div>
  );
}

function RemitModal({ trip, onClose, onSaved }: { trip: TripDetail; onClose: () => void; onSaved: (t: TripDetail) => void }) {
  const handed = trip.remittance?.status === "pending" ? trip.remittance.submitted_amount : null;
  const [amount, setAmount] = useState(String(handed ?? trip.cash_collected));
  const [notes, setNotes] = useState("");
  const save = useAction();
  const diff = (parseFloat(amount) || 0) - trip.cash_collected;
  return (
    <Modal open onClose={onClose} size="sm" title="Count the cash" kicker={`TRIP ${trip.trip_no} · ${trip.driver?.full_name ?? ""}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={async () => {
        const r = await save.run(() => api.remit(trip.id, parseFloat(amount) || 0, notes));
        if (r) onSaved(r.trip);
      }}>Confirm receipt</Button></>}>
      <div className="form-stack">
        <div className="pos-total"><span>Collected on this trip</span><strong>{peso(trip.cash_collected)}</strong></div>
        {handed !== null && (
          <Alert tone="info" icon="wallet">
            {trip.remittance?.submitted_by ?? "The driver"} says they handed over <strong>{peso(handed)}</strong>
            {trip.remittance?.submit_notes ? ` — “${trip.remittance.submit_notes}”` : ""}.
          </Alert>
        )}
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        <Input label="Cash you counted" inputMode="decimal" value={amount} error={save.fields.received_amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
        {Math.abs(diff) >= 0.01 && <Alert tone={diff < 0 ? "bad" : "warn"}>{diff < 0 ? `Short by ${peso(-diff)}` : `Over by ${peso(diff)}`}. This will be flagged as a discrepancy. Add a note.</Alert>}
        <Textarea label={Math.abs(diff) >= 0.01 ? "Note (required)" : "Note (optional)"} value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} maxLength={255} rows={2} />
        <p className="fine-print">COD orders fully paid on this trip become paid and completed.</p>
      </div>
    </Modal>
  );
}

function VerifyModal({ trip, onClose, onSaved }: { trip: TripDetail; onClose: () => void; onSaved: (t: TripDetail) => void }) {
  const r = trip.remittance!;
  const [notes, setNotes] = useState("");
  const save = useAction();
  const off = r.status === "discrepancy";
  return (
    <Modal open onClose={onClose} size="sm" title="Verify remittance" kicker={`TRIP ${trip.trip_no}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="shield" onClick={async () => {
        const res = await save.run(() => api.verifyRemit(trip.id, notes));
        if (res) onSaved(res.trip);
      }}>Mark verified</Button></>}>
      <div className="form-stack">
        <KeyValue items={[
          ["Expected", peso(r.expected_amount)],
          ["Counted", r.received_amount === null ? "—" : peso(r.received_amount)],
          ["Difference", <strong key="d" className={off ? "text-bad" : ""}>{r.difference === null ? "—" : peso(r.difference)}</strong>],
        ]} />
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        {off && <Alert tone="warn">The count was off. Note how it was settled (e.g. “Driver paid the ₱20 shortage on Nov 13”).</Alert>}
        <Textarea label={off ? "How was it settled? (required)" : "Note (optional)"} value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} maxLength={255} rows={2} />
      </div>
    </Modal>
  );
}
