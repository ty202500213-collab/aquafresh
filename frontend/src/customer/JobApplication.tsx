// "Work with us": a customer applies to a branch; managers review it in the admin panel.
import { useState } from "react";
import { api, type Branch, type JobApplication, type Position, type User } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { fmtDate, fmtPhone } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, Input, Modal, PhotoInput, Select, Spinner, Textarea, compressImage, useToast } from "../ui/kit";

const STATUS_TONE = { pending: "warn", approved: "ok", rejected: "bad" } as const;
const STATUS_TEXT = { pending: "Waiting for review", approved: "Approved", rejected: "Not approved" } as const;

const FILES: { field: string; label: string; required: boolean }[] = [
  { field: "file_id", label: "Valid ID", required: true },
  { field: "file_resume", label: "Resume / bio-data", required: false },
  { field: "file_clearance", label: "Barangay or NBI clearance", required: false },
  { field: "file_license", label: "Driver's license (if you can drive)", required: false },
];

export function JobApplicationCard({ user }: { user: User }) {
  const apps = useResource(() => api.myApplications().then((r) => r.applications), []);
  const branches = useResource(() => api.branches().then((r) => r.branches), []);
  const [open, setOpen] = useState(false);
  const pending = apps.data?.find((a) => a.status === "pending");

  return (
    <div className="card">
      <div className="card-title-row">
        <h2 className="card-title">Work with us</h2>
        <Icon name="users" size={20} />
      </div>
      <p className="muted">Apply to join a branch as Delivery Staff. Your account and order history stay the same if you're hired.</p>
      {apps.loading && !apps.data ? <Spinner /> : (
        <>
          {apps.data?.map((a) => <ApplicationRow key={a.id} a={a} />)}
          {!pending && <div><Button variant="secondary" icon="plus" onClick={() => setOpen(true)}>Apply as employee</Button></div>}
        </>
      )}
      {open && branches.data && (
        <ApplyModal user={user} branches={branches.data} onClose={() => setOpen(false)}
          onSaved={(a) => { apps.setData([a, ...(apps.data ?? [])]); setOpen(false); }} />
      )}
    </div>
  );
}

function ApplicationRow({ a }: { a: JobApplication }) {
  return (
    <div className="stop-record">
      <Icon name={a.status === "approved" ? "check" : a.status === "rejected" ? "x" : "clock"} size={18} />
      <div>
        <strong>{a.position_label} · {a.branch_name}</strong>
        <small>Sent {fmtDate(a.created_at)}{a.reviewed_at ? ` · reviewed ${fmtDate(a.reviewed_at)}` : ""}{a.review_notes ? ` · “${a.review_notes}”` : ""}</small>
        {a.status === "approved" && <small className="text-ok">Log out and log in again to open the staff app.</small>}
      </div>
      <Badge tone={STATUS_TONE[a.status]}>{STATUS_TEXT[a.status]}</Badge>
    </div>
  );
}

function ApplyModal({ user, branches, onClose, onSaved }: { user: User; branches: Branch[]; onClose: () => void; onSaved: (a: JobApplication) => void }) {
  const [form, setForm] = useState({
    position: "delivery_staff" as Position,
    branch_id: String(branches[0]?.id ?? ""),
    contact_phone: fmtPhone(user.phone),
    contact_email: user.email ?? "",
    home_address: "",
    experience: "",
  });
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const save = useAction();
  const toast = useToast();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.set(k, v));
    for (const f of FILES) {
      const file = files[f.field];
      // Photos are shrunk before upload; PDFs go as they are.
      if (file) fd.set(f.field, file.type.startsWith("image/") ? await compressImage(file) : file);
    }
    const r = await save.run(() => api.apply(fd));
    if (r) {
      toast("Application sent. We'll notify you.");
      onSaved(r.application);
    }
  };

  return (
    <Modal open onClose={onClose} size="md" kicker="WORK WITH US" title="Apply as employee"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" disabled={!files.file_id} onClick={submit}>Send application</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        <div className="grid-2">
          <Select label="Position" value={form.position} error={save.fields.position} onChange={(e) => set("position", e.target.value as Position)}>
            <option value="delivery_staff">Delivery Staff (driver / helper)</option>
            <option value="branch_manager">Branch Manager</option>
          </Select>
          <Select label="Branch" value={form.branch_id} error={save.fields.branch_id} onChange={(e) => set("branch_id", e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </div>
        <div className="grid-2">
          <Input label="Mobile number" type="tel" value={form.contact_phone} error={save.fields.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} />
          <Input label="Email (optional)" type="email" value={form.contact_email} error={save.fields.contact_email} onChange={(e) => set("contact_email", e.target.value)} />
        </div>
        <Input label="Home address" value={form.home_address} error={save.fields.home_address} onChange={(e) => set("home_address", e.target.value)} placeholder="House no., street, barangay, city" />
        <Textarea label="Work experience (optional)" value={form.experience} onChange={(e) => set("experience", e.target.value)} maxLength={1000} rows={3}
          placeholder="e.g. 2 years delivery rider; can drive a multicab (non-pro license)" />
        <h3 className="form-section">Requirements</h3>
        <p className="muted small">Photos or PDF, up to 8 MB each. A valid ID is required.</p>
        <div className="file-grid">
          {FILES.map((f) => (
            <div key={f.field} className="field">
              <label>{f.label}{f.required ? " *" : ""}</label>
              {files[f.field]?.type === "application/pdf" ? (
                <div className="file-chip"><Icon name="receipt" size={18} /><span>{files[f.field]!.name}</span>
                  <button type="button" className="icon-btn sm" aria-label="Remove file" onClick={() => setFiles((x) => ({ ...x, [f.field]: null }))}><Icon name="x" size={16} /></button>
                </div>
              ) : (
                <PhotoInput file={files[f.field] ?? null} onChange={(file) => setFiles((x) => ({ ...x, [f.field]: file }))} label="Add photo or PDF" accept="image/*,application/pdf" />
              )}
              {save.fields[f.field] && <span className="field-error">{save.fields[f.field]}</span>}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
