import { useState } from "react";
import { api, type Branch, type Product } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { fmtPhone, fmtTime, peso } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, Checkbox, EmptyState, Input, LoadError, Modal, Spinner, useToast } from "../ui/kit";
import { MapPicker, type LatLng } from "../ui/Map";
import { useAdmin } from "./AdminApp";
import { navigate } from "../lib/router";

// ------------------------------------------------------------------ branches

export function BranchesPage() {
  const { branches, isOwner, reloadBranches } = useAdmin();
  const [editing, setEditing] = useState<Branch | null | "new">(null);
  const [newBranch, setNewBranch] = useState<Branch | null>(null);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">LOCATIONS</span>
          <h1>Branches</h1>
          <p className="muted">Location, delivery radius, hours, cutoff and GCash details per branch.</p>
        </div>
        {isOwner && <div className="head-actions"><Button icon="plus" onClick={() => setEditing("new")}>Add branch</Button></div>}
      </div>
      {!branches.length ? <EmptyState icon="store" title="No branches yet" /> : (
        <div className="people-grid wide">
          {branches.map((b) => (
            <article key={b.id} className={`card branch-admin-card ${b.is_active ? "" : "inactive"}`}>
              <div className="branch-card-icon"><Icon name="store" /></div>
              <div className="person-body">
                <strong>{b.name} {!b.is_active && <Badge tone="bad">Closed</Badge>}</strong>
                <small>{b.address}</small>
                <small>{fmtPhone(b.contact_number)} · GCash {b.gcash_number ? fmtPhone(b.gcash_number) : "not set"}</small>
                <small>Open {fmtTime(b.open_time)}–{fmtTime(b.close_time)} · First trip {fmtTime(b.first_trip_time)} · Delivers within {b.delivery_radius_km} km</small>
                <small>
                  Truck leaves at {b.dispatch_min_gallons} gal or {fmtTime(b.dispatch_cutoff_time)}
                  {b.dispatch_max_wait_hours ? ` or after ${b.dispatch_max_wait_hours} h wait` : ""}
                </small>
                <small>Express {peso(b.express_fee)} · Damaged gallon {peso(b.damage_penalty)} · Unreturned gallon {b.gallon_charge ? peso(b.gallon_charge) : "not charged"}</small>
                {b.team && <TeamSummary team={b.team} />}
                <div className="action-row">
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(b)}>Edit branch</Button>
                  <Button size="sm" variant="secondary" icon="users" onClick={() => navigate(`/staff?branch=${b.id}`)}>Manage team</Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {editing && <BranchModal branch={editing === "new" ? null : editing} canAll={isOwner} onClose={() => setEditing(null)} onSaved={(created) => {
        reloadBranches();
        setEditing(null);
        if (created) setNewBranch(created);
      }} />}
      <Modal open={!!newBranch} onClose={() => setNewBranch(null)} size="sm" kicker="BRANCH CREATED" title={newBranch?.name ?? ""}
        footer={<><Button variant="secondary" onClick={() => setNewBranch(null)}>Later</Button><Button icon="users" onClick={() => { const id = newBranch!.id; setNewBranch(null); navigate(`/staff?branch=${id}&new=1`); }}>Add the team now</Button></>}>
        <p>The branch is live for customers in its delivery area. Next, add its people: a <b>branch manager</b> and <b>delivery staff</b> (at least one who can log in to drive).</p>
        <p className="muted small">New gallon stock starts at 0. Restock it in Inventory before selling new containers.</p>
      </Modal>
    </div>
  );
}

function TeamSummary({ team }: { team: NonNullable<Branch["team"]> }) {
  const parts: [keyof typeof team, string, string][] = [
    ["branch_manager", "manager", "managers"],
    ["delivery_staff", "delivery staff", "delivery staff"],
  ];
  const missing = parts.filter(([k]) => team[k] === 0).map(([, one]) => one);
  return (
    <div className="team-summary">
      <span>{parts.map(([k, one, many]) => `${team[k]} ${team[k] === 1 ? one : many}`).join(" · ")}</span>
      {missing.length > 0 && <Badge tone="warn">No {missing.join(", ")} yet</Badge>}
    </div>
  );
}

function BranchModal({ branch, canAll, onClose, onSaved }: { branch: Branch | null; canAll: boolean; onClose: () => void; onSaved: (created: Branch | null) => void }) {
  const [f, setF] = useState({
    name: branch?.name ?? "",
    street_address: branch?.street_address ?? "",
    barangay: branch?.barangay ?? "",
    city: branch?.city ?? "",
    province: branch?.province ?? "",
    contact_number: branch?.contact_number ?? "",
    gcash_name: branch?.gcash_name ?? "",
    gcash_number: branch?.gcash_number ?? "",
    delivery_radius_km: String(branch?.delivery_radius_km ?? 5),
    order_cutoff_time: branch?.order_cutoff_time ?? "21:00",
    first_trip_time: branch?.first_trip_time ?? "04:00",
    open_time: branch?.open_time ?? "04:00",
    close_time: branch?.close_time ?? "21:00",
    dispatch_min_gallons: String(branch?.dispatch_min_gallons ?? 60),
    dispatch_cutoff_time: branch?.dispatch_cutoff_time ?? "14:00",
    dispatch_max_wait_hours: String(branch?.dispatch_max_wait_hours ?? 4),
    express_fee: String(branch?.express_fee ?? 50),
    damage_penalty: String(branch?.damage_penalty ?? 100),
    gallon_charge: String(branch?.gallon_charge ?? 140),
    is_active: branch?.is_active ?? true,
  });
  const [pin, setPin] = useState<LatLng | null>(branch ? { lat: branch.lat, lng: branch.lng } : null);
  const save = useAction();
  const toast = useToast();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const fe = save.fields;

  return (
    <Modal open onClose={onClose} size="lg" kicker={branch ? "EDIT BRANCH" : "NEW BRANCH"} title={branch?.name ?? "Add a branch"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={async () => {
        const body = {
          ...f, delivery_radius_km: Number(f.delivery_radius_km), lat: pin?.lat, lng: pin?.lng,
          dispatch_min_gallons: Number(f.dispatch_min_gallons), dispatch_max_wait_hours: Number(f.dispatch_max_wait_hours || 0),
          express_fee: Number(f.express_fee), damage_penalty: Number(f.damage_penalty), gallon_charge: Number(f.gallon_charge || 0),
        };
        const r = await save.run(() => (branch ? api.updateBranch(branch.id, body) : api.createBranch(body)));
        if (r) {
          toast("Branch saved");
          onSaved(branch ? null : r.branches.find((b) => b.name === f.name.trim()) ?? r.branches[r.branches.length - 1] ?? null);
        }
      }}>Save branch</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(fe).length ? save.error : ""}</Alert>
        <Input label="Branch name" value={f.name} error={fe.name} disabled={!canAll} onChange={(e) => set("name", e.target.value)} />
        <div>
          <MapPicker value={pin} onChange={setPin} height={240} branches={pin ? [{ ...pin, name: f.name || "Branch", radius_km: Number(f.delivery_radius_km) || 0 }] : []} />
          {fe.pin && <span className="field-error">{fe.pin}</span>}
        </div>
        <Input label="Street address" value={f.street_address} error={fe.street_address} onChange={(e) => set("street_address", e.target.value)} />
        <div className="grid-3">
          <Input label="Barangay" value={f.barangay} error={fe.barangay} onChange={(e) => set("barangay", e.target.value)} />
          <Input label="City" value={f.city} error={fe.city} onChange={(e) => set("city", e.target.value)} />
          <Input label="Province" value={f.province} error={fe.province} onChange={(e) => set("province", e.target.value)} />
        </div>
        <div className="grid-3">
          <Input label="Contact number" type="tel" value={f.contact_number} error={fe.contact_number} onChange={(e) => set("contact_number", e.target.value)} />
          <Input label="GCash name" value={f.gcash_name} onChange={(e) => set("gcash_name", e.target.value)} />
          <Input label="GCash number" type="tel" value={f.gcash_number} error={fe.gcash_number} onChange={(e) => set("gcash_number", e.target.value)} hint="Leave blank to turn off GCash" />
        </div>
        <div className="grid-3">
          <Input label="Delivery radius (km)" inputMode="decimal" value={f.delivery_radius_km} error={fe.delivery_radius_km} onChange={(e) => set("delivery_radius_km", e.target.value.replace(/[^\d.]/g, ""))} />
          <Input label="Opens" type="time" value={f.open_time} error={fe.open_time} onChange={(e) => set("open_time", e.target.value)} />
          <Input label="Closes" type="time" value={f.close_time} error={fe.close_time} onChange={(e) => set("close_time", e.target.value)} />
        </div>
        <Input label="First trip" type="time" value={f.first_trip_time} error={fe.first_trip_time} onChange={(e) => set("first_trip_time", e.target.value)} hint="Default departure time for new trips" />

        <h3 className="form-section">Dispatch</h3>
        <p className="muted small">Orders wait in a queue per barangay. The truck leaves when the first of these is reached.</p>
        <div className="grid-3">
          <Input label="Truck minimum (gallons)" inputMode="numeric" value={f.dispatch_min_gallons} error={fe.dispatch_min_gallons} onChange={(e) => set("dispatch_min_gallons", e.target.value.replace(/\D/g, ""))} />
          <Input label="Daily cutoff" type="time" value={f.dispatch_cutoff_time} error={fe.dispatch_cutoff_time} onChange={(e) => set("dispatch_cutoff_time", e.target.value)} />
          <Input label="Max wait (hours)" inputMode="numeric" value={f.dispatch_max_wait_hours} error={fe.dispatch_max_wait_hours} onChange={(e) => set("dispatch_max_wait_hours", e.target.value.replace(/\D/g, ""))} hint="0 = no limit" />
        </div>

        <h3 className="form-section">Fees</h3>
        {!canAll && <p className="muted small">Only the owner can change fees.</p>}
        <div className="grid-3">
          <Input label="Express fee (₱ / order)" inputMode="decimal" disabled={!canAll} value={f.express_fee} error={fe.express_fee} onChange={(e) => set("express_fee", e.target.value.replace(/[^\d.]/g, ""))} />
          <Input label="Damaged gallon (₱ each)" inputMode="decimal" disabled={!canAll} value={f.damage_penalty} error={fe.damage_penalty} onChange={(e) => set("damage_penalty", e.target.value.replace(/[^\d.]/g, ""))} />
          <Input label="Unreturned gallon (₱ each)" inputMode="decimal" disabled={!canAll} value={f.gallon_charge} error={fe.gallon_charge} onChange={(e) => set("gallon_charge", e.target.value.replace(/[^\d.]/g, ""))} hint="0 = don't charge, just track" />
        </div>
        {canAll && <Checkbox label="Branch is open for orders" checked={f.is_active} onChange={(v) => set("is_active", v)} />}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ products

export function ProductsPage() {
  const products = useResource(() => api.adminProducts().then((r) => r.products), []);
  const [editing, setEditing] = useState<Product | null | "new">(null);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">CATALOGUE</span>
          <h1>Products & prices</h1>
          <p className="muted">Prices apply to all branches. Past orders keep the price at the time they were placed.</p>
        </div>
        <div className="head-actions"><Button icon="plus" onClick={() => setEditing("new")}>Add product</Button></div>
      </div>
      {products.loading && !products.data ? <Spinner /> : products.error ? <LoadError error={products.error} onRetry={products.reload} /> : (
        <div className="table">
          <div className="tr th"><span>Product</span><span>Price</span><span>Delivery fee</span><span>Type</span><span>Status</span><span /></div>
          {products.data!.map((p) => (
            <div key={p.id} className="tr">
              <span data-label="Product"><strong>{p.name}</strong><small>{p.description}</small></span>
              <span data-label="Price">{peso(p.price)}</span>
              <span data-label="Delivery fee">{peso(p.delivery_fee_per_unit)} / unit</span>
              <span data-label="Type">{p.needs_empty_return ? "Refill (collect empty)" : "New container"}{p.tracks_stock && <small>Stock tracked</small>}</span>
              <span data-label="Status">{p.is_active ? <Badge tone="ok">Active</Badge> : <Badge>Hidden</Badge>}</span>
              <span className="num"><Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(p)}>Edit</Button></span>
            </div>
          ))}
        </div>
      )}
      {editing && <ProductModal product={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(l) => { products.setData(l); setEditing(null); }} />}
    </div>
  );
}

function ProductModal({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: (l: Product[]) => void }) {
  const [f, setF] = useState({
    name: product?.name ?? "",
    description: product?.description ?? "",
    price: String(product?.price ?? ""),
    delivery_fee_per_unit: String(product?.delivery_fee_per_unit ?? 0),
    needs_empty_return: product?.needs_empty_return ?? false,
    tracks_stock: product?.tracks_stock ?? false,
    sort_order: String(product?.sort_order ?? 0),
    is_active: product?.is_active ?? true,
  });
  const save = useAction();
  const toast = useToast();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal open onClose={onClose} size="md" kicker={product ? "EDIT PRODUCT" : "NEW PRODUCT"} title={product?.name ?? "Add a product"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={async () => {
        const body = { ...f, price: Number(f.price), delivery_fee_per_unit: Number(f.delivery_fee_per_unit), sort_order: Number(f.sort_order) };
        const r = await save.run(() => (product ? api.updateProduct(product.id, body) : api.createProduct(body)));
        if (r) {
          toast("Product saved");
          onSaved(r.products);
        }
      }}>Save</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        <Input label="Name" value={f.name} error={save.fields.name} onChange={(e) => set("name", e.target.value)} />
        <Input label="Short description" value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={255} />
        <div className="grid-3">
          <Input label="Price (₱)" inputMode="decimal" value={f.price} error={save.fields.price} onChange={(e) => set("price", e.target.value.replace(/[^\d.]/g, ""))} />
          <Input label="Delivery fee / unit (₱)" inputMode="decimal" value={f.delivery_fee_per_unit} error={save.fields.delivery_fee_per_unit} onChange={(e) => set("delivery_fee_per_unit", e.target.value.replace(/[^\d.]/g, ""))} />
          <Input label="Display order" inputMode="numeric" value={f.sort_order} onChange={(e) => set("sort_order", e.target.value.replace(/\D/g, ""))} />
        </div>
        <Checkbox label="Refill — the crew collects the customer's empty container first" checked={f.needs_empty_return} onChange={(v) => set("needs_empty_return", v)} />
        <Checkbox label="Track stock per branch (e.g. new containers)" checked={f.tracks_stock} onChange={(v) => set("tracks_stock", v)} />
        <Checkbox label="Show to customers" checked={f.is_active} onChange={(v) => set("is_active", v)} />
      </div>
    </Modal>
  );
}
