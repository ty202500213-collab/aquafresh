// Dispatch queue: delivery orders waiting for a truck, grouped by barangay. A batch is ready when it
// reaches the branch's truck minimum, has an express order, or hits the cutoff / max wait.
import { api, type Branch, type DispatchGroup } from "../lib/api";
import { useResource } from "../lib/hooks";
import { PAYMENT_SHORT, fmtTime, fmtWhen, peso, timeAgo, today } from "../lib/format";
import { navigate } from "../lib/router";
import { Icon } from "../ui/Icon";
import { Badge, Button, EmptyState, LoadError, Spinner, useConfirm } from "../ui/kit";
import { useAdmin } from "./AdminApp";

const READY_TEXT: Record<NonNullable<DispatchGroup["ready_reason"]>, string> = {
  express: "Express order",
  full: "Truck minimum reached",
  cutoff: "Cutoff reached",
  max_wait: "Waited the maximum time",
};

export function Dispatch() {
  const { branchId, isManager } = useAdmin();
  const data = useResource(() => api.dispatch(branchId), [branchId], 30000);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">DISPATCH QUEUE</span>
          <h1>Dispatch</h1>
          <p className="muted">Orders wait here per barangay. Send a truck when a batch is ready — or anytime with Force dispatch.</p>
        </div>
      </div>
      {data.loading && !data.data ? <Spinner /> : data.error || !data.data ? <LoadError error={data.error} onRetry={data.reload} /> : (
        data.data.branches.map(({ branch, groups }) => (
          <section key={branch.id} className="dispatch-branch">
            <div className="section-head">
              <h2>{branch.name}</h2>
              <p className="muted small">
                Truck leaves at {branch.dispatch_min_gallons} gallons, or by {fmtTime(branch.dispatch_cutoff_time)}
                {branch.dispatch_max_wait_hours ? `, or after ${branch.dispatch_max_wait_hours} h of waiting` : ""} — whichever comes first.
                {isManager && <> <a className="link" href="#/branches">Change</a></>}
              </p>
            </div>
            {!groups.length ? (
              <EmptyState icon="truck" title="Nothing waiting">New delivery orders show up here until they're put on a trip.</EmptyState>
            ) : (
              <div className="dispatch-grid">
                {groups.map((g) => <BatchCard key={g.key} g={g} branch={branch} canDispatch={isManager} />)}
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );
}

function BatchCard({ g, branch, canDispatch }: { g: DispatchGroup; branch: Branch; canDispatch: boolean }) {
  const confirm = useConfirm();
  const pct = Math.min(100, (g.gallons / Math.max(1, g.min_gallons)) * 100);
  const dispatch = async () => {
    if (!g.ready) {
      const ok = await confirm({
        title: `Force dispatch ${g.area}?`,
        message: `Only ${g.gallons} of ${g.min_gallons} gallons are queued. The batch would normally leave by ${fmtWhen(g.deadline)}.`,
        confirmLabel: "Dispatch now",
      });
      if (!ok) return;
    }
    navigate(`/trips?new=1&branch=${branch.id}&trip_date=${today()}&orders=${g.orders.map((o) => o.id).join(",")}`);
  };
  return (
    <article className={`card batch-card ${g.ready ? "ready" : ""}`}>
      <div className="batch-head">
        <div>
          <h3>{g.area}</h3>
          <small>{g.orders.length} order{g.orders.length === 1 ? "" : "s"} · oldest {timeAgo(g.oldest_at).toLowerCase()}</small>
        </div>
        {g.ready ? <Badge tone="ok">Ready · {READY_TEXT[g.ready_reason!]}</Badge> : <Badge tone="info">Waiting</Badge>}
      </div>
      <div className="batch-meter">
        <div className="capacity"><i className={g.ready ? "ok" : ""} style={{ width: `${pct}%` }} /></div>
        <small><strong>{g.gallons}</strong> / {g.min_gallons} gal{!g.ready && ` · leaves by ${fmtWhen(g.deadline)}`}</small>
      </div>
      <ul className="batch-orders">
        {g.orders.map((o) => (
          <li key={o.id}>
            <a className="link" href={`#/orders/${o.id}`}>{o.order_no}</a>
            <span>{o.customer_name} · {o.items_text}</span>
            <span className="batch-order-meta">
              {o.is_express && <Badge tone="bad">Express</Badge>}
              <small>{PAYMENT_SHORT[o.payment_method]} {peso(o.total)}</small>
            </span>
          </li>
        ))}
      </ul>
      {canDispatch && (
        <Button block variant={g.ready ? "primary" : "secondary"} icon="truck" onClick={dispatch}>
          {g.ready ? "Dispatch batch" : "Force dispatch"}
        </Button>
      )}
      {!canDispatch && <p className="muted small"><Icon name="info" size={14} /> A branch manager sends the truck.</p>}
    </article>
  );
}
