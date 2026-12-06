// Daily cash closing (manager counts the drawer, owner reviews) and the audit log.
import { useState } from "react";
import { api, type CashClosing } from "../lib/api";
import { useAction, useDebounced, useResource } from "../lib/hooks";
import { addDays, fmtDate, fmtDateTime, fmtDay, peso, today } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, EmptyState, Input, KeyValue, LoadError, Modal, Pager, Spinner, Textarea, useToast } from "../ui/kit";
import { useActiveBranch, useAdmin } from "./AdminApp";
import { RangePicker } from "./Reports";

// ------------------------------------------------------------------ cash closing

export function CashClosingPage() {
  const { isOwner, branches, setBranchId } = useAdmin();
  const branch = useActiveBranch();
  const [date, setDate] = useState(today());
  const [ver, setVer] = useState(0); // bumps after a save so the closings list refreshes

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">CASH</span>
          <h1>Daily cash closing</h1>
          <p className="muted">Count the drawer at the end of the day. The owner reviews every closing.</p>
        </div>
      </div>
      {!branch ? (
        <EmptyState icon="store" title="Choose a branch">
          Closing is per branch.
          <span className="chip-row">{branches.map((b) => <button key={b.id} type="button" className="chip" onClick={() => setBranchId(b.id)}>{b.name}</button>)}</span>
        </EmptyState>
      ) : (
        <>
          <div className="filter-bar">
            <input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Day" />
            <button type="button" className={`chip ${date === today() ? "active" : ""}`} onClick={() => setDate(today())}>Today</button>
            <button type="button" className={`chip ${date === addDays(today(), -1) ? "active" : ""}`} onClick={() => setDate(addDays(today(), -1))}>Yesterday</button>
          </div>
          <DayClosing branchId={branch.id} date={date} onSaved={() => setVer((v) => v + 1)} />
        </>
      )}
      <ClosingHistory isOwner={isOwner} ver={ver} />
    </div>
  );
}

function DayClosing({ branchId, date, onSaved }: { branchId: number; date: string; onSaved?: () => void }) {
  const data = useResource(() => api.cashClosing(branchId, date), [branchId, date]);
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const save = useAction();
  const toast = useToast();

  if (data.loading && !data.data) return <Spinner />;
  if (data.error || !data.data) return <LoadError error={data.error} onRetry={data.reload} />;
  const { summary: s, closing: c } = data.data;
  const countedNum = parseFloat(counted);
  const diff = Number.isFinite(countedNum) ? countedNum - s.expected_cash : 0;
  // Cash that arrived after the day was closed (e.g. a late remittance) makes the closing out of date.
  const stale = !!c && Math.abs(c.expected_cash - s.expected_cash) >= 0.01;
  const cashLines = s.lines.filter((l) => l.payment_method !== "gcash");
  const gcashLines = s.lines.filter((l) => l.payment_method === "gcash");
  const lineRows = (lines: typeof s.lines) => (
    <div className="table">
      <div className="tr th"><span>Time</span><span>What</span><span>By</span><span className="num">Amount</span></div>
      {lines.map((l) => (
        <div key={l.id} className="tr">
          <span data-label="Time">{fmtDateTime(l.created_at)}</span>
          <span data-label="What">{l.action_label}<small>{l.details}</small></span>
          <span data-label="By">{l.by ?? "—"}</span>
          <span data-label="Amount" className="num"><strong>{peso(l.amount ?? 0)}</strong></span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="detail-grid">
      <div className="detail-main">
        <section className="card">
          <h2 className="card-title">{fmtDay(date)} · cash that should be in the drawer</h2>
          <div className="summary-lines">
            <div><span>Walk-in cash sales</span><strong>{peso(s.walkin_cash)}</strong></div>
            <div><span>Cash paid at the counter</span><strong>{peso(s.counter_cash)}</strong></div>
            <div><span>Remittances received from drivers</span><strong>{peso(s.remittances)}</strong></div>
            <div className="summary-total"><span>Expected cash</span><strong>{peso(s.expected_cash)}</strong></div>
          </div>
          <KeyValue items={[
            ["GCash (not in the drawer)", peso(s.gcash)],
            ["Collected at the door today", peso(s.collected_at_door)],
            ["Still with drivers (not yet counted)", <span key="u" className={s.unremitted_cash > 0 ? "text-warn" : ""}>{peso(s.unremitted_cash)}</span>],
          ]} />
          {s.open_discrepancies > 0 && <Alert tone="warn">{s.open_discrepancies} remittance{s.open_discrepancies === 1 ? " has" : "s have"} a discrepancy waiting to be verified. <a className="link" href="#/remittances">Open remittances</a></Alert>}
        </section>

        <section className="card">
          <h2 className="card-title">What went into the drawer</h2>
          {!cashLines.length ? <p className="muted">No cash recorded on this day.</p> : lineRows(cashLines)}
        </section>
        {gcashLines.length > 0 && (
          <section className="card">
            <h2 className="card-title">GCash payments (not in the drawer)</h2>
            {lineRows(gcashLines)}
          </section>
        )}
      </div>

      <aside className="detail-side">
        <section className="card">
          <h2 className="card-title">Close the day</h2>
          {c ? <ClosingSummaryBox c={c} /> : <p className="muted small">Not closed yet.</p>}
          {stale && c && (
            <Alert tone="warn">
              {peso(s.expected_cash - c.expected_cash)} more cash came in after this day was closed. Count the drawer again and update the closing{c.reviewed_at ? " — the owner will need to review it again" : ""}.
            </Alert>
          )}
          {(!c || !c.reviewed_at || stale) && (
            <div className="form-stack">
              <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
              <Input label="Cash you counted (₱)" inputMode="decimal" value={counted} error={save.fields.counted_cash}
                onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))} placeholder={s.expected_cash.toFixed(2)} />
              {counted !== "" && Math.abs(diff) >= 0.01 && <Alert tone={diff < 0 ? "bad" : "warn"}>{diff < 0 ? `Short by ${peso(-diff)}` : `Over by ${peso(diff)}`}. Explain below.</Alert>}
              <Textarea label="Note" value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} />
              <Button block icon="check" busy={save.busy} disabled={counted === ""} onClick={async () => {
                const r = await save.run(() => api.closeDay({ branch_id: branchId, date, counted_cash: countedNum, notes: notes.trim() || undefined }));
                if (r) {
                  data.setData(r);
                  setCounted("");
                  setNotes("");
                  toast(c ? "Closing updated" : "Day closed");
                  onSaved?.();
                }
              }}>{c ? "Update closing" : "Close the day"}</Button>
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}

function ClosingSummaryBox({ c }: { c: CashClosing }) {
  return (
    <div className="form-stack tight">
      <KeyValue items={[
        ["Expected", peso(c.expected_cash)],
        ["Counted", peso(c.counted_cash)],
        ["Difference", <strong key="d" className={c.difference < 0 ? "text-bad" : c.difference > 0 ? "text-warn" : "text-ok"}>{c.difference === 0 ? "Exact" : peso(c.difference)}</strong>],
        ["Closed by", `${c.closed_by ?? "—"} · ${fmtDateTime(c.closed_at)}`],
      ]} />
      {c.notes && <p className="muted small">Note: {c.notes}</p>}
      {c.reviewed_at
        ? <Alert tone="ok">Reviewed by {c.reviewed_by} · {fmtDateTime(c.reviewed_at)}{c.review_notes ? ` — ${c.review_notes}` : ""}</Alert>
        : <Badge tone="warn">Waiting for owner review</Badge>}
    </div>
  );
}

function ClosingHistory({ isOwner, ver = 0 }: { isOwner: boolean; ver?: number }) {
  const { branchId } = useAdmin();
  const [reviewed, setReviewed] = useState(isOwner ? "0" : "");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const list = useResource(() => api.closings({ branch_id: branchId, reviewed, page, page_size: pageSize }), [branchId, reviewed, page, pageSize, ver]);
  const [reviewing, setReviewing] = useState<CashClosing | null>(null);
  return (
    <section className="card">
      <div className="card-title-row">
        <h2 className="card-title">Closings</h2>
        <div className="chip-tabs compact">
          {[["", "All"], ["0", "To review"], ["1", "Reviewed"]].map(([v, l]) => (
            <button key={v} type="button" className={reviewed === v ? "active" : ""} onClick={() => { setReviewed(v); setPage(1); }}>{l}</button>
          ))}
        </div>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.closings.length ? (
        <p className="muted">No closings here.</p>
      ) : (
        <div className="table">
          <div className="tr th"><span>Day</span><span>Closed by</span><span className="num">Expected</span><span className="num">Counted</span><span>Review</span></div>
          {list.data.closings.map((c) => (
            <div key={c.id} className="tr">
              <span data-label="Day"><strong>{fmtDate(c.closing_date)}</strong><small>{c.branch_name}</small></span>
              <span data-label="Closed by">{c.closed_by}<small>{c.notes}</small></span>
              <span data-label="Expected" className="num">{peso(c.expected_cash)}</span>
              <span data-label="Counted" className="num">
                {peso(c.counted_cash)}
                {c.difference !== 0 && <small className={c.difference < 0 ? "text-bad" : "text-warn"}>{c.difference < 0 ? "short" : "over"} {peso(Math.abs(c.difference))}</small>}
              </span>
              <span data-label="Review">
                {c.reviewed_at ? <Badge tone="ok">Reviewed</Badge> : isOwner
                  ? <Button size="sm" icon="shield" onClick={() => setReviewing(c)}>Review</Button>
                  : <Badge tone="warn">Waiting</Badge>}
                {c.review_notes && <small>{c.review_notes}</small>}
              </span>
            </div>
          ))}
        </div>
      )}
      {list.data && <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
        onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="closings" />}
      {reviewing && <ReviewModal c={reviewing} onClose={() => setReviewing(null)} onSaved={() => { setReviewing(null); void list.reload(true); }} />}
    </section>
  );
}

function ReviewModal({ c, onClose, onSaved }: { c: CashClosing; onClose: () => void; onSaved: () => void }) {
  const [notes, setNotes] = useState("");
  const save = useAction();
  const toast = useToast();
  const off = c.difference !== 0;
  return (
    <Modal open onClose={onClose} size="sm" kicker={c.branch_name ?? ""} title={`Review ${fmtDate(c.closing_date)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="shield" onClick={async () => {
        const r = await save.run(() => api.reviewClosing(c.id, notes));
        if (r) { toast("Closing reviewed"); onSaved(); }
      }}>Mark reviewed</Button></>}>
      <div className="form-stack">
        <ClosingSummaryBox c={c} />
        <KeyValue items={[["GCash that day", peso(c.gcash_total)], ["Still with drivers then", peso(c.unremitted_cash)]]} />
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        <Textarea label={off ? "Review note (required)" : "Review note (optional)"} value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ audit log

const AUDIT_FILTERS: [string, string][] = [
  ["", "Everything"],
  ["money", "Money"],
  ["inventory", "Inventory"],
  ["remittance_received", "Remittances"],
  ["charge_added", "Charges"],
  ["cash_closing", "Closings"],
  ["settings_changed", "Fee changes"],
];

export function AuditLog() {
  const { branchId } = useAdmin();
  const [action, setAction] = useState("");
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 350);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const list = useResource(
    () => api.audit({ branch_id: branchId, action, from, to, q, page, page_size: pageSize }),
    [branchId, action, from, to, q, page, pageSize],
  );
  const reset = (fn: () => void) => { fn(); setPage(1); };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">CONTROLS</span>
          <h1>Audit log</h1>
          <p className="muted">Every money and inventory action, who did it and when. Entries can't be edited.</p>
        </div>
      </div>
      <div className="chip-tabs">
        {AUDIT_FILTERS.map(([v, l]) => <button key={v} type="button" className={action === v ? "active" : ""} onClick={() => reset(() => setAction(v))}>{l}</button>)}
      </div>
      <RangePicker from={from} to={to} onChange={(f, t) => reset(() => { setFrom(f); setTo(t); })} />
      <div className="filter-bar">
        <label className="search-box">
          <Icon name="search" size={17} />
          <input value={search} onChange={(e) => reset(() => setSearch(e.target.value))} placeholder="Order no., trip, name or note" />
        </label>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.entries.length ? (
        <EmptyState icon="shield" title="No entries">Try another filter or date range.</EmptyState>
      ) : (
        <div className="table audit-table">
          <div className="tr th"><span>When</span><span>Action</span><span>Details</span><span>By</span><span className="num">Amount</span></div>
          {list.data.entries.map((e) => (
            <div key={e.id} className="tr">
              <span data-label="When">{fmtDateTime(e.created_at)}<small>{e.branch_name}</small></span>
              <span data-label="Action"><strong>{e.action_label}</strong></span>
              <span data-label="Details">
                {e.entity === "order" && e.entity_id ? <a className="link" href={`#/orders/${e.entity_id}`}>{e.details}</a>
                  : e.entity === "trip" && e.entity_id ? <a className="link" href={`#/trips/${e.entity_id}`}>{e.details}</a>
                  : e.details}
              </span>
              <span data-label="By">{e.by ?? "System"}</span>
              <span data-label="Amount" className="num">{e.amount === null ? "—" : <strong>{peso(e.amount)}</strong>}{e.payment_method && <small>{e.payment_method === "gcash" ? "GCash" : "Cash"}</small>}</span>
            </div>
          ))}
        </div>
      )}
      {list.data && <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
        onPageSize={(n) => reset(() => setPageSize(n))} onPage={setPage} noun="entries" />}
    </div>
  );
}
