import { useState } from "react";
import { api, type InventoryItem } from "../lib/api";
import { useAction, useResource } from "../lib/hooks";
import { fmtDateTime, timeAgo } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Alert, Badge, Button, EmptyState, Input, LoadError, Modal, Segmented, Spinner, Textarea, useToast } from "../ui/kit";
import { useAdmin } from "./AdminApp";
import { GallonPoolSection } from "./GallonPool";

const REASON_LABELS: Record<string, string> = {
  restock: "Restock",
  sale: "Sale",
  cancelled_order: "Cancelled order",
  damaged: "Damaged / lost",
  correction: "Count correction",
};

export function Inventory() {
  const { branchId, isManager } = useAdmin();
  const inv = useResource(() => api.inventory(branchId), [branchId], 60000);
  const [adjust, setAdjust] = useState<InventoryItem | null>(null);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">STOCK</span>
          <h1>Inventory</h1>
          <p className="muted">Refill gallons move automatically with trips and swaps. New gallons for sale are deducted when orders are placed.</p>
        </div>
      </div>
      <GallonPoolSection branchId={branchId} />
      <div className="section-head">
        <h2>New gallons for sale</h2>
        <p className="muted small">Brand-new containers sold with water (“New Gallon + Water”).</p>
      </div>
      {inv.loading && !inv.data ? <Spinner /> : inv.error || !inv.data ? <LoadError error={inv.error} onRetry={inv.reload} /> : (
        <>
          {!inv.data.items.length ? <EmptyState icon="box" title="No stocked products">Turn on "Track stock" for a product in Products & prices.</EmptyState> : (
            <div className="stock-grid">
              {inv.data.items.map((i) => {
                const pct = Math.min(100, (i.stock_qty / Math.max(i.low_stock_level * 4, 1)) * 100);
                const daysLeft = i.sold_7d ? Math.floor(i.stock_qty / (i.sold_7d / 7)) : null;
                return (
                  <article key={`${i.branch_id}-${i.product_id}`} className={`card stock-card ${i.is_low ? "low" : ""}`}>
                    <div className="stock-head">
                      <div>
                        <small>{i.branch_name}</small>
                        <h3>{i.product_name}</h3>
                      </div>
                      {i.is_low ? <Badge tone="bad">Low stock</Badge> : <Badge tone="ok">Healthy</Badge>}
                    </div>
                    <div className="stock-qty"><strong>{i.stock_qty}</strong><span>units</span></div>
                    <div className="capacity"><i className={i.is_low ? "over" : ""} style={{ width: `${pct}%` }} /></div>
                    <p className="muted small">
                      Alert at {i.low_stock_level} · {i.sold_7d} sold in 7 days{daysLeft !== null ? ` · ~${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : ""}
                    </p>
                    <p className="muted small">Updated {timeAgo(i.updated_at)}</p>
                    <Button variant="secondary" icon="edit" onClick={() => setAdjust(i)}>Adjust stock</Button>
                  </article>
                );
              })}
            </div>
          )}

          <section className="card">
            <h2 className="card-title">Stock movements</h2>
            {!inv.data.movements.length ? <p className="muted">No movements yet.</p> : (
              <div className="table">
                <div className="tr th"><span>When</span><span>Item</span><span>Reason</span><span>By</span><span className="num">Change</span></div>
                {inv.data.movements.map((m) => (
                  <div key={m.id} className="tr">
                    <span data-label="When">{fmtDateTime(m.created_at)}</span>
                    <span data-label="Item">{m.product_name}<small>{m.branch_name}</small></span>
                    <span data-label="Reason">
                      {REASON_LABELS[m.reason] ?? m.reason}
                      {m.order_no && <small><a className="link" href={`#/orders/${m.order_id}`}>{m.order_no}</a></small>}
                      {m.note && <small>{m.note}</small>}
                    </span>
                    <span data-label="By">{m.by ?? "—"}</span>
                    <span data-label="Change" className={`num ${m.change_qty < 0 ? "text-bad" : "text-ok"}`}><strong>{m.change_qty > 0 ? "+" : ""}{m.change_qty}</strong></span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {adjust && (
        <AdjustModal
          item={adjust}
          canSetLevel={isManager}
          onClose={() => setAdjust(null)}
          onSaved={(d) => {
            inv.setData(d);
            setAdjust(null);
          }}
        />
      )}
    </div>
  );
}

function AdjustModal({ item, canSetLevel, onClose, onSaved }: {
  item: InventoryItem; canSetLevel: boolean; onClose: () => void; onSaved: (d: Awaited<ReturnType<typeof api.inventory>>) => void;
}) {
  const [reason, setReason] = useState<"restock" | "damaged" | "correction">("restock");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [level, setLevel] = useState(String(item.low_stock_level));
  const save = useAction();
  const toast = useToast();
  const n = parseInt(qty || "0", 10) || 0;
  const preview = reason === "restock" ? item.stock_qty + Math.abs(n) : reason === "damaged" ? item.stock_qty - Math.abs(n) : item.stock_qty + n;

  return (
    <Modal open onClose={onClose} size="sm" kicker={item.branch_name} title={item.product_name}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} icon="check" onClick={async () => {
        let r;
        if (qty && n !== 0) {
          r = await save.run(() => api.adjustInventory({ branch_id: item.branch_id, product_id: item.product_id, qty: n, reason, note, low_stock_level: canSetLevel ? Number(level) : undefined }));
        } else if (canSetLevel && Number(level) !== item.low_stock_level) {
          r = await save.run(() => api.inventorySettings({ branch_id: item.branch_id, product_id: item.product_id, low_stock_level: Number(level) }));
        } else {
          onClose();
          return;
        }
        if (r) {
          toast("Inventory updated");
          onSaved(r);
        }
      }}>Save</Button></>}>
      <div className="form-stack">
        <Alert>{save.error && !Object.keys(save.fields).length ? save.error : ""}</Alert>
        <Segmented value={reason} onChange={setReason} options={[
          { value: "restock", label: "Restock", icon: "plus" },
          { value: "damaged", label: "Damaged", icon: "minus" },
          { value: "correction", label: "Correct" },
        ]} />
        <Input
          label={reason === "correction" ? "Change (use - to subtract)" : "Quantity"}
          inputMode={reason === "correction" ? "text" : "numeric"}
          value={qty}
          error={save.fields.qty}
          onChange={(e) => setQty(reason === "correction" ? e.target.value.replace(/[^\d-]/g, "") : e.target.value.replace(/\D/g, ""))}
        />
        {qty && <p className="muted small"><Icon name="arrow" size={14} /> New stock: <strong className={preview < 0 ? "text-bad" : ""}>{preview}</strong> (now {item.stock_qty})</p>}
        <Textarea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={255} placeholder="e.g. Delivery from supplier, DR #1234" />
        {canSetLevel && <Input label="Low-stock alert level" inputMode="numeric" value={level} error={save.fields.low_stock_level} onChange={(e) => setLevel(e.target.value.replace(/\D/g, ""))} />}
      </div>
    </Modal>
  );
}
