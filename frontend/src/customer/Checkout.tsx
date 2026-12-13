import { useEffect, useState } from "react";
import { api, type Address, type ApiError, type Branch, type CartItem, type Product, type Quote } from "../lib/api";
import { useAction, useDebounced } from "../lib/hooks";
import { fmtPhone, fmtTime, fmtWhen, peso } from "../lib/format";
import { navigate } from "../lib/router";
import { Icon } from "../ui/Icon";
import { Alert, Button, EmptyState, Segmented, Spinner, Stepper, Textarea } from "../ui/kit";
import { AddressModal } from "./AddressForm";
import type { Cart } from "./CustomerApp";

export function Checkout({
  cart,
  setCart,
  items,
  products,
  branches,
  addresses,
  onAddresses,
  onPlaced,
}: {
  cart: Cart;
  setCart: React.Dispatch<React.SetStateAction<Cart>>;
  items: CartItem[];
  products: Product[];
  branches: Branch[];
  addresses: Address[];
  onAddresses: (a: Address[]) => void;
  onPlaced: (orderId: number) => void;
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [payment, setPayment] = useState<"cod" | "gcash">("cod");
  const [express, setExpress] = useState(false);
  const [notes, setNotes] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const place = useAction();

  // Swap check: every refill needs an empty gallon to trade. Without one, it must be a new gallon.
  const refillProducts = products.filter((p) => p.needs_empty_return);
  const newGallon = products.find((p) => !p.needs_empty_return && p.tracks_stock) ?? products.find((p) => !p.needs_empty_return);
  const refillQty = refillProducts.reduce((s, p) => s + (cart.items[p.id] ?? 0), 0);
  const [emptiesReady, setEmptiesReady] = useState<number | null>(null);
  const empties = Math.min(emptiesReady ?? refillQty, refillQty);
  const shortEmpties = refillQty - empties;
  const switchToNew = () => {
    if (!newGallon) return;
    setCart((c) => {
      const items = { ...c.items };
      let left = shortEmpties;
      for (const p of refillProducts) {
        const take = Math.min(left, items[p.id] ?? 0);
        items[p.id] = (items[p.id] ?? 0) - take;
        left -= take;
      }
      items[newGallon.id] = (items[newGallon.id] ?? 0) + shortEmpties;
      return { ...c, items };
    });
    setEmptiesReady(null);
  };

  const wantExpress = express && cart.fulfillment === "delivery";
  const key = useDebounced(JSON.stringify({ f: cart.fulfillment, a: cart.addressId, b: cart.branchId, items, x: wantExpress }), 250);

  useEffect(() => {
    const { f, a, b, items: it, x } = JSON.parse(key) as { f: string; a: number | null; b: number | null; items: CartItem[]; x: boolean };
    if (!it.length || (f === "delivery" && !a) || (f === "pickup" && !b)) {
      setQuote(null);
      setQuoteError("");
      return;
    }
    let live = true;
    setQuoting(true);
    api
      .quote({ fulfillment: f, address_id: f === "delivery" ? a : null, branch_id: f === "pickup" ? b : null, items: it, express: x })
      .then((r) => live && (setQuote(r.quote), setQuoteError("")))
      .catch((e: ApiError) => live && (setQuote(null), setQuoteError(e.message)))
      .finally(() => live && setQuoting(false));
    return () => {
      live = false;
    };
  }, [key]);

  const branch = quote?.branch;
  const gcashAvailable = !!branch?.gcash_number;
  useEffect(() => {
    if (!gcashAvailable && payment === "gcash") setPayment("cod");
  }, [gcashAvailable, payment]);

  const submit = async () => {
    const r = await place.run(() =>
      api.placeOrder({
        fulfillment: cart.fulfillment,
        address_id: cart.fulfillment === "delivery" ? cart.addressId : null,
        branch_id: cart.fulfillment === "pickup" ? cart.branchId : null,
        items,
        payment_method: payment,
        express: wantExpress,
        notes: notes.trim() || undefined,
      }),
    );
    if (r) onPlaced(r.order.id);
  };

  if (!items.length) {
    return (
      <section className="page narrow">
        <EmptyState icon="droplet" title="Your cart is empty" action={<Button onClick={() => navigate("/")}>Choose water</Button>}>
          Add refills or new gallons to start an order.
        </EmptyState>
      </section>
    );
  }

  const setQty = (id: number, q: number) => setCart((c) => ({ ...c, items: { ...c.items, [id]: q } }));

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <button type="button" className="back-link" onClick={() => navigate("/")}><Icon name="back" size={18} /> Keep shopping</button>
          <h1>Checkout</h1>
        </div>
      </div>

      <div className="checkout-grid">
        <div className="checkout-main">
          <div className="card">
            <h2 className="card-title">1. How do you want it?</h2>
            <Segmented
              value={cart.fulfillment}
              onChange={(v) => setCart((c) => ({ ...c, fulfillment: v }))}
              options={[
                { value: "delivery", label: "Delivery", icon: "truck" },
                { value: "pickup", label: "Pick-up", icon: "store" },
              ]}
            />

            {cart.fulfillment === "delivery" ? (
              <div className="choice-list">
                {addresses.map((a) => (
                  <label key={a.id} className={`choice ${cart.addressId === a.id ? "selected" : ""} ${a.nearest_branch?.in_range ? "" : "disabled-ish"}`}>
                    <input type="radio" name="address" checked={cart.addressId === a.id} onChange={() => setCart((c) => ({ ...c, addressId: a.id }))} />
                    <span className="choice-icon"><Icon name={a.label === "office" ? "store" : a.label === "home" ? "home" : "pin"} /></span>
                    <span className="choice-text">
                      <strong>{a.label.charAt(0).toUpperCase() + a.label.slice(1)} · {a.recipient_name}</strong>
                      <small>{a.full_address}</small>
                      {a.nearest_branch && (
                        <small className={a.nearest_branch.in_range ? "text-ok" : "text-bad"}>
                          {a.nearest_branch.in_range
                            ? `${a.nearest_branch.name} · ${a.nearest_branch.distance_km.toFixed(1)} km`
                            : "Outside delivery area"}
                        </small>
                      )}
                    </span>
                  </label>
                ))}
                <button type="button" className="choice add" onClick={() => setAddOpen(true)}>
                  <span className="choice-icon"><Icon name="plus" /></span>
                  <span className="choice-text"><strong>Add a new address</strong><small>Pin it on the map</small></span>
                </button>
              </div>
            ) : (
              <div className="choice-list">
                {branches.map((b) => (
                  <label key={b.id} className={`choice ${cart.branchId === b.id ? "selected" : ""}`}>
                    <input type="radio" name="branch" checked={cart.branchId === b.id} onChange={() => setCart((c) => ({ ...c, branchId: b.id }))} />
                    <span className="choice-icon"><Icon name="store" /></span>
                    <span className="choice-text">
                      <strong>{b.name}</strong>
                      <small>{b.address}</small>
                      <small>Open {fmtTime(b.open_time)} – {fmtTime(b.close_time)} · {fmtPhone(b.contact_number)}</small>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title">2. Your items</h2>
            <div className="cart-lines">
              {products.map((p) => {
                const q = cart.items[p.id] ?? 0;
                return (
                  <div key={p.id} className={`cart-line ${q ? "" : "muted-line"}`}>
                    <div>
                      <strong>{p.name}</strong>
                      <small>
                        {peso(p.price, true)}
                        {cart.fulfillment === "delivery" && p.delivery_fee_per_unit > 0 ? ` + ${peso(p.delivery_fee_per_unit, true)} delivery` : ""} each
                      </small>
                    </div>
                    <Stepper value={q} onChange={(v) => setQty(p.id, v)} label={`${p.name} quantity`} />
                  </div>
                );
              })}
            </div>
            {refillQty > 0 && (
              <div className={`swap-check ${shortEmpties ? "short" : ""}`}>
                <div className="swap-check-row">
                  <span>
                    <strong>Empty gallons to swap</strong>
                    <small>
                      {cart.fulfillment === "delivery"
                        ? `Our crew hands you ${refillQty} full and takes ${refillQty} empt${refillQty === 1 ? "y" : "ies"} in the same visit. How many empties do you have ready?`
                        : `Bring ${refillQty} empty gallon${refillQty === 1 ? "" : "s"} to trade for full ones. How many do you have?`}
                    </small>
                  </span>
                  <Stepper value={empties} onChange={(v) => setEmptiesReady(Math.min(v, refillQty))} max={refillQty} label="Empty gallons ready" />
                </div>
                {branch && branch.gallon_charge > 0 && !shortEmpties && cart.fulfillment === "delivery" && (
                  <p className="muted small">
                    Each empty you can't hand over at the door is charged {peso(branch.gallon_charge, true)} (you keep the full gallon).
                    {branch.damage_penalty > 0 && ` Cracked, leaking or dirty empties: ${peso(branch.damage_penalty, true)} each.`}
                  </p>
                )}
                {shortEmpties > 0 && (
                  <Alert tone="warn">
                    {shortEmpties} refill{shortEmpties === 1 ? "" : "s"} without an empty gallon to swap.
                    {newGallon
                      ? <> Switch {shortEmpties === 1 ? "it" : "them"} to <strong>{newGallon.name}</strong> ({peso(newGallon.price, true)} each, includes the container).</>
                      : " Please lower the refills to match your empties."}
                    {newGallon && <div className="swap-check-action"><Button size="sm" icon="check" onClick={switchToNew}>Switch {shortEmpties} to {newGallon.name}</Button></div>}
                  </Alert>
                )}
              </div>
            )}
          </div>

          {cart.fulfillment === "delivery" && (
            <div className="card">
              <h2 className="card-title">3. When</h2>
              <div className="choice-list">
                <label className={`choice ${!express ? "selected" : ""}`}>
                  <input type="radio" name="speed" checked={!express} onChange={() => setExpress(false)} />
                  <span className="choice-icon"><Icon name="truck" /></span>
                  <span className="choice-text">
                    <strong>Regular delivery · free</strong>
                    <small>
                      {branch
                        ? `Goes out with your area's batch: when ${branch.dispatch_min_gallons} gallons are queued, by ${fmtTime(branch.dispatch_cutoff_time)}, or after ${branch.dispatch_max_wait_hours} h of waiting, whichever comes first.`
                        : "Goes out with your area's batch."}
                    </small>
                  </span>
                </label>
                <label className={`choice ${express ? "selected" : ""}`}>
                  <input type="radio" name="speed" checked={express} onChange={() => setExpress(true)} />
                  <span className="choice-icon"><Icon name="clock" /></span>
                  <span className="choice-text">
                    <strong>Express{branch ? ` · +${peso(branch.express_fee, true)}` : ""}</strong>
                    <small>We come to you without waiting for a full batch. Good for small orders.</small>
                  </span>
                </label>
              </div>
              {quote?.eta && !express && !quote.eta.ready && (
                <div className="batch-meter">
                  <div className="capacity"><i style={{ width: `${Math.min(100, (quote.eta.batch_gallons / Math.max(1, quote.eta.min_gallons)) * 100)}%` }} /></div>
                  <small>{quote.eta.area}: {quote.eta.batch_gallons} of {quote.eta.min_gallons} gallons with yours · leaves by {fmtWhen(quote.eta.leaves_by)} at the latest</small>
                </div>
              )}
              <p className="fine-print">In a hurry and close by? Choose <button type="button" className="link-btn" onClick={() => setCart((c) => ({ ...c, fulfillment: "pickup" }))}>Pick-up at the station</button> — no delivery fee.</p>
            </div>
          )}

          <div className="card">
            <h2 className="card-title">{cart.fulfillment === "delivery" ? "4" : "3"}. Payment</h2>
            <div className="choice-list">
              <label className={`choice ${payment === "cod" ? "selected" : ""}`}>
                <input type="radio" name="pay" checked={payment === "cod"} onChange={() => setPayment("cod")} />
                <span className="choice-icon"><Icon name="cash" /></span>
                <span className="choice-text">
                  <strong>{cart.fulfillment === "delivery" ? "Cash on delivery" : "Cash at the branch"}</strong>
                  <small>Pay {cart.fulfillment === "delivery" ? "the crew when your water arrives" : "when you pick up"}.</small>
                </span>
              </label>
              <label className={`choice ${payment === "gcash" ? "selected" : ""} ${gcashAvailable ? "" : "disabled"}`}>
                <input type="radio" name="pay" disabled={!gcashAvailable} checked={payment === "gcash"} onChange={() => setPayment("gcash")} />
                <span className="choice-icon gcash">G</span>
                <span className="choice-text">
                  <strong>GCash</strong>
                  <small>
                    {gcashAvailable
                      ? `Send to ${branch!.gcash_name ?? branch!.name} · ${fmtPhone(branch!.gcash_number)}, then upload the receipt.`
                        + (cart.fulfillment === "delivery" ? " Your delivery is scheduled once the branch verifies it." : "")
                      : branch ? "Not available at this branch yet." : "Choose an address or branch first."}
                  </small>
                </span>
              </label>
            </div>
            <Textarea label="Notes for the branch (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={255} rows={2} placeholder="e.g. Please bring change for ₱500" />
          </div>
        </div>

        <aside className="checkout-summary">
          <div className="card sticky">
            <h2 className="card-title">Order summary</h2>
            {quoting && !quote ? (
              <Spinner />
            ) : quoteError ? (
              <Alert tone="warn">{quoteError}</Alert>
            ) : quote ? (
              <>
                <div className="summary-branch">
                  <Icon name="store" size={18} />
                  <span>
                    <strong>{quote.branch.name}</strong>
                    {quote.distance_km !== null && <small>{quote.distance_km.toFixed(1)} km away</small>}
                  </span>
                </div>
                <div className="summary-lines">
                  {quote.lines.map((l) => (
                    <div key={l.product_id}>
                      <span>{l.qty} × {l.product_name}</span>
                      <strong>{peso(l.qty * l.unit_price)}</strong>
                    </div>
                  ))}
                  {quote.delivery_fee > 0 && (
                    <div><span>Delivery fee</span><strong>{peso(quote.delivery_fee)}</strong></div>
                  )}
                  {quote.express_fee > 0 && (
                    <div><span>Express delivery</span><strong>{peso(quote.express_fee)}</strong></div>
                  )}
                  <div className="summary-total"><span>Total</span><strong>{peso(quote.total)}</strong></div>
                </div>
                <Alert tone="info" icon="calendar">{quote.schedule_note}</Alert>
              </>
            ) : (
              <p className="muted">
                {cart.fulfillment === "delivery" && !addresses.length ? "Add a delivery address to see your total." : "Choose your items to see the total."}
              </p>
            )}
            <Alert>{place.error}</Alert>
            <Button size="lg" block busy={place.busy} disabled={!quote || quoting || shortEmpties > 0} iconRight="arrow" onClick={submit}>
              {quote ? `Place order · ${peso(quote.total)}` : "Place order"}
            </Button>
            <p className="fine-print">
              {shortEmpties > 0
                ? "Match your refills to your empty gallons to continue."
                : cart.fulfillment === "delivery" && quote?.lines.some((l) => l.needs_empty_return)
                  ? "Have your empty gallons ready. The crew swaps them when they deliver."
                  : "You'll get updates at every step."}
            </p>
          </div>
        </aside>
      </div>

      <AddressModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSaved={(list, newId) => {
          onAddresses(list);
          if (newId) setCart((c) => ({ ...c, addressId: newId }));
          setAddOpen(false);
        }}
      />
    </section>
  );
}
