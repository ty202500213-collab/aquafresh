import { useState } from "react";
import { api, type OrderDetail, type OrderStatus } from "../lib/api";
import { useAction, useDebounced, useResource } from "../lib/hooks";
import {
  DAMAGE_LABELS, FAIL_LABELS, FULFILLMENT_LABELS, PAYMENT_LABELS, PAYMENT_SHORT, SOURCE_LABELS, STATUS_LABELS, fmtDateTime, fmtDay, fmtPhone,
  gallonsOwedText, peso, stopEmpties, stopLabel, telLink, timeAgo, plural } from "../lib/format";
import { navigate, setQuery, useRoute } from "../lib/router";
import { Icon } from "../ui/Icon";
import {
  Alert, Badge, Button, EmptyState, KeyValue, LoadError, Pager, PaymentBadge, Spinner, StatusBadge, useConfirm, useToast,
} from "../ui/kit";
import { RouteMap } from "../ui/Map";
import { ChatPanel } from "../ui/Chat";
import { useAdmin } from "./AdminApp";

const STATUS_TABS: { value: string; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending" },
  { value: "to_verify", label: "GCash to verify" },
  { value: "scheduled", label: "Scheduled" },
  { value: "refilling", label: "Refilling" },
  { value: "out_for_delivery", label: "Out for delivery" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
];

export function AdminOrders() {
  const { branchId } = useAdmin();
  const { query } = useRoute();
  const status = query.get("status") ?? "active";
  const page = Number(query.get("page") ?? 1);
  const pageSize = Number(query.get("page_size") ?? 25);
  const [search, setSearch] = useState(query.get("q") ?? "");
  const q = useDebounced(search, 350);
  const source = query.get("source") ?? "";
  const payment = query.get("payment_method") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";

  const list = useResource(
    () => api.adminOrders({ branch_id: branchId, status, q, source, payment_method: payment, from, to, page, page_size: pageSize }),
    [branchId, status, q, source, payment, from, to, page, pageSize],
    30000,
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">ORDER QUEUE</span>
          <h1>Orders</h1>
        </div>
        <div className="head-actions">
          <Button variant="secondary" icon="cash" onClick={() => navigate("/pos")}>Walk-in</Button>
          <Button icon="plus" onClick={() => navigate("/new-order")}>Phone order</Button>
        </div>
      </div>

      <div className="chip-tabs" role="tablist">
        {STATUS_TABS.map((t) => (
          <button key={t.value} type="button" className={status === t.value ? "active" : ""} onClick={() => setQuery({ status: t.value, page: null })}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <label className="search-box">
          <Icon name="search" size={17} />
          <input value={search} onChange={(e) => { setSearch(e.target.value); setQuery({ page: null }); }} placeholder="Search order no., name or phone" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear"><Icon name="x" size={16} /></button>}
        </label>
        <select value={source} onChange={(e) => setQuery({ source: e.target.value, page: null })} aria-label="Source">
          <option value="">All sources</option>
          <option value="online">Online</option>
          <option value="phone">Phone</option>
          <option value="walk_in">Walk-in</option>
        </select>
        <select value={payment} onChange={(e) => setQuery({ payment_method: e.target.value, page: null })} aria-label="Payment">
          <option value="">All payments</option>
          <option value="cod">COD</option>
          <option value="gcash">GCash</option>
          <option value="cash">Cash</option>
        </select>
        <span className="date-range">
          <input type="date" value={from} max={to || undefined} onChange={(e) => setQuery({ from: e.target.value, page: null })} aria-label="From date" />
          <span className="muted">to</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setQuery({ to: e.target.value, page: null })} aria-label="To date" />
        </span>
        {(search || source || payment || from || to) && (
          <button type="button" className="link-btn" onClick={() => { setSearch(""); setQuery({ source: null, payment_method: null, from: null, to: null, page: null }); }}>Clear</button>
        )}
      </div>

      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.orders.length ? (
        <EmptyState icon="orders" title="No orders match">Try another status or clear the filters.</EmptyState>
      ) : (
        <>
          <div className="table orders-table">
            <div className="tr th">
              <span>Order</span><span>Customer</span><span>Items</span><span>For</span><span>Payment</span><span>Status</span><span className="num">Total</span>
            </div>
            {list.data.orders.map((o) => (
              <a key={o.id} className="tr" href={`#/orders/${o.id}`}>
                <span data-label="Order">
                  <strong>{o.order_no}</strong>
                  <small>{SOURCE_LABELS[o.source]} · {timeAgo(o.created_at)}{branchId === null && o.branch_name ? ` · ${o.branch_name.replace("AquaFresh - ", "")}` : ""}</small>
                </span>
                <span data-label="Customer">{o.customer_name ?? "Walk-in"}<small>{fmtPhone(o.customer_phone)}</small></span>
                <span data-label="Items">{o.items_text}</span>
                <span data-label="For">
                  {FULFILLMENT_LABELS[o.fulfillment]} {o.is_express && <Badge tone="bad">Express</Badge>}
                  <small>{o.fulfillment !== "walk_in" ? fmtDay(o.preferred_date) : ""}</small>
                </span>
                <span data-label="Payment">{PAYMENT_SHORT[o.payment_method]} <PaymentBadge status={o.payment_status} /></span>
                <span data-label="Status"><StatusBadge status={o.status} /></span>
                <span data-label="Total" className="num"><strong>{peso(o.total)}</strong></span>
              </a>
            ))}
          </div>
          <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize} noun="orders"
            onPageSize={(n) => setQuery({ page_size: n === 25 ? null : n, page: null })} onPage={(p) => setQuery({ page: p })} />
        </>
      )}
    </div>
  );
}

const NEXT_LABELS: Partial<Record<OrderStatus, string>> = {
  refilling: "Start refilling",
  ready_for_pickup: "Mark ready for pick-up",
  completed: "Mark completed",
};

export function AdminOrderPage({ id }: { id: number }) {
  const order = useResource(() => api.adminOrder(id).then((r) => r.order), [id], 30000);
  const act = useAction();
  const toast = useToast();
  const confirm = useConfirm();

  if (order.loading && !order.data) return <Spinner />;
  if (order.error || !order.data) return <LoadError error={order.error} onRetry={order.reload} />;
  const o = order.data;

  const apply = async (fn: () => Promise<{ order: OrderDetail }>, msg: string) => {
    const r = await act.run(fn);
    if (r) {
      order.setData(r.order);
      toast(msg);
    } else toast(act.error || "Action failed", "bad");
  };

  const cancel = async () => {
    const r = await confirm({
      title: `Cancel ${o.order_no}?`,
      message: "Stock is returned and the customer is notified.",
      confirmLabel: "Cancel order",
      tone: "danger",
      input: { label: "Reason", placeholder: "e.g. Customer asked by phone", required: true },
    });
    if (r) await apply(() => api.adminCancelOrder(o.id, r.value), "Order cancelled");
  };

  const payAction = async (action: "verify" | "reject" | "mark_paid") => {
    if (action === "reject" && !(await confirm({ title: "Reject this GCash payment?", message: "The customer will be asked to resubmit or pay cash.", confirmLabel: "Reject", tone: "danger" }))) return;
    await apply(() => api.adminOrderPayment(o.id, action), action === "reject" ? "Payment rejected" : "Payment confirmed");
  };

  // GCash with no receipt from the customer (e.g. a phone order): staff check the branch's GCash first.
  const recordGcash = async () => {
    const r = await confirm({
      title: "Record GCash payment",
      message: `Check that ${peso(o.total)} arrived in the branch's GCash, then type its reference number.`,
      confirmLabel: "Record payment",
      input: { label: "GCash reference no.", placeholder: "e.g. 1029384756", required: true },
    });
    if (r) await apply(() => api.adminOrderPayment(o.id, "verify", r.value), "GCash payment recorded");
  };

  return (
    <div className="page">
      <button type="button" className="back-link" onClick={() => history.length > 1 ? history.back() : navigate("/orders")}>
        <Icon name="back" size={18} /> Orders
      </button>
      <div className="page-head">
        <div>
          <span className="kicker">{SOURCE_LABELS[o.source].toUpperCase()} ORDER · {o.branch.name.toUpperCase()}</span>
          <h1>{o.order_no}</h1>
          <p className="muted">Placed {fmtDateTime(o.created_at)}{o.created_by ? ` · encoded by ${o.created_by}` : ""}</p>
        </div>
        <div className="head-actions">
          <StatusBadge status={o.status} />
        </div>
      </div>

      <div className="detail-grid">
        <div className="detail-main">
          {(o.next_statuses?.length || o.can_cancel || o.status === "pending") && (
            <div className="card action-card">
              <h2 className="card-title">Next step</h2>
              <p className="muted small">{nextHint(o)}</p>
              <div className="action-row">
                {o.next_statuses?.map((s) => (
                  <Button key={s} busy={act.busy} icon="check" onClick={() => apply(() => api.adminOrderStatus(o.id, s), `Marked ${STATUS_LABELS[s].toLowerCase()}`)}>
                    {NEXT_LABELS[s] ?? STATUS_LABELS[s]}
                  </Button>
                ))}
                {o.fulfillment === "delivery" && ["pending", "collected", "refilling"].includes(o.status) && !o.stops.some((s) => s.status === "pending") && (
                  <Button variant="secondary" icon="truck" onClick={() => navigate(`/trips?new=1&order=${o.id}&branch=${o.branch.id}`)}>Add to a trip</Button>
                )}
                {o.can_cancel && <Button variant="danger" icon="x" onClick={cancel}>Cancel order</Button>}
              </div>
            </div>
          )}

          <div className="card">
            <h2 className="card-title">Items</h2>
            <div className="summary-lines">
              {o.items.map((i) => (
                <div key={i.product_id}>
                  <span>{i.qty} × {i.product_name}<small>{peso(i.unit_price)}{i.delivery_fee_per_unit ? ` + ${peso(i.delivery_fee_per_unit)} fee` : ""}</small></span>
                  <strong>{peso(i.line_total)}</strong>
                </div>
              ))}
              {o.express_fee > 0 && <div><span>Express delivery</span><strong>{peso(o.express_fee)}</strong></div>}
              {o.charges.map((c, i) => (
                <div key={i} className="charge-line">
                  <span>{c.qty} × {c.label}<small>{peso(c.unit_amount)} each · added {fmtDateTime(c.created_at)}</small></span>
                  <strong>{peso(c.amount)}</strong>
                </div>
              ))}
              <div className="summary-total"><span>Total · {plural(o.items.reduce((s, i) => s + i.qty, 0), "gallon")}</span><strong>{peso(o.total)}</strong></div>
            </div>
            {o.is_express && <Alert tone="info" icon="truck">Express order — dispatch it without waiting for a full truck.</Alert>}
            {o.notes && <Alert tone="info" icon="message">Customer note: {o.notes}</Alert>}
          </div>

          <div className="card">
            <h2 className="card-title">Payment</h2>
            <KeyValue items={[
              ["Method", PAYMENT_LABELS[o.payment_method]],
              ["Status", <PaymentBadge key="s" status={o.payment_status} />],
              ...(o.gcash_ref_no ? ([["GCash ref", <span key="r" className="mono">{o.gcash_ref_no}</span>]] as [string, React.ReactNode][]) : []),
              ...(o.verified_by ? ([["Confirmed by", o.verified_by]] as [string, string][]) : []),
            ]} />
            {o.gcash_screenshot_url && (
              <a href={o.gcash_screenshot_url} target="_blank" rel="noreferrer" className="receipt-thumb">
                <img src={o.gcash_screenshot_url} alt="GCash receipt" loading="lazy" />
                <span>Open receipt</span>
              </a>
            )}
            {o.status !== "cancelled" && o.payment_status !== "paid" && (
              <div className="action-row">
                {o.payment_status === "for_verification" && (
                  <>
                    <Button busy={act.busy} icon="check" variant="success" onClick={() => payAction("verify")}>Verify GCash</Button>
                    <Button busy={act.busy} variant="secondary" icon="x" onClick={() => payAction("reject")}>Reject</Button>
                  </>
                )}
                {o.payment_method === "gcash" && o.payment_status === "unpaid" && (
                  <Button busy={act.busy} variant="secondary" icon="wallet" onClick={recordGcash}>Record GCash payment</Button>
                )}
                {o.payment_method !== "gcash" && ["delivered", "ready_for_pickup", "refilling", "pending"].includes(o.status) && (
                  <Button busy={act.busy} variant="secondary" icon="cash" onClick={() => payAction("mark_paid")}>Mark paid (cash received)</Button>
                )}
              </div>
            )}
          </div>

          {!!o.stops.length && (
            <div className="card">
              <h2 className="card-title">Trips</h2>
              {o.stops.map((s) => (
                <a key={s.id} href={`#/trips/${s.trip_id}`} className="stop-record">
                  <Icon name={s.status === "done" ? "check" : s.status === "failed" ? "alert" : "truck"} size={18} />
                  <div>
                    <strong>{stopLabel(s)} · {s.trip_label}</strong>
                    <small>
                      {s.status === "pending" ? "Waiting" : s.status === "done" ? `Done ${s.done_at ? fmtDateTime(s.done_at) : ""}` : `Failed: ${s.failed_reason ? FAIL_LABELS[s.failed_reason] : ""}`}
                      {s.status === "done" && stopEmpties(s) > 0 && ` · ${s.empties_collected} of ${plural(stopEmpties(s), "empty")} swapped${s.empties_collected < stopEmpties(s) ? ` (${stopEmpties(s) - s.empties_collected} short)` : ""}`}
                      {s.status === "done" && s.empties_damaged > 0 && ` · ${s.empties_damaged} damaged${s.damage_reason ? ` (${DAMAGE_LABELS[s.damage_reason].toLowerCase()})` : ""}`}
                      {s.cash_collected > 0 && ` · ${peso(s.cash_collected)} collected`}
                      {s.notes && ` · ${s.notes}`}
                    </small>
                  </div>
                  {(s.proof_photo_url || s.damage_photo_url) && <span className="link small">Photo</span>}
                </a>
              ))}
            </div>
          )}

          <div className="card">
            <h2 className="card-title">History</h2>
            <ol className="history">
              {[...o.history].reverse().map((h, i) => (
                <li key={i}>
                  <i />
                  <div>
                    <strong>{h.label}</strong>
                    <small>{fmtDateTime(h.at)}{h.by ? ` · ${h.by}` : ""}</small>
                    {h.note && <p>{h.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <aside className="detail-side">
          <div className="card">
            <h2 className="card-title">Customer</h2>
            {o.customer ? (
              <>
                <p><strong>{o.customer.full_name}</strong></p>
                {o.customer.phone && <p><a className="link" href={telLink(o.customer.phone)}><Icon name="phone" size={15} /> {fmtPhone(o.customer.phone)}</a></p>}
                {o.customer.email && <p className="muted small">{o.customer.email}</p>}
                <p><Badge tone={o.customer.gallons_owed > 0 ? "warn" : "neutral"}>{gallonsOwedText(o.customer.gallons_owed)}</Badge></p>
                <a className="link small" href={`#/customers?id=${o.customer.id}`}>Customer history <Icon name="arrow" size={13} /></a>
              </>
            ) : <p className="muted">{o.customer_name ?? "Walk-in customer"}</p>}
          </div>
          {o.customer && (
            <div className="card">
              <h2 className="card-title">
                Messages {!!o.unread_messages && <Badge tone="bad">{o.unread_messages} new</Badge>}
              </h2>
              <ChatPanel orderId={o.id} height={420} quickReplies={["Your order is scheduled. Thank you!", "Your water is ready for pick-up.", "We received your GCash payment. Thank you!"]} />
            </div>
          )}
          {o.address && (
            <div className="card">
              <h2 className="card-title">Delivery address</h2>
              <p><strong>{o.address.recipient_name}</strong> · <a className="link" href={telLink(o.address.contact_number)}>{fmtPhone(o.address.contact_number)}</a></p>
              <p className="muted">{o.address.full_address}</p>
              {o.address.landmark && <p className="small">Landmark: {o.address.landmark}</p>}
              {o.address.delivery_notes && <p className="small">Notes: {o.address.delivery_notes}</p>}
              {o.distance_km !== null && <Badge tone="info">{o.distance_km.toFixed(1)} km from branch</Badge>}
              <div className="map-small">
                <RouteMap height={200} origin={{ ...o.branch, name: o.branch.name }} stops={[{ lat: o.address.lat, lng: o.address.lng, label: "●", title: o.address.recipient_name, tone: "deliver" }]} />
              </div>
            </div>
          )}
          <div className="card">
            <KeyValue items={[
              ["Fulfillment", FULFILLMENT_LABELS[o.fulfillment]],
              ...(o.fulfillment !== "walk_in" ? ([["Trip date", fmtDay(o.preferred_date)]] as [string, string][]) : []),
              ["Branch", o.branch.name],
              ...(o.completed_at ? ([["Completed", fmtDateTime(o.completed_at)]] as [string, string][]) : []),
              ...(o.cancel_reason ? ([["Cancel reason", o.cancel_reason]] as [string, string][]) : []),
            ]} />
          </div>
        </aside>
      </div>
    </div>
  );
}

function nextHint(o: OrderDetail): string {
  if (o.status === "pending" && o.fulfillment === "delivery") return o.eta ? `${o.eta.text} Dispatch the area's batch from the Dispatch page, or add it to a trip now.` : "Add this order to a trip. The crew delivers the full gallons and swaps the empties in one visit.";
  if (o.status === "pending" && o.fulfillment === "pickup") return "Prepare the order, then mark it ready so the customer knows to come.";
  if (o.status === "collected") return "Older order: empties are at the station. Mark refilling, then add to a delivery trip.";
  if (o.status === "refilling" && o.fulfillment === "delivery") return "When the water is ready, add the order to a delivery trip.";
  if (o.status === "ready_for_pickup") return "Mark completed when the customer picks up and pays.";
  if (o.status === "delivered") return o.payment_status === "paid" ? "Mark completed to close the order." : "Waiting for payment. COD orders complete when the trip's cash is remitted.";
  if (o.status === "scheduled") return "This order is on a trip. It moves forward as the crew records each stop.";
  return "";
}
