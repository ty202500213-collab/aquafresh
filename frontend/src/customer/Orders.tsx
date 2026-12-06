import { useState } from "react";
import { api, type CartItem, type OrderDetail } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import {
  DAMAGE_LABELS, FAIL_LABELS, FULFILLMENT_LABELS, PAYMENT_LABELS, STATUS_ORDER, fmtDate, fmtDateTime, fmtDay, fmtPhone, fmtWhen, peso, stopEmpties, trackingSteps, plural } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { CUSTOMER_QUICK_REPLIES, ChatModal } from "../ui/Chat";
import { Icon } from "../ui/Icon";
import {
  Alert, Button, EmptyState, Input, KeyValue, LoadError, Pager, PaymentBadge, PhotoInput, Segmented, Spinner, Stars, StatusBadge,
  Textarea, compressImage, useConfirm, useToast,
} from "../ui/kit";

export function OrdersPage() {
  const [tab, setTab] = useState<"active" | "past">("active");
  const [page, setPage] = useState(1);
  const paged = useResource(() => api.myOrders({ status: tab, page }), [tab, page], 30000);
  const orders = { ...paged, data: paged.data?.orders };
  const list = orders.data ?? [];
  const changeTab = (t: "active" | "past") => { setTab(t); setPage(1); };
  const goPage = (p: number) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); };
  return (
    <section className="page narrow">
      <div className="page-head">
        <div>
          <span className="kicker">MY ORDERS</span>
          <h1>Track every drop</h1>
        </div>
      </div>
      <Segmented value={tab} onChange={changeTab} options={[{ value: "active", label: "Active" }, { value: "past", label: "History" }]} />
      {orders.loading && !orders.data ? (
        <Spinner />
      ) : orders.error ? (
        <LoadError error={orders.error} onRetry={orders.reload} />
      ) : !list.length ? (
        <EmptyState
          icon="orders"
          title={tab === "active" ? "No active orders" : "No past orders yet"}
          action={<Button onClick={() => navigate("/")}>Order water</Button>}
        >
          {tab === "active" ? "When you place an order, you can follow it here." : "Completed and cancelled orders appear here."}
        </EmptyState>
      ) : (
        <div className="order-list">
          {list.map((o) => {
            const steps = trackingSteps(o.fulfillment, (o.items_text ?? "").toLowerCase().includes("refill"));
            const idx = steps.findIndex((s) => s.status === o.status);
            return (
              <a key={o.id} href={`#/orders/${o.id}`} className="order-card">
                <div className="order-card-top">
                  <div>
                    <small>{o.order_no} · {fmtDate(o.created_at)}</small>
                    <h3>{o.items_text}</h3>
                  </div>
                  <StatusBadge status={o.status} />
                </div>
                {o.status !== "cancelled" && steps.length > 1 && (
                  <div className="progress-line">
                    {steps.map((s, i) => <i key={s.status} className={i <= Math.max(idx, statusRank(o.status, steps)) ? "on" : ""} />)}
                  </div>
                )}
                <div className="order-meta">
                  <span><Icon name={o.fulfillment === "pickup" ? "store" : "truck"} size={16} /> {FULFILLMENT_LABELS[o.fulfillment]} · {o.branch_name}</span>
                  <strong>{peso(o.total)}</strong>
                </div>
                {!!o.unread_messages && <span className="msg-hint"><Icon name="message" size={14} /> {o.unread_messages} new message{o.unread_messages > 1 ? "s" : ""}</span>}
                {o.status === "completed" && o.rating == null && <span className="rate-hint"><Icon name="star" size={14} /> Rate this order</span>}
              </a>
            );
          })}
        </div>
      )}
      {paged.data && <Pager page={paged.data.page} pages={paged.data.pages} total={paged.data.total} pageSize={paged.data.page_size}
        onPage={goPage} noun="orders" />}
    </section>
  );
}

/** Position of a status within the displayed steps (statuses not shown map to the last step reached). */
function statusRank(status: string, steps: { status: string }[]) {
  const pos = STATUS_ORDER.indexOf(status as never);
  let best = 0;
  steps.forEach((s, i) => {
    if (STATUS_ORDER.indexOf(s.status as never) <= pos) best = i;
  });
  return best;
}

export function OrderDetailPage({ id, onReorder }: { id: number; onReorder: (items: CartItem[]) => void }) {
  const { query } = useRoute();
  const isNew = query.get("new") === "1";
  const order = useResource(() => api.order(id).then((r) => r.order), [id], 20000);
  const confirm = useConfirm();
  const toast = useToast();
  const cancel = useAction();
  const [chatOpen, setChatOpen] = useState(query.get("chat") === "1");

  if (order.loading && !order.data) return <Spinner />;
  if (order.error || !order.data) return <LoadError error={order.error} onRetry={order.reload} />;
  const o = order.data;

  const hasRefill = o.items.some((i) => i.needs_empty_return);
  const steps = trackingSteps(o.fulfillment, hasRefill);
  const current = statusRank(o.status, steps);
  // Each step shows the event that first reached it in the current attempt. When an order falls
  // back (e.g. a failed delivery returns it to Pending), later steps start over as "Waiting".
  const rankOf = (status: string) => statusRank(status, steps);
  let cycleStart = 0;
  o.history.forEach((h, i) => {
    if (i > 0 && rankOf(h.status) < rankOf(o.history[i - 1].status)) cycleStart = i;
  });
  const historyFor = (status: string) => {
    if (status === steps[0]?.status) return o.history.find((h) => h.status === status);
    if (rankOf(status) > current) return undefined;
    return o.history.slice(cycleStart).find((h) => h.status === status);
  };

  const doCancel = async () => {
    const r = await confirm({
      title: "Cancel this order?",
      message: "You can only cancel before the branch schedules it.",
      confirmLabel: "Cancel order",
      tone: "danger",
      input: { label: "Reason (optional)", placeholder: "e.g. Ordered by mistake" },
    });
    if (!r) return;
    const res = await cancel.run(() => api.cancelOrder(o.id, r.value || "Cancelled by customer"));
    if (res) {
      order.setData(res.order);
      toast("Order cancelled");
    } else toast(cancel.error || "Couldn't cancel", "bad");
  };

  return (
    <section className="page narrow">
      <button type="button" className="back-link" onClick={() => navigate("/orders")}><Icon name="back" size={18} /> My orders</button>

      {isNew && o.status === "pending" && (
        <div className="success-banner">
          <div className="success-check"><Icon name="check" size={30} /></div>
          <div>
            <strong>Order placed!</strong>
            <p>{o.fulfillment === "delivery" ? (o.eta?.text ?? `We'll schedule it for ${fmtDay(o.preferred_date)}.`) : "We'll let you know when it's ready."} You'll get updates here.</p>
          </div>
        </div>
      )}

      <div className="order-head card">
        <div>
          <small className="muted">{o.order_no} · Placed {fmtDateTime(o.created_at)}</small>
          <h1>{o.status === "cancelled" ? "Order cancelled" : o.status_label}</h1>
          <p className="muted">{FULFILLMENT_LABELS[o.fulfillment]} · {o.branch.name}</p>
        </div>
        <StatusBadge status={o.status} />
      </div>

      {(o.status !== "cancelled" || !!o.unread_messages) && o.fulfillment !== "walk_in" && (
        <button type="button" className="card chat-launch" onClick={() => setChatOpen(true)}>
          <span className="chat-launch-icon"><Icon name="message" /></span>
          <span className="chat-launch-text">
            <strong>Message {o.status === "out_for_delivery" ? "your driver" : "the branch"}</strong>
            <small>{o.status === "out_for_delivery" ? `Your driver and ${o.branch.name} will see your message.` : `Questions about this order? Chat with ${o.branch.name}.`}</small>
          </span>
          {!!o.unread_messages && <i className="badge-dot static">{o.unread_messages}</i>}
          <Icon name="chevron" size={18} />
        </button>
      )}

      {o.payment_method === "gcash" && o.payment_status !== "paid" && o.status !== "cancelled" && (
        <GcashPanel order={o} onUpdated={order.setData} />
      )}

      {o.status === "cancelled" ? (
        <Alert tone="bad">{o.cancel_reason ? `Reason: ${o.cancel_reason}` : "This order was cancelled."}</Alert>
      ) : (
        <div className="card">
          <h2 className="card-title">Tracking</h2>
          <ol className="timeline">
            {steps.map((s, i) => {
              const h = historyFor(s.status);
              const state = i < current ? "done" : i === current ? "current" : "";
              return (
                <li key={s.status} className={state}>
                  <i>{i < current || (i === current && ["delivered", "completed"].includes(s.status)) ? <Icon name="check" size={13} /> : i + 1}</i>
                  <div>
                    <strong>{s.label}</strong>
                    <small>{h ? `${fmtDateTime(h.at)}${h.note ? ` · ${h.note}` : ""}` : i === current ? "Current status" : "Waiting"}</small>
                  </div>
                </li>
              );
            })}
          </ol>
          {o.eta && o.status !== "out_for_delivery" && (
            <div className="eta-box">
              <Icon name={o.eta.status === "queued" ? "clock" : "truck"} size={20} />
              <div>
                <strong>
                  {o.eta.status === "queued" && o.eta.leaves_by ? `Truck leaves by ${fmtWhen(o.eta.leaves_by)}` : o.eta.status === "trip" && o.eta.leaves_by ? `Leaves ${fmtWhen(o.eta.leaves_by)}` : o.eta.status === "ready" ? "Your batch is ready" : "Estimated delivery"}
                </strong>
                <small>{o.eta.text}{hasRefill ? " Please have your empty gallons ready." : ""}</small>
                {o.eta.status === "queued" && o.eta.batch_gallons !== undefined && o.eta.min_gallons !== undefined && (
                  <div className="capacity"><i style={{ width: `${Math.min(100, (o.eta.batch_gallons / Math.max(1, o.eta.min_gallons)) * 100)}%` }} /></div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <h2 className="card-title">Items</h2>
        <div className="summary-lines">
          {o.items.map((i) => (
            <div key={i.product_id}>
              <span>{i.qty} × {i.product_name}</span>
              <strong>{peso(i.qty * i.unit_price)}</strong>
            </div>
          ))}
          {o.delivery_fee > 0 && <div><span>Delivery fee</span><strong>{peso(o.delivery_fee)}</strong></div>}
          {o.express_fee > 0 && <div><span>Express delivery</span><strong>{peso(o.express_fee)}</strong></div>}
          {o.charges.map((c, i) => (
            <div key={i} className="charge-line"><span>{c.qty} × {c.label}<small>{peso(c.unit_amount)} each</small></span><strong>{peso(c.amount)}</strong></div>
          ))}
          <div className="summary-total"><span>Total</span><strong>{peso(o.total)}</strong></div>
        </div>
        <KeyValue
          items={[
            ["Payment", <span key="p">{PAYMENT_LABELS[o.payment_method]} <PaymentBadge status={o.payment_status} /></span>],
            ...(o.address ? ([["Deliver to", <span key="a">{o.address.recipient_name} · {fmtPhone(o.address.contact_number)}<br />{o.address.full_address}</span>]] as [string, React.ReactNode][]) : []),
            ["Branch", <span key="b">{o.branch.name} · <a className="link" href={`tel:${o.branch.contact_number}`}>{fmtPhone(o.branch.contact_number)}</a></span>],
            ...(o.notes ? ([["Your notes", o.notes]] as [string, string][]) : []),
          ]}
        />
      </div>

      {o.stops.some((s) => s.status !== "pending") && (
        <div className="card">
          <h2 className="card-title">Delivery records</h2>
          {o.stops.filter((s) => s.status !== "pending").map((s) => (
            <div key={s.id} className="stop-record">
              <Icon name={s.status === "done" ? "check" : "alert"} size={18} />
              <div>
                <strong>{s.stop_type === "collect_empty" ? "Empties pickup" : stopEmpties(s) ? "Delivery & swap" : "Delivery"} · {s.status === "done" ? "Done" : "Missed"}</strong>
                <small>
                  {s.done_at && fmtDateTime(s.done_at)}
                  {s.failed_reason && ` · ${FAIL_LABELS[s.failed_reason]}`}
                  {s.status === "done" && stopEmpties(s) > 0 && ` · ${s.empties_collected} of ${plural(stopEmpties(s), "empty")} swapped`}
                  {s.status === "done" && s.empties_damaged > 0 && ` · ${s.empties_damaged} damaged${s.damage_reason ? ` (${DAMAGE_LABELS[s.damage_reason].toLowerCase()})` : ""}`}
                </small>
              </div>
              {s.proof_photo_url && <a href={s.proof_photo_url} target="_blank" rel="noreferrer" className="link small">Photo</a>}
            </div>
          ))}
        </div>
      )}

      {["delivered", "completed"].includes(o.status) && <FeedbackCard order={o} onUpdated={order.setData} />}

      <div className="action-row">
        {o.status === "pending" && (
          <Button variant="danger" icon="x" busy={cancel.busy} onClick={doCancel}>Cancel order</Button>
        )}
        {["completed", "cancelled", "delivered"].includes(o.status) && (
          <Button variant="secondary" icon="refresh" onClick={() => onReorder(o.items.map((i) => ({ product_id: i.product_id, qty: i.qty })))}>
            Order again
          </Button>
        )}
      </div>
      <ChatModal
        open={chatOpen}
        onClose={() => { setChatOpen(false); void order.reload(true); }}
        orderId={o.id}
        title={`Chat · ${o.order_no}`}
        quickReplies={CUSTOMER_QUICK_REPLIES}
      />
    </section>
  );
}

function GcashPanel({ order, onUpdated }: { order: OrderDetail; onUpdated: (o: OrderDetail) => void }) {
  const [ref, setRef] = useState(order.gcash_ref_no ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [editing, setEditing] = useState(order.payment_status === "unpaid");
  const { busy, error, fields, run } = useAction();
  const toast = useToast();

  const submit = async () => {
    const form = new FormData();
    form.set("gcash_ref_no", ref);
    if (file) form.set("screenshot", await compressImage(file));
    const r = await run(() => api.gcashProof(order.id, form));
    if (r) {
      onUpdated(r.order);
      setEditing(false);
      toast("Payment submitted. We'll verify it shortly.");
    }
  };

  if (!editing) {
    return (
      <Alert tone="info" icon="clock">
        GCash payment (ref <strong>{order.gcash_ref_no}</strong>) is being verified by the branch.{" "}
        <button type="button" className="link-btn" onClick={() => setEditing(true)}>Resubmit</button>
      </Alert>
    );
  }
  return (
    <div className="card gcash-card">
      <div className="gcash-head">
        <span className="gcash-logo">G</span>
        <div>
          <h2 className="card-title">Pay {peso(order.total)} with GCash</h2>
          <p>Send to <strong>{order.branch.gcash_name ?? order.branch.name}</strong> · <strong className="mono">{fmtPhone(order.branch.gcash_number)}</strong></p>
        </div>
      </div>
      <ol className="gcash-steps">
        <li>Open GCash → <b>Send Money</b> → enter the number above.</li>
        <li>Send exactly <b>{peso(order.total)}</b>. Put <b>{order.order_no}</b> in the message.</li>
        <li>Enter the reference number and upload the receipt screenshot.</li>
      </ol>
      <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
      <Input label="GCash reference number" inputMode="numeric" value={ref} error={fields.gcash_ref_no} onChange={(e) => setRef(e.target.value)} placeholder="e.g. 1029 384 756" />
      <PhotoInput file={file} onChange={setFile} label="Upload receipt screenshot" />
      {fields.screenshot && <span className="field-error">{fields.screenshot}</span>}
      <Button block busy={busy} icon="check" onClick={submit}>Submit payment</Button>
    </div>
  );
}

function FeedbackCard({ order, onUpdated }: { order: OrderDetail; onUpdated: (o: OrderDetail) => void }) {
  const [rating, setRating] = useState(order.feedback?.rating ?? 0);
  const [comment, setComment] = useState(order.feedback?.comment ?? "");
  const [editing, setEditing] = useState(!order.feedback);
  const { busy, error, run } = useAction();
  const toast = useToast();

  if (!editing && order.feedback) {
    return (
      <div className="card">
        <h2 className="card-title">Your rating</h2>
        <Stars value={order.feedback.rating} />
        {order.feedback.comment && <p className="quote">“{order.feedback.comment}”</p>}
        <button type="button" className="link-btn" onClick={() => setEditing(true)}>Edit rating</button>
      </div>
    );
  }
  return (
    <div className="card">
      <h2 className="card-title">How was your order?</h2>
      <Stars value={rating} onChange={setRating} size={30} />
      <Textarea label="Comments (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} placeholder="Tell us about the water, the crew or the timing" />
      <Alert>{error}</Alert>
      <Button busy={busy} disabled={!rating} onClick={async () => {
        const r = await run(() => api.feedback(order.id, rating, comment));
        if (r) {
          onUpdated(r.order);
          setEditing(false);
          toast("Thanks for your feedback!");
        }
      }}>Submit rating</Button>
    </div>
  );
}
