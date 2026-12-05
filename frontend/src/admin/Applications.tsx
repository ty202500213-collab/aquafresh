// Job applications from customers: Pending -> Approved / Rejected.
import { useState } from "react";
import { api, type JobApplication, type Position } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { fmtDate, fmtDateTime, fmtPhone, telLink } from "../lib/format";
import { setQuery, useRoute } from "../lib/router";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, EmptyState, KeyValue, LoadError, Modal, Pager, Select, Spinner, Textarea, useToast } from "../ui/kit";
import { useAdmin } from "./AdminApp";

const TONE = { pending: "warn", approved: "ok", rejected: "bad" } as const;
const TEXT = { pending: "Pending", approved: "Approved", rejected: "Rejected" } as const;

export function Applications() {
  const { branchId } = useAdmin();
  const { query } = useRoute();
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const list = useResource(() => api.applications({ branch_id: branchId, status, page, page_size: pageSize }), [branchId, status, page, pageSize]);
  const openId = query.get("id") ? Number(query.get("id")) : null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">HIRING</span>
          <h1>Job applications</h1>
          <p className="muted">Customers who applied from their account. Approving keeps their account and order history.</p>
        </div>
      </div>
      <div className="chip-tabs">
        {(["pending", "approved", "rejected", "all"] as const).map((s) => (
          <button key={s} type="button" className={status === s ? "active" : ""} onClick={() => { setStatus(s); setPage(1); }}>{s === "all" ? "All" : TEXT[s]}</button>
        ))}
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.applications.length ? (
        <EmptyState icon="users" title={status === "pending" ? "No applications waiting" : "No applications"} />
      ) : (
        <div className="table">
          <div className="tr th"><span>Applicant</span><span>Position</span><span>Contact</span><span>Sent</span><span>Status</span></div>
          {list.data.applications.map((a) => (
            <button key={a.id} type="button" className="tr" onClick={() => setQuery({ id: a.id })}>
              <span data-label="Applicant"><strong>{a.applicant_name}</strong><small>{a.home_address}</small></span>
              <span data-label="Position">{a.position_label}<small>{a.branch_name}</small></span>
              <span data-label="Contact">{fmtPhone(a.contact_phone)}<small>{a.contact_email}</small></span>
              <span data-label="Sent">{fmtDate(a.created_at)}</span>
              <span data-label="Status"><Badge tone={TONE[a.status]}>{TEXT[a.status]}</Badge></span>
            </button>
          ))}
        </div>
      )}
      {list.data && <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
        onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="applications" />}
      {openId && <ApplicationModal id={openId} onClose={() => setQuery({ id: null })} onChanged={() => void list.reload(true)} />}
    </div>
  );
}

function ApplicationModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { isOwner, branches } = useAdmin();
  const data = useResource(() => api.application(id).then((r) => r.application), [id]);
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [role, setRole] = useState<Position>("delivery_staff");
  const [branch, setBranch] = useState<string>("");
  const [notes, setNotes] = useState("");
  const save = useAction();
  const toast = useToast();

  const a = data.data;
  const done = (r: { application: JobApplication } | undefined, msg: string) => {
    if (!r) return;
    data.setData(r.application);
    setDecision(null);
    onChanged();
    toast(msg);
  };

  return (
    <Modal open onClose={onClose} size="lg" kicker="JOB APPLICATION" title={a?.applicant_name ?? "Application"}
      footer={a?.status === "pending" && (
        decision === null ? (
          <>
            <Button variant="danger" icon="x" onClick={() => { save.reset(); setDecision("reject"); }}>Reject</Button>
            <Button icon="check" onClick={() => { save.reset(); setRole(a.position === "branch_manager" && isOwner ? "branch_manager" : "delivery_staff"); setBranch(String(a.branch_id)); setDecision("approve"); }}>Approve</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={() => setDecision(null)}>Back</Button>
            {decision === "approve" ? (
              <Button busy={save.busy} icon="check" onClick={async () => done(await save.run(() => api.approveApplication(id, { role, branch_id: Number(branch), notes: notes.trim() || undefined })), "Approved — they're on the team")}>Confirm approval</Button>
            ) : (
              <Button variant="danger" busy={save.busy} icon="x" onClick={async () => done(await save.run(() => api.rejectApplication(id, notes.trim())), "Application rejected")}>Confirm rejection</Button>
            )}
          </>
        )
      )}>
      {data.loading && !a ? <Spinner /> : data.error || !a ? <Alert>{data.error}</Alert> : (
        <div className="form-stack">
          <div className="inline-note"><Badge tone={TONE[a.status]}>{TEXT[a.status]}</Badge> <span className="muted small">Sent {fmtDateTime(a.created_at)}</span></div>
          <KeyValue items={[
            ["Position", a.position_label],
            ["Branch", a.branch_name],
            ["Mobile", <a key="p" className="link" href={telLink(a.contact_phone)}>{fmtPhone(a.contact_phone)}</a>],
            ...(a.contact_email ? ([["Email", a.contact_email]] as [string, string][]) : []),
            ["Home address", a.home_address],
          ]} />
          {a.experience && <div><h3 className="card-title">Experience</h3><p className="quote">{a.experience}</p></div>}
          <div>
            <h3 className="card-title">Requirements</h3>
            {!a.files?.length ? <p className="muted small">No files.</p> : (
              <div className="file-grid">
                {a.files.map((f) => (
                  <a key={f.url} className="file-card" href={f.url} target="_blank" rel="noreferrer">
                    {f.is_pdf ? <span className="file-icon"><Icon name="receipt" size={28} /><b>PDF</b></span> : <img src={f.url} alt={f.label} loading="lazy" />}
                    <span>{f.label}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
          {a.status !== "pending" && (
            <Alert tone={a.status === "approved" ? "ok" : "bad"}>{TEXT[a.status]} by {a.reviewed_by} · {a.reviewed_at && fmtDateTime(a.reviewed_at)}{a.review_notes ? ` — ${a.review_notes}` : ""}</Alert>
          )}
          {decision && (
            <div className="card inset form-stack">
              <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
              {decision === "approve" ? (
                <>
                  {!!a.open_orders && <Alert tone="warn">They still have {a.open_orders} open order{a.open_orders === 1 ? "" : "s"}. Those orders continue normally, but once on the staff they use the staff app instead of ordering online.</Alert>}
                  <div className="grid-2">
                    <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Position)}>
                      <option value="delivery_staff">Delivery Staff</option>
                      {isOwner && <option value="branch_manager">Branch Manager</option>}
                    </Select>
                    <Select label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)}>
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </Select>
                  </div>
                  <Textarea label="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} placeholder="e.g. Start Monday 6 AM" />
                </>
              ) : (
                <Textarea label="Reason (sent to the applicant)" value={notes} error={save.fields.notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} />
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
