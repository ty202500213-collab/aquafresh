import { useState } from "react";
import { api, nameInput, type User } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { ROLE_LABELS } from "../lib/format";
import { Alert, Avatar, Button, Checkbox, Input, Modal, NameFields, useToast } from "../ui/kit";
import { JobApplicationCard } from "./JobApplication";

/** Profile + password + (customers) data-privacy account deletion. Shared by all roles. */
export function AccountPage({ user, onUser, onLogout }: { user: User; onUser: (u: User) => void; onLogout: () => void }) {
  const isCustomer = user.role === "customer";
  const summary = useResource(() => (isCustomer ? api.mySummary().then((r) => r.summary) : Promise.resolve(null)), []);
  return (
    <section className="page narrow">
      <div className="page-head">
        <div>
          <span className="kicker">YOUR ACCOUNT</span>
          <h1>Profile & settings</h1>
        </div>
      </div>
      <div className="card profile-card">
        <Avatar name={user.full_name} size={56} />
        <div>
          <h2>{user.full_name}</h2>
          <p className="muted">{ROLE_LABELS[user.role]}{user.assignments.length ? ` · ${user.assignments.map((a) => a.branch_name).filter((v, i, a) => a.indexOf(v) === i).join(", ")}` : ""}</p>
        </div>
      </div>
      {summary.data && (
        <div className="stat-row">
          <div><strong>{summary.data.active_orders}</strong><span>Active orders</span></div>
          <div><strong>{summary.data.completed_orders}</strong><span>Completed</span></div>
          <div><strong>{summary.data.gallons_received}</strong><span>Gallons received</span></div>
          <div>
            <strong>{Math.abs(summary.data.gallons_owed)}</strong>
            <span>{summary.data.gallons_owed < 0 ? "Gallon credit" : "Our gallons with you"}</span>
          </div>
        </div>
      )}
      {user.name_needs_review && (
        <Alert tone="warn">We split your name into first, middle and last name automatically. Please check it below and save.</Alert>
      )}
      <ProfileForm user={user} onUser={onUser} />
      <PasswordForm />
      <SmsUpdates user={user} onUser={onUser} />
      <div className="card">
        <h2 className="card-title">Session</h2>
        <div className="action-row">
          <Button variant="secondary" icon="logout" onClick={onLogout}>Log out</Button>
        </div>
      </div>
      {isCustomer && <JobApplicationCard user={user} />}
      {isCustomer && <DeleteAccount onDone={onLogout} />}
    </section>
  );
}

function ProfileForm({ user, onUser }: { user: User; onUser: (u: User) => void }) {
  const [form, setForm] = useState({ ...nameInput(user), email: user.email ?? "", phone: user.phone ?? "" });
  const { busy, error, fields, run } = useAction();
  const toast = useToast();
  return (
    <form
      className="card form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => api.updateProfile(form));
        if (r) {
          onUser(r.user);
          toast("Profile saved");
        }
      }}
    >
      <h2 className="card-title">Personal information</h2>
      <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
      <NameFields value={form} errors={fields} onChange={(n) => setForm({ ...form, ...n })} />
      <div className="grid-2">
        <Input label="Email" type="email" value={form.email} error={fields.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" />
        <Input label="Mobile number" type="tel" value={form.phone} error={fields.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" />
      </div>
      <div><Button type="submit" busy={busy} icon="check">Save changes</Button></div>
    </form>
  );
}

/** Order text messages on or off. Password-reset codes are always sent. */
function SmsUpdates({ user, onUser }: { user: User; onUser: (u: User) => void }) {
  const { busy, error, run } = useAction();
  const toast = useToast();
  if (user.role !== "customer") return null;
  const on = user.sms_updates !== false;
  return (
    <div className="card form-stack">
      <h2 className="card-title">Text messages</h2>
      <p className="muted small">
        We text {user.phone ? <strong>{user.phone}</strong> : "your mobile number"} when your water is on the way, if a delivery fails,
        when a pick-up is ready, and about GCash payments. Password reset codes are always sent.
      </p>
      <Alert>{error}</Alert>
      <Checkbox
        checked={on}
        label="Text me order updates"
        onChange={async (v) => {
          const r = await run(() => api.setSmsUpdates(v));
          if (r) { onUser(r.user); toast(v ? "Order texts turned on" : "Order texts turned off"); }
        }}
      />
      {busy && <p className="muted small">Saving…</p>}
    </div>
  );
}

function PasswordForm() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const { busy, error, fields, run, setError } = useAction();
  const toast = useToast();
  return (
    <form
      className="card form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (next !== confirmPw) {
          setError("The new passwords don't match.");
          return;
        }
        const r = await run(() => api.changePassword(cur, next));
        if (r) {
          setCur("");
          setNext("");
          setConfirmPw("");
          toast("Password changed");
        }
      }}
    >
      <h2 className="card-title">Privacy & security</h2>
      <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
      <Input label="Current password" type="password" autoComplete="current-password" value={cur} error={fields.current_password} onChange={(e) => setCur(e.target.value)} />
      <div className="grid-2">
        <Input label="New password" type="password" autoComplete="new-password" value={next} error={fields.new_password} onChange={(e) => setNext(e.target.value)} hint="At least 8 characters" />
        <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
      </div>
      <div><Button type="submit" variant="secondary" busy={busy} icon="shield" disabled={!cur || !next}>Change password</Button></div>
    </form>
  );
}

function DeleteAccount({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const { busy, error, fields, run } = useAction();
  return (
    <div className="card danger-zone">
      <h2 className="card-title">Delete account</h2>
      <p className="muted">Removes your name, contact details and addresses (Data Privacy Act). Sales records stay anonymous for the branch's books.</p>
      <div><Button variant="danger" icon="trash" onClick={() => setOpen(true)}>Delete my account</Button></div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep account</Button>
            <Button variant="danger" busy={busy} disabled={!pw} onClick={async () => {
              const r = await run(() => api.deleteAccount(pw));
              if (r) onDone();
            }}>Delete permanently</Button>
          </>
        }
      >
        <p>This can't be undone. Enter your password to confirm.</p>
        <Alert>{error && !fields.password ? error : ""}</Alert>
        <Input label="Password" type="password" value={pw} error={fields.password} onChange={(e) => setPw(e.target.value)} />
      </Modal>
    </div>
  );
}
