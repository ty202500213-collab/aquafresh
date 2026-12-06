import { useEffect, useMemo, useState } from "react";
import { api, nameInput, type Address, type ApiError, type Customer, type OrderDetail, type Product, type Quote } from "../lib/api";
import { useAction, useDebounced, useResource } from "../lib/hooks";
import { fmtDateTime, fmtPhone, peso, plural } from "../lib/format";
import { navigate } from "../lib/router";
import { BrandMark, Icon } from "../ui/Icon";
import { Alert, Button, Checkbox, EmptyState, Input, Modal, NameFields, Segmented, Spinner, Stepper, Textarea, useToast } from "../ui/kit";
import { AddressModal } from "../customer/AddressForm";
import { useActiveBranch, useAdmin } from "./AdminApp";

export function NewOrder({ mode }: { mode: "phone" | "walk_in" }) {
  const products = useResource(() => api.adminProducts().then((r) => r.products.filter((p) => p.is_active)), []);
  if (products.loading && !products.data) return <Spinner />;
  if (!products.data) return <Alert>{products.error}</Alert>;
  return mode === "phone" ? <PhoneOrder products={products.data} /> : <WalkIn products={products.data} />;
}

function ItemsCard({ products, items, setItems, delivery, stockBranchId }: {
  products: Product[]; items: Record<number, number>; setItems: (i: Record<number, number>) => void; delivery: boolean; stockBranchId?: number | null;
}) {
  const stock = useResource(() => api.products().then((r) => r.products), []);
  return (
    <div className="pos-items">
      {products.map((p) => {
        const s = stockBranchId && p.tracks_stock ? stock.data?.find((x) => x.id === p.id)?.stock_by_branch?.[String(stockBranchId)] : undefined;
        return (
          <div key={p.id} className={`pos-item ${(items[p.id] ?? 0) > 0 ? "selected" : ""}`}>
            <div>
              <strong>{p.name}</strong>
              <small>
                {peso(p.price, true)}{delivery && p.delivery_fee_per_unit ? ` + ${peso(p.delivery_fee_per_unit, true)} delivery` : ""}
                {s !== undefined && ` · ${s} in stock`}
              </small>
            </div>
            <Stepper value={items[p.id] ?? 0} onChange={(q) => setItems({ ...items, [p.id]: q })} max={s ?? 500} />
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ phone order

function PhoneOrder({ products }: { products: Product[] }) {
  const { branches } = useAdmin();
  const active = useActiveBranch();
  const toast = useToast();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [fulfillment, setFulfillment] = useState<"delivery" | "pickup">("delivery");
  const [addressId, setAddressId] = useState<number | null>(null);
  const [branchId, setBranchId] = useState<number | null>(active?.id ?? branches[0]?.id ?? null);
  const [items, setItems] = useState<Record<number, number>>({});
  const [payment, setPayment] = useState<"cod" | "gcash">("cod");
  const [express, setExpress] = useState(false);
  const [notes, setNotes] = useState("");
  const [addrOpen, setAddrOpen] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState("");
  const submit = useAction();

  const itemList = Object.entries(items).filter(([, q]) => q > 0).map(([id, qty]) => ({ product_id: Number(id), qty }));
  const quoteKey = useDebounced(JSON.stringify({ c: customer?.id, f: fulfillment, a: addressId, b: branchId, i: itemList, x: express && fulfillment === "delivery" }), 300);

  useEffect(() => {
    const k = JSON.parse(quoteKey);
    if (!k.i.length || (k.f === "delivery" && (!k.c || !k.a)) || (k.f === "pickup" && !k.b)) {
      setQuote(null);
      setQuoteErr("");
      return;
    }
    let live = true;
    api.adminQuote({ customer_id: k.c, fulfillment: k.f, address_id: k.a, branch_id: k.f === "pickup" ? k.b : active?.id, items: k.i, express: k.x })
      .then((r) => live && (setQuote(r.quote), setQuoteErr("")))
      .catch((e: ApiError) => live && (setQuote(null), setQuoteErr(e.message)));
    return () => {
      live = false;
    };
  }, [quoteKey, active?.id]);

  const pick = async (c: Customer) => {
    setCustomer(c);
    const r = await api.customer(c.id);
    setAddresses(r.addresses);
    setAddressId(r.addresses.find((a) => a.is_default)?.id ?? r.addresses[0]?.id ?? null);
  };

  const place = async () => {
    const r = await submit.run(() =>
      api.adminCreateOrder({
        source: "phone",
        customer_id: customer?.id,
        fulfillment,
        address_id: fulfillment === "delivery" ? addressId : null,
        branch_id: fulfillment === "pickup" ? branchId : active?.id,
        items: itemList,
        payment_method: payment,
        express: express && fulfillment === "delivery",
        notes,
      }),
    );
    if (r) {
      toast(`Order ${r.order.order_no} saved`);
      navigate(`/orders/${r.order.id}`, true);
    }
  };

  const addressDefaults = useMemo(() => (customer ? { recipient_name: customer.full_name, contact_number: customer.phone ?? "" } : {}), [customer]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">NEW ORDER</span>
          <h1>Encode a phone order</h1>
          <p className="muted">Same rules as online orders: nearest branch, delivery area, dispatch batches and stock.</p>
        </div>
      </div>
      <div className="checkout-grid">
        <div className="checkout-main">
          <div className="card">
            <h2 className="card-title">1. Customer</h2>
            {customer ? (
              <div className="selected-customer">
                <div>
                  <strong>{customer.full_name}</strong>
                  <small>{fmtPhone(customer.phone)}{customer.orders_count ? ` · ${customer.orders_count} past orders` : ""}</small>
                </div>
                <Button size="sm" variant="ghost" onClick={() => { setCustomer(null); setAddresses([]); setAddressId(null); }}>Change</Button>
              </div>
            ) : (
              <CustomerPicker onPick={pick} />
            )}
          </div>

          <div className="card">
            <h2 className="card-title">2. Delivery or pick-up</h2>
            <Segmented value={fulfillment} onChange={setFulfillment} options={[
              { value: "delivery", label: "Delivery", icon: "truck" },
              { value: "pickup", label: "Pick-up", icon: "store" },
            ]} />
            {fulfillment === "delivery" ? (
              !customer ? <p className="muted small">Choose the customer first.</p> : (
                <div className="choice-list">
                  {addresses.map((a) => (
                    <label key={a.id} className={`choice ${addressId === a.id ? "selected" : ""}`}>
                      <input type="radio" checked={addressId === a.id} onChange={() => setAddressId(a.id)} />
                      <span className="choice-icon"><Icon name="pin" /></span>
                      <span className="choice-text">
                        <strong>{a.recipient_name} · {fmtPhone(a.contact_number)}</strong>
                        <small>{a.full_address}</small>
                        {a.nearest_branch && (
                          <small className={a.nearest_branch.in_range ? "text-ok" : "text-bad"}>
                            {a.nearest_branch.name} · {a.nearest_branch.distance_km.toFixed(1)} km{a.nearest_branch.in_range ? "" : " (outside area)"}
                          </small>
                        )}
                      </span>
                    </label>
                  ))}
                  <button type="button" className="choice add" onClick={() => setAddrOpen(true)}>
                    <span className="choice-icon"><Icon name="plus" /></span>
                    <span className="choice-text"><strong>Add an address</strong><small>Pin it on the map while on the phone</small></span>
                  </button>
                </div>
              )
            ) : (
              <div className="grid-2">
                <label className="field">
                  <span>Branch</span>
                  <select value={branchId ?? ""} onChange={(e) => setBranchId(Number(e.target.value))}>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title">3. Items</h2>
            <ItemsCard products={products} items={items} setItems={setItems} delivery={fulfillment === "delivery"} stockBranchId={quote?.branch.id ?? (fulfillment === "pickup" ? branchId : active?.id)} />
          </div>

          <div className="card">
            <h2 className="card-title">4. Payment & notes</h2>
            <Segmented value={payment} onChange={setPayment} options={[
              { value: "cod", label: fulfillment === "delivery" ? "Cash on delivery" : "Cash at branch", icon: "cash" },
              { value: "gcash", label: "GCash" },
            ]} />
            {fulfillment === "delivery" && (
              <Checkbox
                label={<>Express delivery{quote ? ` (+${peso(quote.branch.express_fee)})` : ""} <small className="muted">— goes out without waiting for a full truck</small></>}
                checked={express}
                onChange={setExpress}
              />
            )}
            <Textarea label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={255} rows={2} />
          </div>
        </div>

        <aside className="checkout-summary">
          <div className="card sticky">
            <h2 className="card-title">Summary</h2>
            {quoteErr ? <Alert tone="warn">{quoteErr}</Alert> : quote ? (
              <>
                <p className="muted small"><Icon name="store" size={14} /> {quote.branch.name}{quote.distance_km !== null ? ` · ${quote.distance_km.toFixed(1)} km` : ""}</p>
                <div className="summary-lines">
                  {quote.lines.map((l) => <div key={l.product_id}><span>{l.qty} × {l.product_name}</span><strong>{peso(l.qty * l.unit_price)}</strong></div>)}
                  {quote.delivery_fee > 0 && <div><span>Delivery fee</span><strong>{peso(quote.delivery_fee)}</strong></div>}
                  {quote.express_fee > 0 && <div><span>Express fee</span><strong>{peso(quote.express_fee)}</strong></div>}
                  <div className="summary-total"><span>Total</span><strong>{peso(quote.total)}</strong></div>
                </div>
                <Alert tone="info" icon="calendar">{quote.schedule_note}</Alert>
              </>
            ) : <p className="muted">Fill in the customer, address and items.</p>}
            <Alert>{submit.error}</Alert>
            <Button block size="lg" busy={submit.busy} disabled={!quote || !customer} icon="check" onClick={place}>Save order</Button>
          </div>
        </aside>
      </div>

      {customer && (
        <AddressModal
          open={addrOpen}
          onClose={() => setAddrOpen(false)}
          defaults={addressDefaults}
          save={(a) => api.createCustomerAddress(customer.id, a)}
          onSaved={(list, newId) => {
            setAddresses(list);
            if (newId) setAddressId(newId);
            setAddrOpen(false);
          }}
        />
      )}
    </div>
  );
}

function CustomerPicker({ onPick }: { onPick: (c: Customer) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const results = useResource(() => (dq.trim().length >= 2 ? api.customers(dq).then((r) => r.customers) : Promise.resolve([])), [dq]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(nameInput());
  const [phone, setPhone] = useState("");
  const create = useAction();

  if (creating) {
    return (
      <div className="form-stack">
        <Alert>{create.error && !Object.keys(create.fields).length ? create.error : ""}</Alert>
        <NameFields value={name} errors={create.fields} errorPrefix="new_customer." onChange={setName} />
        <Input label="Mobile number" type="tel" value={phone} error={create.fields.phone ?? create.fields["new_customer.phone"]} onChange={(e) => setPhone(e.target.value)} placeholder="0917 123 4567" />
        <div className="action-row">
          <Button variant="secondary" onClick={() => setCreating(false)}>Back to search</Button>
          <Button busy={create.busy} icon="plus" onClick={async () => {
            const r = await create.run(() => api.createCustomer(name, phone));
            if (r) onPick(r.customer);
          }}>Add customer</Button>
        </div>
        <p className="fine-print">The customer can later sign up with this number to see their orders online.</p>
      </div>
    );
  }
  return (
    <div className="form-stack">
      <label className="search-box">
        <Icon name="search" size={17} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or mobile number" />
      </label>
      {dq.trim().length >= 2 && (results.loading ? <Spinner /> : (
        <div className="pick-list">
          {results.data?.map((c) => (
            <button key={c.id} type="button" className="pick-row" onClick={() => onPick(c)}>
              <span><strong>{c.full_name}</strong><small>{fmtPhone(c.phone)}{c.orders_count ? ` · ${plural(c.orders_count, "order")}` : ""}</small></span>
              <Icon name="chevron" size={16} />
            </button>
          ))}
          {!results.data?.length && <p className="muted small">No customer found.</p>}
        </div>
      ))}
      <div><Button variant="secondary" icon="plus" onClick={() => { setCreating(true); if (/^[\d\s+]+$/.test(q)) setPhone(q); else {
        // "Juan Dela Cruz" -> first "Juan", last "Dela Cruz" (best guess; staff can fix it)
        const [first = "", ...rest] = q.trim().split(/\s+/);
        setName({ first_name: first, middle_name: "", last_name: rest.join(" "), suffix: "" });
      } }}>New customer</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------ walk-in POS

function WalkIn({ products }: { products: Product[] }) {
  const { branches } = useAdmin();
  const active = useActiveBranch();
  const [branchId, setBranchId] = useState<number | null>(active?.id ?? (branches.length === 1 ? branches[0].id : null));
  const [items, setItems] = useState<Record<number, number>>({});
  const [name, setName] = useState("");
  const [payment, setPayment] = useState<"cash" | "gcash">("cash");
  const [tendered, setTendered] = useState("");
  const [ref, setRef] = useState("");
  const [receipt, setReceipt] = useState<OrderDetail | null>(null);
  const submit = useAction();

  useEffect(() => {
    if (active) setBranchId(active.id);
  }, [active]);

  const total = products.reduce((s, p) => s + (items[p.id] ?? 0) * p.price, 0);
  const tenderedNum = parseFloat(tendered) || 0;
  const change = tenderedNum - total;
  const quick = [total, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100, 500, 1000].filter((v, i, a) => v >= total && v > 0 && a.indexOf(v) === i).slice(0, 4);

  const reset = () => {
    setItems({});
    setName("");
    setTendered("");
    setRef("");
    setReceipt(null);
  };

  const sell = async () => {
    const r = await submit.run(() =>
      api.adminCreateOrder({
        source: "walk_in",
        branch_id: branchId,
        items: Object.entries(items).filter(([, q]) => q > 0).map(([id, qty]) => ({ product_id: Number(id), qty })),
        customer_name: name,
        payment_method: payment,
        amount_tendered: payment === "cash" && tendered ? tenderedNum : undefined,
        gcash_ref_no: payment === "gcash" ? ref : undefined,
      }),
    );
    if (r) setReceipt(r.order);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">POINT OF SALE</span>
          <h1>Walk-in sale</h1>
        </div>
        {branches.length > 1 && (
          <label className="inline-select">
            <span>Branch</span>
            <select value={branchId ?? ""} onChange={(e) => setBranchId(Number(e.target.value) || null)}>
              <option value="">Choose…</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {!branchId ? <EmptyState icon="store" title="Choose a branch">Select which branch this sale belongs to.</EmptyState> : (
        <div className="checkout-grid">
          <div className="checkout-main">
            <div className="card">
              <h2 className="card-title">Items</h2>
              <ItemsCard products={products} items={items} setItems={setItems} delivery={false} stockBranchId={branchId} />
            </div>
            <div className="card">
              <Input label="Customer name (optional)" value={name} onChange={(e) => setName(e.target.value)} placeholder="Walk-in customer" />
            </div>
          </div>
          <aside className="checkout-summary">
            <div className="card sticky pos-pay">
              <div className="pos-total"><span>Total</span><strong>{peso(total)}</strong></div>
              <Segmented value={payment} onChange={setPayment} options={[{ value: "cash", label: "Cash", icon: "cash" }, { value: "gcash", label: "GCash" }]} />
              {payment === "cash" ? (
                <>
                  <Input label="Amount received" inputMode="decimal" value={tendered} error={submit.fields.amount_tendered} onChange={(e) => setTendered(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0.00" />
                  <div className="quick-cash">
                    {quick.map((v) => <button key={v} type="button" onClick={() => setTendered(String(v))}>{peso(v, true)}</button>)}
                  </div>
                  {tendered && <div className={`pos-change ${change < 0 ? "bad" : ""}`}><span>Change</span><strong>{peso(Math.max(0, change))}</strong></div>}
                </>
              ) : (
                <Input label="GCash reference no." value={ref} error={submit.fields.gcash_ref_no} onChange={(e) => setRef(e.target.value)} />
              )}
              <Alert>{submit.error && !Object.keys(submit.fields).length ? submit.error : ""}</Alert>
              <Button block size="lg" busy={submit.busy} disabled={total <= 0 || (payment === "cash" && !!tendered && change < 0)} icon="check" onClick={sell}>
                Complete sale
              </Button>
            </div>
          </aside>
        </div>
      )}

      <Modal open={!!receipt} onClose={reset} title="Sale completed" kicker={receipt?.order_no} size="sm"
        footer={<><Button variant="secondary" icon="download" onClick={() => window.print()}>Print</Button><Button onClick={reset} icon="plus">New sale</Button></>}>
        {receipt && (
          <div className="receipt" id="print-receipt">
            <BrandMark />
            <p className="muted small">{receipt.branch.name} · {fmtDateTime(receipt.created_at)}</p>
            <p className="muted small">{receipt.order_no} · {receipt.customer_name ?? "Walk-in customer"}</p>
            <div className="summary-lines">
              {receipt.items.map((i) => <div key={i.product_id}><span>{i.qty} × {i.product_name}</span><strong>{peso(i.line_total)}</strong></div>)}
              <div className="summary-total"><span>Total</span><strong>{peso(receipt.total)}</strong></div>
              {receipt.payment_method === "cash" && tendered && (
                <>
                  <div><span>Cash</span><strong>{peso(tenderedNum)}</strong></div>
                  <div><span>Change</span><strong>{peso(receipt.change ?? 0)}</strong></div>
                </>
              )}
              {receipt.gcash_ref_no && <div><span>GCash ref</span><strong>{receipt.gcash_ref_no}</strong></div>}
            </div>
            <p className="center small">Thank you! Stay hydrated.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
