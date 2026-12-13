// Shared refill containers per branch: Filled -> vehicle -> customer (swap) -> Empty -> Refill -> Filled.
import { useState } from "react";
import { api, type GallonAction, type GallonPool } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { fmtDateTime, timeAgo } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, Input, LoadError, Modal, Pager, Segmented, Spinner, Textarea, useToast } from "../ui/kit";

type Data = Awaited<ReturnType<typeof api.gallons>>;

const KIND_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All movements" },
  { value: "load", label: "Loaded for delivery" },
  { value: "swap", label: "Delivered & swapped" },
  { value: "return_full", label: "Returned full" },
  { value: "refill", label: "Refilled" },
  { value: "add_new", label: "New gallons added" },
  { value: "damaged", label: "Marked damaged" },
  { value: "dispose", label: "Disposed" },
  { value: "correction", label: "Count corrections" },
];

export function GallonPoolSection({ branchId }: { branchId: number | null }) {
  const [kind, setKind] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const data = useResource(
    () => api.gallons({ branch_id: branchId, kind, from, to, page, page_size: pageSize }),
    [branchId, kind, from, to, page, pageSize],
    60000,
  );
  const [open, setOpen] = useState<{ pool: GallonPool; action: GallonAction } | null>(null);
  const filter = (fn: () => void) => { fn(); setPage(1); };

  if (data.loading && !data.data) return <Spinner />;
  if (data.error || !data.data) return <LoadError error={data.error} onRetry={data.reload} />;

  return (
    <>
      <div className="section-head">
        <h2>Refill gallons</h2>
        <p className="muted small">Shared containers. Trips take them from Filled, swaps bring empties back to Empty, and Refill turns empties into filled ones.</p>
      </div>
      <div className="pool-grid">
        {data.data.pools.map((p) => {
          const short = p.needed_for_planned_trips > p.filled;
          return (
            <article key={p.branch_id} className={`card pool-card ${short ? "low" : ""}`}>
              <div className="stock-head">
                <div>
                  <small>{p.branch_name}</small>
                  <h3>Gallon pool</h3>
                </div>
                {short ? <Badge tone="bad">Short for trips</Badge> : <Badge tone="ok">Ready</Badge>}
              </div>
              <div className="pool-counts four">
                <div className="pc filled"><Icon name="gallonFull" size={30} className="pc-icon" /><span>Filled</span><strong>{p.filled}</strong><small>ready to deliver</small></div>
                <div className="pc empty"><Icon name="gallonEmpty" size={30} className="pc-icon" /><span>Empty</span><strong>{p.empty}</strong><small>to refill</small></div>
                <div className="pc customers"><Icon name="gallonOut" size={30} className="pc-icon" /><span>With customers</span><strong>{Math.max(0, p.with_customers)}</strong><small>not returned yet</small></div>
                <div className="pc damaged"><Icon name="gallonCracked" size={30} className="pc-icon" /><span>Damaged</span><strong>{p.damaged}</strong><small>out of use</small></div>
              </div>
              <div className="pool-meta">
                <span><Icon name="truck" size={15} /> {p.on_trucks} on trucks now</span>
                <span className={short ? "text-bad" : ""}><Icon name="calendar" size={15} /> {p.needed_for_planned_trips} needed for planned trips</span>
                {p.with_customers < 0 && <span><Icon name="user" size={15} /> Customers returned {-p.with_customers} more than they took</span>}
              </div>
              {short && (
                <Alert tone="warn">
                  Planned trips need {p.needed_for_planned_trips} filled gallons but only {p.filled} are ready.
                  {p.empty > 0 ? ` Refill up to ${p.empty} empties.` : " Add new gallons or remove stops."}
                </Alert>
              )}
              <div className="action-row">
                <Button icon="droplet" disabled={!p.empty} onClick={() => setOpen({ pool: p, action: "refill" })}>Refill</Button>
                <Button variant="secondary" icon="plus" onClick={() => setOpen({ pool: p, action: "add_new" })}>Add new</Button>
                <Button variant="secondary" icon="alert" onClick={() => setOpen({ pool: p, action: "damaged" })}>Damaged</Button>
                <Button variant="ghost" icon="edit" onClick={() => setOpen({ pool: p, action: "correction" })}>Correct counts</Button>
              </div>
              <p className="muted small">Updated {timeAgo(p.updated_at)}</p>
            </article>
          );
        })}
      </div>

      <section className="card">
        <h2 className="card-title">Gallon movements</h2>
        <div className="filter-bar">
          <select value={kind} onChange={(e) => filter(() => setKind(e.target.value))} aria-label="Movement type">
            {KIND_FILTERS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          <input type="date" value={from} max={to || undefined} onChange={(e) => filter(() => setFrom(e.target.value))} aria-label="From date" />
          <span className="muted">to</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => filter(() => setTo(e.target.value))} aria-label="To date" />
          {(kind || from || to) && <button type="button" className="link-btn" onClick={() => filter(() => { setKind(""); setFrom(""); setTo(""); })}>Clear</button>}
        </div>
        {!data.data.movements.length ? <p className="muted">{kind || from || to ? "No movements match these filters." : "No movements yet. Start with “Correct counts” to enter what each branch has."}</p> : (
          <div className="table">
            <div className="tr th"><span>When</span><span>What</span><span>By</span><span className="num">Filled</span><span className="num">Empty</span><span className="num">Damaged</span></div>
            {data.data.movements.map((m) => (
              <div key={m.id} className="tr">
                <span data-label="When">{fmtDateTime(m.created_at)}<small>{m.branch_name}</small></span>
                <span data-label="What">
                  {m.kind_label}
                  {(m.order_no || m.trip_label) && (
                    <small>
                      {m.order_no && <a className="link" href={`#/orders/${m.order_id}`}>{m.order_no}</a>}
                      {m.order_no && m.trip_label && " · "}
                      {m.trip_label && <a className="link" href={`#/trips/${m.trip_id}`}>{m.trip_label}</a>}
                    </small>
                  )}
                  {m.note && <small>{m.note}</small>}
                  {m.owed_change !== 0 && <small className={m.owed_change > 0 ? "text-bad" : "text-ok"}>Customer {m.owed_change > 0 ? `kept ${m.owed_change}` : `returned ${-m.owed_change} extra`}</small>}
                </span>
                <span data-label="By">{m.by ?? "—"}</span>
                <Delta label="Filled" n={m.filled_change} />
                <Delta label="Empty" n={m.empty_change} />
                <Delta label="Damaged" n={m.damaged_change} />
              </div>
            ))}
          </div>
        )}
        <Pager page={data.data.movements_page.page} pages={data.data.movements_page.pages} total={data.data.movements_page.total}
          pageSize={pageSize} onPageSize={(n) => filter(() => setPageSize(n))} onPage={setPage} noun="movements" />
      </section>

      {open && (
        <GallonModal pool={open.pool} action={open.action} onClose={() => setOpen(null)}
          onSaved={(d) => { data.setData(d); setPage(1); setOpen(null); }} />
      )}
    </>
  );
}

function Delta({ label, n }: { label: string; n: number }) {
  return (
    <span data-label={label} className={`num ${n < 0 ? "text-bad" : n > 0 ? "text-ok" : "muted"}`}>
      {n === 0 ? "—" : <strong>{n > 0 ? "+" : ""}{n}</strong>}
    </span>
  );
}

const TITLES: Record<GallonAction, string> = {
  refill: "Refill empty gallons",
  add_new: "Add new gallons",
  damaged: "Mark gallons as damaged",
  dispose: "Dispose damaged gallons",
  correction: "Correct the counts",
};

function GallonModal({ pool, action: initial, onClose, onSaved }: {
  pool: GallonPool; action: GallonAction; onClose: () => void; onSaved: (d: Data) => void;
}) {
  const [action, setAction] = useState<GallonAction>(initial);
  const [qty, setQty] = useState(initial === "refill" ? String(pool.empty) : "");
  const [from, setFrom] = useState<"empty" | "filled">("empty");
  const [counts, setCounts] = useState({ filled: String(pool.filled), empty: String(pool.empty), damaged: String(pool.damaged) });
  const [note, setNote] = useState("");
  const save = useAction();
  const toast = useToast();
  const n = parseInt(qty || "0", 10) || 0;

  const after = (() => {
    const p = { filled: pool.filled, empty: pool.empty, damaged: pool.damaged };
    if (action === "refill") { p.empty -= n; p.filled += n; }
    if (action === "add_new") p.filled += n;
    if (action === "damaged") { p[from] -= n; p.damaged += n; }
    if (action === "dispose") p.damaged -= n;
    if (action === "correction") return { filled: Number(counts.filled) || 0, empty: Number(counts.empty) || 0, damaged: Number(counts.damaged) || 0 };
    return p;
  })();
  const invalid = after.filled < 0 || after.empty < 0 || after.damaged < 0;

  const submit = async () => {
    const r = await save.run(() => api.adjustGallons(action === "correction"
      ? { branch_id: pool.branch_id, action, filled: after.filled, empty: after.empty, damaged: after.damaged, note: note.trim() || undefined }
      : { branch_id: pool.branch_id, action, qty: n, from: action === "damaged" ? from : undefined, note: note.trim() || undefined }));
    if (r) {
      toast("Gallon counts updated");
      onSaved(r);
    }
  };

  return (
    <Modal open onClose={onClose} size="sm" kicker={pool.branch_name} title={TITLES[action]}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" disabled={invalid || (action !== "correction" && n < 1)} onClick={submit}>Save</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        {initial === "damaged" || initial === "dispose" ? (
          <Segmented value={action} onChange={(v) => { setAction(v); setQty(""); }} options={[
            { value: "damaged", label: "Mark damaged" },
            { value: "dispose", label: "Dispose" },
          ]} />
        ) : null}
        {action === "correction" ? (
          <>
            <p className="muted small">Enter what you counted. The difference is logged.</p>
            <div className="grid-3">
              {(["filled", "empty", "damaged"] as const).map((k) => (
                <Input key={k} label={k[0].toUpperCase() + k.slice(1)} inputMode="numeric" value={counts[k]} error={save.fields[k]}
                  onChange={(e) => setCounts((c) => ({ ...c, [k]: e.target.value.replace(/\D/g, "") }))} />
              ))}
            </div>
          </>
        ) : (
          <>
            {action === "damaged" && (
              <Segmented value={from} onChange={setFrom} options={[
                { value: "empty", label: `From empty (${pool.empty})` },
                { value: "filled", label: `From filled (${pool.filled})` },
              ]} />
            )}
            <Input label="How many gallons?" inputMode="numeric" value={qty} error={save.fields.qty}
              hint={action === "refill" ? `${pool.empty} empty gallons waiting` : action === "add_new" ? "New containers bought and filled" : action === "dispose" ? "Thrown away or returned to the supplier" : undefined}
              onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} />
          </>
        )}
        <div className={`pool-preview ${invalid ? "bad" : ""}`}>
          <Icon name="arrow" size={14} /> After: <strong>{after.filled}</strong> filled · <strong>{after.empty}</strong> empty · <strong>{after.damaged}</strong> damaged
        </div>
        <Textarea label={action === "correction" ? "Note (required)" : "Note (optional)"} value={note} error={save.fields.note}
          onChange={(e) => setNote(e.target.value)} rows={2} maxLength={255}
          placeholder={action === "correction" ? "e.g. Physical count, Nov 11 closing" : action === "damaged" ? "e.g. Cracked handle" : undefined} />
      </div>
    </Modal>
  );
}
