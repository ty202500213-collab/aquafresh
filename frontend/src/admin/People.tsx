import { useState } from "react";
import { api, nameInput, type Role, type StaffMember } from "../lib/api";
import { useAction, useDebounced, useResource } from "../lib/hooks";
import { ROLE_LABELS, fmtDate, gallonsOwedText, fmtPhone, peso, telLink, timeAgo } from "../lib/format";
import { setQuery, useRoute } from "../lib/router";
import { Icon } from "../ui/Icon";
import { Alert, Avatar, Badge, Button, Checkbox, EmptyState, Input, LoadError, Modal, NameFields, Pager, Select, Spinner, StatusBadge, useToast } from "../ui/kit";
import { useActiveBranch, useAdmin } from "./AdminApp";

// ------------------------------------------------------------------ staff

export function StaffPage() {
  const { branchId: selectedBranch, isOwner, branches, reloadBranches } = useAdmin();
  const { query } = useRoute();
  const branchParam = query.get("branch") ? Number(query.get("branch")) : null;
  const branchId = branchParam ?? selectedBranch;
  const staff = useResource(() => api.staff(branchId).then((r) => r.staff), [branchId]);
  const [editing, setEditing] = useState<StaffMember | null | "new">(query.get("new") === "1" ? "new" : null);
  const filteredBranch = branchParam ? branches.find((b) => b.id === branchParam) : null;
  const [roleFilter, setRoleFilter] = useState("");
  const list = (staff.data ?? []).filter((s) =>
    !roleFilter || (roleFilter === "check" ? s.name_needs_review : s.assignments.some((a) => a.role === roleFilter)));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">TEAM</span>
          <h1>{filteredBranch ? `Team · ${filteredBranch.name}` : "Staff & assignments"}</h1>
          <p className="muted">{isOwner ? "Manage branch managers and delivery staff." : "Manage the delivery staff at your branch."} Who drives or helps is picked per trip.</p>
        </div>
        <div className="head-actions"><Button icon="plus" onClick={() => setEditing("new")}>Add staff</Button></div>
      </div>
      <div className="chip-tabs">
        {["", "branch_manager", "delivery_staff", "check"].map((r) => (
          <button key={r} type="button" className={roleFilter === r ? "active" : ""} onClick={() => setRoleFilter(r)}>
            {r === "check" ? "Names to check" : r === "branch_manager" ? "Branch Managers" : r ? ROLE_LABELS[r as Role] : "Everyone"}
          </button>
        ))}
      </div>
      {staff.loading && !staff.data ? <Spinner /> : staff.error ? <LoadError error={staff.error} onRetry={staff.reload} /> : !list.length ? (
        <EmptyState icon="users" title="No staff found" />
      ) : (
        <div className="people-grid">
          {list.map((s) => {
            const a = s.assignments[0];
            return (
              <article key={s.id} className={`card person-card ${s.is_active ? "" : "inactive"}`}>
                <Avatar name={s.full_name} size={44} />
                <div className="person-body">
                  <strong>{s.full_name}</strong>
                  <small>{ROLE_LABELS[a.role]} · {a.branch_name}</small>
                  <small>{s.phone ? fmtPhone(s.phone) : ""}{s.phone && s.email ? " · " : ""}{s.email ?? ""}</small>
                  <div className="person-badges">
                    {!s.is_active && <Badge tone="bad">Inactive</Badge>}
                    {s.name_needs_review && <Badge tone="warn">Check name</Badge>}
                    {!s.has_login && <Badge>{a.role === "delivery_staff" ? "No login · helper only" : "No login"}</Badge>}
                    {s.last_login_at && <Badge tone="neutral">Last login {timeAgo(s.last_login_at)}</Badge>}
                  </div>
                </div>
                {a.role !== "owner" && <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(s)}>Edit</Button>}
              </article>
            );
          })}
        </div>
      )}
      {editing && (
        <StaffModal
          member={editing === "new" ? null : editing}
          defaultBranch={branchId}
          onClose={() => { setEditing(null); if (query.get("new")) setQuery({ new: null }); }}
          onSaved={(l) => {
            staff.setData(branchId ? l.filter((s) => s.assignments.some((x) => x.branch_id === branchId)) : l);
            setEditing(null);
            if (query.get("new")) setQuery({ new: null });
            reloadBranches();
          }}
        />
      )}
    </div>
  );
}

function StaffModal({ member, onClose, onSaved, defaultBranch }: { member: StaffMember | null; onClose: () => void; onSaved: (l: StaffMember[]) => void; defaultBranch?: number | null }) {
  const { branches, isOwner } = useAdmin();
  const active = useActiveBranch();
  const a = member?.assignments[0];
  const [form, setForm] = useState({
    ...nameInput(member),
    email: member?.email ?? "",
    phone: member?.phone ?? "",
    password: "",
    role: (a?.role ?? "delivery_staff") as Role,
    branch_id: String(a?.branch_id ?? defaultBranch ?? active?.id ?? branches[0]?.id ?? ""),
    is_active: member?.is_active ?? true,
  });
  const save = useAction();
  const toast = useToast();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const roles: Role[] = isOwner ? ["branch_manager", "delivery_staff"] : ["delivery_staff"];

  return (
    <Modal open onClose={onClose} size="md" kicker={member ? "EDIT STAFF" : "NEW STAFF"} title={member ? member.full_name : "Add a staff member"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={async () => {
        const body = { ...form, branch_id: Number(form.branch_id) };
        const r = await save.run(() => (member ? api.updateStaff(member.id, body) : api.createStaff(body)));
        if (r) {
          toast(member ? "Staff updated" : "Staff added");
          onSaved(r.staff);
        }
      }}>{member ? "Save" : "Add staff"}</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        {member?.name_needs_review && <Alert tone="warn">This name was split automatically from the old full name. Check each field, then save.</Alert>}
        <NameFields value={form} errors={save.fields} onChange={(n) => setForm((f) => ({ ...f, ...n }))} />
        <div className="grid-2">
          <Select label="Role" value={form.role} error={save.fields.role} onChange={(e) => set("role", e.target.value as Role)}>
            {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>
          <Select label="Branch" value={form.branch_id} error={save.fields.branch_id} onChange={(e) => set("branch_id", e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </div>
        <div className="grid-2">
          <Input label="Mobile number" type="tel" value={form.phone} error={save.fields.phone} onChange={(e) => set("phone", e.target.value)} />
          <Input label="Email" type="email" value={form.email} error={save.fields.email} onChange={(e) => set("email", e.target.value)} />
        </div>
        <Input
          label={member ? "New password (leave blank to keep)" : form.role === "delivery_staff" ? "Password (optional — only needed to drive)" : "Starting password"}
          type="text"
          autoComplete="new-password"
          value={form.password}
          error={save.fields.password}
          onChange={(e) => set("password", e.target.value)}
          hint="At least 8 characters. Ask them to change it after the first login."
        />
        {member && <Checkbox label="Active (can log in and be assigned)" checked={form.is_active} onChange={(v) => set("is_active", v)} />}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ customers

export function Customers() {
  const { query } = useRoute();
  const [q, setQ] = useState("");
  const [check, setCheck] = useState(false);
  const dq = useDebounced(q, 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  // A new search or filter starts again from page 1.
  const [lastFilter, setLastFilter] = useState(dq + "|" + check);
  if (lastFilter !== dq + "|" + check) {
    setLastFilter(dq + "|" + check);
    setPage(1);
  }
  const paged = useResource(() => api.customers(dq, check, { page, page_size: pageSize }), [dq, check, page, pageSize]);
  const list = { ...paged, data: paged.data?.customers };
  const selected = query.get("id") ? Number(query.get("id")) : null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">PEOPLE</span>
          <h1>Customers</h1>
        </div>
      </div>
      <div className="filter-bar">
        <label className="search-box">
          <Icon name="search" size={17} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone or email" />
        </label>
        <button type="button" className={`chip ${check ? "active" : ""}`} onClick={() => setCheck((v) => !v)}>Names to check</button>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data!.length ? (
        <EmptyState icon="users" title="No customers found" />
      ) : (
        <div className="table">
          <div className="tr th"><span>Customer</span><span>Contact</span><span>Orders</span><span>Last order</span><span className="num">Spent</span></div>
          {list.data!.map((c) => (
            <button key={c.id} type="button" className="tr" onClick={() => setQuery({ id: c.id })}>
              <span data-label="Customer">
                <strong>{c.full_name} {c.name_needs_review && <Badge tone="warn">Check name</Badge>}</strong>
                <small>{c.has_login ? "Online account" : "Phone / walk-in"} · since {fmtDate(c.created_at)}</small>
              </span>
              <span data-label="Contact">{fmtPhone(c.phone)}<small>{c.email}</small></span>
              <span data-label="Orders">{c.orders_count}{c.gallons_owed ? <small className={c.gallons_owed > 0 ? "text-bad" : "text-ok"}>{gallonsOwedText(c.gallons_owed)}</small> : null}</span>
              <span data-label="Last order">{c.last_order_at ? timeAgo(c.last_order_at) : "—"}</span>
              <span data-label="Spent" className="num"><strong>{peso(c.total_spent ?? 0)}</strong></span>
            </button>
          ))}
        </div>
      )}
      {paged.data && <Pager page={paged.data.page} pages={paged.data.pages} total={paged.data.total} pageSize={pageSize}
        onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="customers" />}
      {selected && <CustomerModal id={selected} onClose={() => setQuery({ id: null })} onChanged={() => void list.reload(true)} />}
    </div>
  );
}

function CustomerModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { isManager } = useAdmin();
  const data = useResource(() => api.customer(id), [id]);
  const [editName, setEditName] = useState<ReturnType<typeof nameInput> | null>(null);
  const save = useAction();
  const toast = useToast();
  return (
    <Modal open onClose={onClose} size="lg" kicker="CUSTOMER" title={data.data?.customer.full_name ?? "Customer"}>
      {data.loading ? <Spinner /> : data.error || !data.data ? <Alert>{data.error}</Alert> : (
        <div className="form-stack">
          {editName ? (
            <div className="card inset form-stack">
              <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
              <NameFields value={editName} errors={save.fields} onChange={setEditName} />
              <div className="action-row">
                <Button variant="secondary" onClick={() => setEditName(null)}>Cancel</Button>
                <Button busy={save.busy} icon="check" onClick={async () => {
                  const r = await save.run(() => api.customerName(id, editName));
                  if (r) {
                    data.setData(r);
                    setEditName(null);
                    onChanged();
                    toast("Name saved");
                  }
                }}>Save name</Button>
              </div>
            </div>
          ) : (data.data.customer.name_needs_review || isManager) && (
            <div className="inline-note">
              {data.data.customer.name_needs_review && <Badge tone="warn">Name split automatically — please check</Badge>}
              {isManager && <button type="button" className="link-btn" onClick={() => { save.reset(); setEditName(nameInput(data.data!.customer)); }}>Edit name</button>}
            </div>
          )}
          <p>
            {data.data.customer.phone && <a className="link" href={telLink(data.data.customer.phone)}><Icon name="phone" size={15} /> {fmtPhone(data.data.customer.phone)}</a>}
            {data.data.customer.email && <span className="muted"> · {data.data.customer.email}</span>}
          </p>
          <p><Badge tone={(data.data.customer.gallons_owed ?? 0) > 0 ? "warn" : "neutral"}>{gallonsOwedText(data.data.customer.gallons_owed ?? 0)}</Badge></p>
          <h3 className="card-title">Addresses</h3>
          {!data.data.addresses.length ? <p className="muted small">No saved addresses.</p> : data.data.addresses.map((a) => (
            <div key={a.id} className="stop-record">
              <Icon name="pin" size={18} />
              <div><strong>{a.recipient_name}{a.is_default ? " · Default" : ""}</strong><small>{a.full_address}{a.landmark ? ` · ${a.landmark}` : ""}</small></div>
            </div>
          ))}
          <h3 className="card-title">Orders</h3>
          {!data.data.orders.length ? <p className="muted small">No orders at your branches.</p> : (
            <div className="mini-list">
              {data.data.orders.map((o) => (
                <a key={o.id} className="mini-row" href={`#/orders/${o.id}`}>
                  <div><strong>{o.order_no}</strong><small>{fmtDate(o.created_at)} · {o.items_text}</small></div>
                  <StatusBadge status={o.status} />
                  <strong>{peso(o.total)}</strong>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
