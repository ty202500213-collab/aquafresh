import { useState } from "react";
import { api, type Notification, type TripDetail, type TripStop, type User } from "../lib/api";
import { CREW_QUICK_REPLIES, ChatModal } from "../ui/Chat";
import { useAction, useResource, useUnreadCount } from "../lib/hooks";
import {
  FAIL_LABELS, PAYMENT_SHORT, REMIT_LABELS, REMIT_TONE, ROLE_LABELS, TRIP_STATUS_LABELS, gallonsOwedText, stopEmpties, stopLabel, stopText, TRIP_STATUS_TONE, firstName, fmtDateTime, fmtDay, fmtPhone, fmtTime, peso, telLink, today, crewText, plural, VEHICLE_LABELS } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { BrandMark, Icon } from "../ui/Icon";
import { Alert, Badge, Button, EmptiesBadge, EmptyState, IconButton, Input, LoadError, Modal, NotificationList, Spinner, Textarea, useConfirm, useToast } from "../ui/kit";
import { NavigateMap, RouteMap } from "../ui/Map";
import { StopActions } from "./StopActions";

export function DriverApp({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { segments } = useRoute();
  const { unread, refresh } = useUnreadCount();
  const [notifOpen, setNotifOpen] = useState(false);
  const tripId = segments[0] === "trip" && segments[1] ? Number(segments[1]) : null;

  return (
    <div className="driver-shell">
      <header className="driver-header">
        <div className="driver-header-inner">
          {tripId ? (
            <button type="button" className="icon-btn light" aria-label="Back to trips" onClick={() => navigate("/")}><Icon name="back" /></button>
          ) : <BrandMark light size={19} />}
          <div className="driver-header-actions">
            <IconButton icon="bell" label="Notifications" className="light" badge={unread} onClick={() => setNotifOpen(true)} />
            <button type="button" className="driver-logout" onClick={onLogout}><Icon name="logout" size={17} /> Log out</button>
          </div>
        </div>
      </header>
      <main className="driver-main">
        {tripId ? <DriverTrip id={tripId} userId={user.id} /> : <TripList user={user} />}
      </main>
      <DriverNotifications open={notifOpen} onClose={() => setNotifOpen(false)} onChange={refresh} />
    </div>
  );
}

function TripList({ user }: { user: User }) {
  const trips = useResource(() => api.driverTrips().then((r) => r.trips), [], 30000);
  return (
    <div className="driver-page">
      <div className="driver-hello">
        <span className="kicker">{fmtDay(today()).toUpperCase()}</span>
        <h1>Hi, {firstName(user.full_name)}</h1>
        <p className="muted">{user.assignments.map((a) => `${ROLE_LABELS[a.role]} · ${a.branch_name}`).join(", ")}</p>
      </div>
      {trips.loading && !trips.data ? <Spinner /> : trips.error ? <LoadError error={trips.error} onRetry={trips.reload} /> : !trips.data!.length ? (
        <EmptyState icon="truck" title="No trips assigned">When the branch assigns you to a trip, it will show up here.</EmptyState>
      ) : (
        <div className="driver-trip-list">
          {trips.data!.map((t) => {
            const done = t.stops_done + t.stops_failed;
            return (
              <a key={t.id} href={`#/trip/${t.id}`} className={`driver-trip-card ${t.status}`}>
                <div className="dtc-top">
                  <div>
                    <small>{t.trip_date === today() ? "Today" : fmtDay(t.trip_date)}{t.departure_time ? ` · ${fmtTime(t.departure_time)}` : ""}</small>
                    <strong className="trip-vehicle"><Icon name={t.vehicle_type} size={17} /> Trip {t.trip_no} · {t.truck_name}</strong>
                  </div>
                  <Badge tone={TRIP_STATUS_TONE[t.status]}>{TRIP_STATUS_LABELS[t.status]}</Badge>
                </div>
                <div className="driver-progress"><i style={{ width: `${t.stops_count ? (done / t.stops_count) * 100 : 0}%` }} /></div>
                <div className="dtc-meta">
                  <span>{done}/{plural(t.stops_count, "stop")}</span>
                  <span>{t.deliver_qty} full · {plural(t.empties_qty, "empty")} to swap</span>
                  {t.cash_collected > 0 && <span>{peso(t.cash_collected)} cash</span>}
                  {t.status === "completed" && t.cash_collected > 0 && (!t.remittance
                    ? <Badge tone="warn">Hand over cash</Badge>
                    : <Badge tone={REMIT_TONE[t.remittance.status]}>{REMIT_LABELS[t.remittance.status]}</Badge>)}
                </div>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** After the trip: the driver hands over the cash and sees what the branch counted. */
function RemitCallout({ trip: t, isDriver, onSaved }: { trip: TripDetail; isDriver: boolean; onSaved: (t: TripDetail) => void }) {
  const r = t.remittance;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(t.cash_collected));
  const [notes, setNotes] = useState("");
  const save = useAction();
  const diff = (parseFloat(amount) || 0) - t.cash_collected;
  const done = `Trip completed${t.ended_at ? ` at ${fmtDateTime(t.ended_at)}` : ""}.`;

  if (t.cash_collected <= 0 && !r) {
    return <div className="driver-callout success"><Icon name="check" size={28} /><p>{done} No cash to hand over.</p></div>;
  }
  if (r && r.status !== "pending") {
    const off = r.difference !== null && Math.abs(r.difference) >= 0.01;
    return (
      <div className={`driver-callout ${off ? "warn" : "success"}`}>
        <Icon name={off ? "alert" : "check"} size={28} />
        <p>
          {done} The branch counted <strong>{peso(r.received_amount ?? 0)}</strong>
          {off && r.difference !== null ? ` — ${r.difference < 0 ? "short" : "over"} by ${peso(Math.abs(r.difference))}` : ""}.{" "}
          <Badge tone={REMIT_TONE[r.status]}>{REMIT_LABELS[r.status]}</Badge>
        </p>
      </div>
    );
  }
  return (
    <div className="driver-callout">
      <p>
        {done} You collected <strong>{peso(t.cash_collected)}</strong>.
        {r?.status === "pending" ? <> You handed over <strong>{peso(r.submitted_amount ?? 0)}</strong>. Waiting for the branch to count it.</> : " Hand it over to the branch manager."}
      </p>
      {isDriver ? (
        !r && <Button size="lg" block icon="wallet" onClick={() => setOpen(true)}>I handed over the cash</Button>
      ) : !r && <p className="muted small">The driver ({t.driver?.full_name}) hands over the cash.</p>}
      {open && (
        <Modal open onClose={() => setOpen(false)} size="sm" title="Hand over the cash" kicker={`TRIP ${t.trip_no}`}
          footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Back</Button><Button busy={save.busy} icon="check" onClick={async () => {
            const res = await save.run(() => api.driverRemit(t.id, parseFloat(amount) || 0, notes));
            if (res) { setOpen(false); onSaved(res.trip); }
          }}>Confirm</Button></>}>
          <div className="form-stack">
            <div className="pos-total"><span>You collected</span><strong>{peso(t.cash_collected)}</strong></div>
            <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
            <Input label="Cash you are handing over (₱)" inputMode="decimal" value={amount} error={save.fields.amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
            {Math.abs(diff) >= 0.01 && <Alert tone={diff < 0 ? "bad" : "warn"}>{diff < 0 ? `${peso(-diff)} less` : `${peso(diff)} more`} than you collected. Say why.</Alert>}
            <Textarea label={Math.abs(diff) >= 0.01 ? "Why is it different? (required)" : "Note (optional)"} value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} />
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Before leaving: the crew counts the filled gallons ready at the station for the swaps. */
function FilledReport({ trip, busy, onSave }: { trip: TripDetail; busy: boolean; onSave: (filled: number) => void }) {
  const [value, setValue] = useState("");
  const stock = trip.gallon_stock;
  const short = stock.filled < trip.pool_qty;
  const n = value === "" ? null : Number(value);
  return (
    <div className="filled-report">
      {short ? (
        <Alert tone="warn">
          This trip swaps {trip.pool_qty} gallon{trip.pool_qty === 1 ? "" : "s"}, but only {stock.filled} filled {stock.filled === 1 ? "is" : "are"} on
          record{stock.empty ? ` (${stock.empty} empties waiting to be refilled)` : ""}. Count the filled gallons ready at the station and report them.
        </Alert>
      ) : (
        <p className="muted small">{stock.filled} filled gallons on record · this trip needs {trip.pool_qty}. Update the count if it's different.</p>
      )}
      <div className="filled-report-row">
        <Input label="Filled gallons ready" inputMode="numeric" placeholder={String(trip.pool_qty)} value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 5))} />
        <Button variant="secondary" busy={busy} disabled={n === null} onClick={() => { if (n !== null) { onSave(n); setValue(""); } }}>Report</Button>
      </div>
    </div>
  );
}

function DriverTrip({ id, userId }: { id: number; userId: number }) {
  const trip = useResource(() => api.driverTrip(id).then((r) => r.trip), [id], 30000);
  const [view, setView] = useState<"stops" | "map">("stops");
  const [chatStop, setChatStop] = useState<TripStop | null>(null);
  const [navStop, setNavStop] = useState<TripStop | null>(null);
  const act = useAction();
  const toast = useToast();
  const confirm = useConfirm();

  if (trip.loading && !trip.data) return <Spinner />;
  if (trip.error || !trip.data) return <LoadError error={trip.error} onRetry={trip.reload} />;
  const t = trip.data;
  const pending = t.stops.filter((s) => s.status === "pending");
  const current = t.status === "on_the_way" ? pending[0] : undefined;
  const done = t.stops.length - pending.length;

  const run = async (fn: () => Promise<{ trip: TripDetail }>, msg: string) => {
    const r = await act.run(fn);
    if (r) {
      trip.setData(r.trip);
      toast(msg);
    } else toast(act.error || "Action failed", "bad");
  };

  return (
    <div className="driver-page">
      <section className="driver-trip-head">
        <div>
          <span className="kicker">{t.trip_date === today() ? "TODAY" : fmtDay(t.trip_date).toUpperCase()}{t.departure_time ? ` · ${fmtTime(t.departure_time)}` : ""}</span>
          <h1>Trip {t.trip_no} · {t.truck_name}</h1>
          <p>{crewText(t.crew, true)}</p>
        </div>
        <span className={`trip-live ${t.status}`}><i /> {TRIP_STATUS_LABELS[t.status]}</span>
      </section>

      <div className="driver-progress-block">
        <div><span>Stop {Math.min(done + 1, t.stops.length)} of {t.stops.length}</span><strong>{t.stops.length ? Math.round((done / t.stops.length) * 100) : 0}% complete</strong></div>
        <div className="driver-progress"><i style={{ width: `${t.stops.length ? (done / t.stops.length) * 100 : 0}%` }} /></div>
        <div className="driver-totals">
          <span><Icon name="cash" size={15} /> {peso(t.cash_collected)} collected</span>
          <span><Icon name="droplet" size={15} /> {t.deliver_qty} full to deliver · {plural(t.empties_qty, "empty")} to take back</span>
        </div>
      </div>

      {t.status === "planned" && (
        <div className="driver-callout">
          <p>Load the {VEHICLE_LABELS[t.vehicle_type].toLowerCase()} and check the crew, then start the trip. Customers with deliveries will be notified.</p>
          {t.pool_qty > 0 && (
            <FilledReport trip={t} busy={act.busy} onSave={(n) => run(() => api.driverReportFilled(t.id, n), `Recorded ${n} filled gallon${n === 1 ? "" : "s"} ready.`)} />
          )}
          <Button size="lg" block icon="truck" busy={act.busy} disabled={!t.stops.length || t.gallon_stock.filled < t.pool_qty} onClick={async () => {
            const early = t.trip_date > today();
            const ok = await confirm(early
              ? { title: `This trip is planned for ${fmtDay(t.trip_date)}`, message: "Start it today instead? It will move to today's date.", confirmLabel: "Start today" }
              : {
                  title: "Start this trip now?",
                  message: `You're taking ${plural(t.deliver_qty, "full gallon")} for ${plural(t.stops_count, "stop")}. Customers will be told you're on the way.`,
                  confirmLabel: "Start trip",
                });
            if (ok) await run(() => api.driverStart(t.id, early), "Trip started. Drive safe!");
          }}>Start trip</Button>
        </div>
      )}

      {current && (
        <section className="current-stop">
          <div className="stop-top">
            <span className={`stop-tag ${current.stop_type}`}>{stopLabel(current).toUpperCase()}</span>
            <small>NEXT STOP · #{current.stop_no}</small>
          </div>
          <h2>{current.customer_name}</h2>
          <div className="driver-address">
            <Icon name="pin" />
            <div>
              <strong>{current.address}</strong>
              {current.landmark && <p>{current.landmark}</p>}
              {current.delivery_notes && <small>“{current.delivery_notes}”</small>}
            </div>
          </div>
          <div className="delivery-summary">
            {current.stop_type === "collect_empty" ? (
              <div><span>COLLECT</span><strong>{plural(current.qty, "empty")}</strong></div>
            ) : (
              <>
                <div><span>HAND OVER</span><strong>{current.qty} full</strong></div>
                <div><span>TAKE BACK</span><strong>{stopEmpties(current) ? plural(stopEmpties(current), "empty") : "None"}</strong></div>
              </>
            )}
            <div><span>ITEMS</span><strong>{current.order.items_text}</strong></div>
            <div><span>PAYMENT</span><strong className={current.amount_due ? "cash" : ""}>{current.amount_due ? `${PAYMENT_SHORT[current.order.payment_method]} · ${peso(current.amount_due)}` : "Paid"}</strong></div>
          </div>
          {current.order.notes && <p className="muted small">Order note: {current.order.notes}</p>}
          {!!current.customer_gallons_owed && <p className="muted small">Customer {gallonsOwedText(current.customer_gallons_owed).toLowerCase()} from earlier orders.</p>}
          <div className="driver-actions">
            <a className={current.phone ? "" : "disabled"} href={telLink(current.phone)}><Icon name="phone" /> Call</a>
            <button type="button" className="chat-btn" onClick={() => setChatStop(current)}>
              <Icon name="message" /> Text
              {current.unread_messages > 0 && <i className="badge-dot">{current.unread_messages}</i>}
            </button>
            <button type="button" className="navigate" disabled={current.lat === null} onClick={() => setNavStop(current)}><Icon name="navigation" /> Navigate</button>
          </div>
          {current.order.is_express && <p className="express-tag"><Icon name="truck" size={15} /> Express order</p>}
          <StopActions stop={current} fees={t.fees} onDone={(nt) => { trip.setData(nt); toast("Stop recorded"); }} />
        </section>
      )}

      {t.status === "on_the_way" && !pending.length && (
        <div className="driver-callout success">
          <Icon name="check" size={28} />
          <p>All stops recorded. Head back to the branch, unload the empties for refilling, and hand over <strong>{peso(t.cash_collected)}</strong> to the branch manager.</p>
          <p className="muted small">Damaged gallons go to the damaged pile, not the refill line.</p>
          <Button size="lg" block icon="check" busy={act.busy} onClick={() => run(() => api.driverFinish(t.id), "Trip finished")}>Finish trip</Button>
        </div>
      )}
      {t.status === "completed" && <RemitCallout trip={t} isDriver={t.driver?.id === userId} onSaved={(nt) => { trip.setData(nt); toast("Cash handed over. The branch will count it."); }} />}

      <div className="driver-tabs">
        <button type="button" className={view === "stops" ? "active" : ""} onClick={() => setView("stops")}><Icon name="list" size={17} /> All stops</button>
        <button type="button" className={view === "map" ? "active" : ""} onClick={() => setView("map")}><Icon name="map" size={17} /> Map</button>
      </div>

      {view === "map" ? (
        <RouteMap height={420} origin={t.branch} stops={t.stops.map((s) => ({
          lat: s.lat, lng: s.lng, label: String(s.stop_no), title: `${s.stop_no}. ${s.customer_name}`,
          tone: s.status === "done" ? "done" : s.status === "failed" ? "failed" : s.stop_type === "collect_empty" ? "collect" : "deliver",
        }))} />
      ) : (
        <ol className="driver-stop-list">
          {t.stops.map((s) => (
            <li key={s.id} className={`${s.status} ${current?.id === s.id ? "current" : ""}`}>
              <span className={`stop-no ${s.stop_type === "collect_empty" ? "collect" : "deliver"}`}>{s.status === "done" ? <Icon name="check" size={14} /> : s.status === "failed" ? <Icon name="x" size={14} /> : s.stop_no}</span>
              <div>
                <strong>{s.customer_name}</strong>
                <small>{stopText(s)} · {s.address}</small>
                {s.status === "failed" && s.failed_reason && <small className="text-bad">{FAIL_LABELS[s.failed_reason]}</small>}
                {s.status === "done" && <small className="text-ok">{s.cash_collected ? `${peso(s.cash_collected)} · ` : ""}{s.done_at ? fmtDateTime(s.done_at) : ""}</small>}
                {s.status === "done" && (stopEmpties(s) > 0 || s.charges > 0) && (
                  <span className="badge-row">
                    {stopEmpties(s) > 0 && <EmptiesBadge collected={s.empties_collected} expected={stopEmpties(s)} />}
                    {s.empties_damaged > 0 && <Badge tone="bad">{s.empties_damaged} damaged</Badge>}
                    {s.charges > 0 && <Badge tone="warn">+{peso(s.charges)}</Badge>}
                  </span>
                )}
              </div>
              {s.status === "pending" && (
                <div className="mini-actions">
                  <button type="button" className="icon-btn sm" aria-label={`Message ${s.customer_name}`} onClick={() => setChatStop(s)}>
                    <Icon name="message" size={16} />
                    {s.unread_messages > 0 && <i className="badge-dot">{s.unread_messages}</i>}
                  </button>
                  {s.phone && <a className="icon-btn sm" href={telLink(s.phone)} aria-label={`Call ${fmtPhone(s.phone)}`}><Icon name="phone" size={16} /></a>}
                  {s.lat !== null && <button type="button" className="icon-btn sm" aria-label={`Navigate to ${s.customer_name}`} onClick={() => setNavStop(s)}><Icon name="navigation" size={16} /></button>}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {navStop && navStop.lat !== null && navStop.lng !== null && (
        <Modal open onClose={() => setNavStop(null)} size="full" kicker={`STOP ${navStop.stop_no} · ${navStop.order.order_no}`} title={navStop.customer_name ?? "Customer"}>
          <div className="nav-info">
            <Icon name="pin" size={18} />
            <div>
              <strong>{navStop.address}</strong>
              {navStop.landmark && <small>Landmark: {navStop.landmark}</small>}
              {navStop.delivery_notes && <small>“{navStop.delivery_notes}”</small>}
            </div>
            {navStop.phone && <a className="icon-btn sm" href={telLink(navStop.phone)} aria-label="Call"><Icon name="phone" size={16} /></a>}
          </div>
          <NavigateMap dest={{ lat: navStop.lat, lng: navStop.lng }} label={navStop.customer_name ?? "Customer"} />
        </Modal>
      )}

      {chatStop && (
        <ChatModal
          open
          onClose={() => { setChatStop(null); void trip.reload(true); }}
          orderId={chatStop.order.id}
          title={chatStop.customer_name ?? "Customer"}
          quickReplies={CREW_QUICK_REPLIES}
          smsFallback={{ phone: chatStop.phone, text: `Hi! This is AquaFresh, we're on the way with your order ${chatStop.order.order_no}.` }}
        />
      )}
    </div>
  );
}

function DriverNotifications({ open, onClose, onChange }: { open: boolean; onClose: () => void; onChange: () => void }) {
  const list = useResource(() => (open ? api.notifications().then((r) => r.notifications) : Promise.resolve([] as Notification[])), [open]);
  return (
    <Modal open={open} onClose={onClose} title="Notifications" size="md">
      {list.loading ? <Spinner /> : (
        <NotificationList
          items={list.data ?? []}
          onOpen={async (n) => {
            if (!n.is_read) await api.readNotifications(n.id).catch(() => undefined);
            onChange();
            onClose();
            if (n.trip_id) navigate(`/trip/${n.trip_id}`);
          }}
          onReadAll={async () => {
            await api.readNotifications().catch(() => undefined);
            onChange();
            void list.reload(true);
          }}
        />
      )}
    </Modal>
  );
}
