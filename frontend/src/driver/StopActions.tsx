import { useState } from "react";
import { api, type DamageReason, type FailReason, type TripDetail, type TripStop } from "../lib/api";
import { useAction } from "../lib/hooks";
import { DAMAGE_LABELS, FAIL_LABELS, peso, stopEmpties, plural } from "../lib/format";
import { Alert, Button, Input, Modal, PhotoInput, Stepper, Textarea, compressImage } from "../ui/kit";

type Fees = TripDetail["fees"];

/**
 * Charges at the door, same rule as the server: unreturned gallons (after any gallon credit the
 * customer has) cost the gallon charge; damaged empties cost the damage penalty.
 */
export function swapCharges(fees: Fees, expected: number, returned: number, damaged: number, owedNow: number | null) {
  const short = Math.max(0, expected - returned);
  const credit = Math.min(short, Math.max(0, -(owedNow ?? 0)));
  const shortCharged = fees.gallon_charge > 0 ? short - credit : 0;
  const shortAmount = shortCharged * fees.gallon_charge;
  const damageAmount = fees.damage_penalty > 0 ? damaged * fees.damage_penalty : 0;
  return { short, credit, shortCharged, shortAmount, damageAmount, total: shortAmount + damageAmount };
}

/** "Done" / "Failed" buttons with their forms. Used in the driver app and on the admin trip page. */
export function StopActions({ stop, fees, onDone, compact }: { stop: TripStop; fees: Fees; onDone: (t: TripDetail) => void; compact?: boolean }) {
  const [mode, setMode] = useState<"done" | "fail" | null>(null);
  return (
    <>
      <div className={compact ? "action-row" : "driver-buttons"}>
        <Button variant={compact ? "secondary" : "danger"} size={compact ? "sm" : "lg"} icon="x" onClick={() => setMode("fail")}>Failed</Button>
        <Button variant="success" size={compact ? "sm" : "lg"} icon="check" onClick={() => setMode("done")}>
          {stop.stop_type === "collect_empty" ? "Empties collected" : stopEmpties(stop) ? "Delivered & swapped" : "Delivered"}
        </Button>
      </div>
      {mode === "done" && <DoneModal stop={stop} fees={fees} onClose={() => setMode(null)} onSaved={(t) => { setMode(null); onDone(t); }} />}
      {mode === "fail" && <FailModal stop={stop} onClose={() => setMode(null)} onSaved={(t) => { setMode(null); onDone(t); }} />}
    </>
  );
}

function DoneModal({ stop, fees, onClose, onSaved }: { stop: TripStop; fees: Fees; onClose: () => void; onSaved: (t: TripDetail) => void }) {
  const collect = stop.stop_type === "collect_empty";
  const expected = stopEmpties(stop);
  const swap = expected > 0;
  const [empties, setEmpties] = useState(expected);
  const [damaged, setDamaged] = useState(0);
  const [damageReason, setDamageReason] = useState<DamageReason>("cracked");
  const [damagePhoto, setDamagePhoto] = useState<File | null>(null);
  // Charges only apply to one-visit swaps (older pickup stops collect the customer's own gallons).
  const charges = collect ? swapCharges({ gallon_charge: 0, damage_penalty: 0 }, 0, 0, 0, null)
    : swapCharges(fees, expected, empties, Math.min(damaged, empties), stop.customer_gallons_owed);
  const due = Math.round((stop.amount_due + charges.total) * 100) / 100;
  // The cash box follows the amount due until the driver types something else.
  const [cashTyped, setCashTyped] = useState<string | null>(null);
  const cash = cashTyped ?? String(due);
  const [photo, setPhoto] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const { busy, error, fields, run } = useAction();
  const cashNum = parseFloat(cash) || 0;
  const short = empties < expected;
  const [noteError, setNoteError] = useState("");

  const submit = async () => {
    if (short && !notes.trim()) {
      setNoteError(`Explain why only ${empties} of ${plural(expected, "empty")} ${empties === 1 ? "was" : "were"} swapped.`);
      return;
    }
    const form = new FormData();
    form.set("cash_collected", String(cashNum));
    form.set("empties_collected", String(empties));
    form.set("empties_damaged", String(Math.min(damaged, empties)));
    if (damaged > 0) {
      form.set("damage_reason", damageReason);
      if (damagePhoto) form.set("damage_photo", await compressImage(damagePhoto));
    }
    if (notes.trim()) form.set("notes", notes.trim());
    if (photo) form.set("photo", await compressImage(photo));
    const r = await run(() => api.stopDone(stop.id, form));
    if (r) onSaved(r.trip);
  };

  return (
    <Modal open onClose={onClose} size="sm" kicker={`STOP ${stop.stop_no} · ${stop.order.order_no}`} title={collect ? "Empties collected" : swap ? "Delivered & swapped" : "Mark delivered"}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="success" busy={busy} icon="check" onClick={submit}>Save</Button></>}>
      <div className="form-stack">
        <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
        {swap && (
          <Alert tone="info" icon="droplet">
            Hand over <strong>{stop.qty} full</strong> and take back <strong>{expected} empt{expected === 1 ? "y" : "ies"}</strong>.
          </Alert>
        )}
        <EmptiesCounter expected={expected} value={empties} onChange={(v) => { setEmpties(v); setDamaged((d) => Math.min(d, v)); }} collect={swap} />
        {empties > 0 && (
          <div className="damaged-row">
            <span>
              <strong>Damaged among them</strong>
              <small>Never goes back into stock.{!collect && fees.damage_penalty > 0 ? ` ${peso(fees.damage_penalty)} each is added to the bill.` : ""}</small>
            </span>
            <Stepper value={damaged} onChange={(v) => setDamaged(Math.min(v, empties))} max={empties} label="Damaged empties" />
          </div>
        )}
        {damaged > 0 && (
          <div className="form-stack tight">
            <div className="reason-grid">
              {(Object.keys(DAMAGE_LABELS) as DamageReason[]).map((r) => (
                <button key={r} type="button" className={damageReason === r ? "on" : ""} onClick={() => setDamageReason(r)}>{DAMAGE_LABELS[r]}</button>
              ))}
            </div>
            {fields.damage_reason && <span className="field-error">{fields.damage_reason}</span>}
            <PhotoInput file={damagePhoto} onChange={setDamagePhoto} capture label="Photo of the damage (optional)" />
          </div>
        )}

        {charges.total > 0 && (
          <div className="charge-box">
            <strong>Added to the bill</strong>
            {charges.shortAmount > 0 && <div><span>{charges.shortCharged} gallon{charges.shortCharged === 1 ? "" : "s"} not returned × {peso(fees.gallon_charge)}</span><b>{peso(charges.shortAmount)}</b></div>}
            {charges.damageAmount > 0 && <div><span>{damaged} damaged × {peso(fees.damage_penalty)}</span><b>{peso(charges.damageAmount)}</b></div>}
          </div>
        )}
        {charges.credit > 0 && <p className="muted small">{charges.credit} missing gallon{charges.credit === 1 ? " is" : "s are"} covered by the customer's gallon credit.</p>}

        {due > 0 ? (
          <Alert tone="info" icon="cash">
            Collect <strong>{peso(due)}</strong>
            {stop.amount_due > 0 && stop.amount_due < stop.order.total - stop.order.charges_total && stop.order.payment_method !== "gcash" && stop.order.payment_status !== "paid"
              ? ` (balance — part was collected earlier)` : ""}
            {charges.total > 0 && stop.amount_due > 0 ? ` = ${peso(stop.amount_due)} order + ${peso(charges.total)} charges` : ""}.
            {collect ? " If they'll pay on delivery instead, change the amount to 0." : ""}
          </Alert>
        ) : (
          stop.order.payment_status === "paid" ? (
            <Alert tone="ok">{stop.order.payment_method === "gcash" ? "Paid by GCash" : "Already paid"} — no cash to collect.</Alert>
          ) : (
            // Shouldn't happen (GCash orders go out only once verified), but never call an unverified payment "paid".
            <Alert tone="warn">GCash payment not verified yet. Don't collect cash for the order; tell the branch.</Alert>
          )
        )}
        <Input label="Cash collected (₱)" inputMode="decimal" value={cash} error={fields.cash_collected} onChange={(e) => setCashTyped(e.target.value.replace(/[^\d.]/g, ""))} />
        {due > 0 && cashNum + 0.005 < due && <Alert tone="warn">Less than the amount due ({peso(due)}). Add a note.</Alert>}
        {!collect && stop.customer_gallons_owed !== null && (() => {
          // Same as the server: credit used and uncharged short gallons add to the balance, extra empties lower it.
          const now = stop.customer_gallons_owed;
          const after = now + charges.credit + (charges.short - charges.credit - charges.shortCharged) - Math.max(0, empties - expected);
          const fmt = (n: number) => (n > 0 ? `holds ${n} of our gallon${n === 1 ? "" : "s"}` : n < 0 ? `has ${-n} gallon${n === -1 ? "" : "s"} credit` : "owes no gallons");
          return now === after
            ? (now !== 0 && <p className="muted small">Customer {fmt(now)}.</p>)
            : <p className="muted small">Customer {fmt(now)} → after this swap {fmt(after)}.</p>;
        })()}
        <div className="field">
          <label>Proof photo (optional)</label>
          <PhotoInput file={photo} onChange={setPhoto} capture label="Take a photo" />
          {fields.photo && <span className="field-error">{fields.photo}</span>}
        </div>
        <Textarea
          label={short ? "Notes (required — why are empties short?)" : "Notes (optional)"}
          placeholder={short ? "e.g. Customer has only 2 empties; left 1 full gallon as a new-gallon sale" : undefined}
          value={notes}
          error={noteError || fields.notes}
          onChange={(e) => { setNotes(e.target.value); setNoteError(""); }}
          rows={2}
          maxLength={255}
        />
      </div>
    </Modal>
  );
}

/** Counts empties against what the customer should hand over: "5 of 5" or "3 of 5 · 2 short". */
function EmptiesCounter({ expected, value, onChange, collect }: { expected: number; value: number; onChange: (n: number) => void; collect: boolean }) {
  const diff = value - expected;
  const tone = !collect ? "neutral" : diff === 0 ? "ok" : diff < 0 ? "bad" : "warn";
  return (
    <div className={`empties-counter tone-${tone}`}>
      <div className="empties-head">
        <span className="empties-label">Empty gallons taken back</span>
        {collect && <span className="empties-expected">Customer should hand over <strong>{expected}</strong></span>}
      </div>
      <div className="empties-row">
        <Stepper value={value} onChange={onChange} max={500} label="Empties collected" />
        <div className="empties-status">
          {collect ? (
            <>
              <strong>{value} / {expected}</strong>
              <small>{diff === 0 ? "All empties swapped" : diff < 0 ? `${-diff} short` : `${diff} extra`}</small>
            </>
          ) : (
            <small>Only if the customer returned extra empties</small>
          )}
        </div>
      </div>
      {collect && diff !== 0 && (
        <button type="button" className="link-btn" onClick={() => onChange(expected)}>Set to {expected}</button>
      )}
    </div>
  );
}

function FailModal({ stop, onClose, onSaved }: { stop: TripStop; onClose: () => void; onSaved: (t: TripDetail) => void }) {
  const [reason, setReason] = useState<FailReason | null>(null);
  const [notes, setNotes] = useState("");
  const { busy, error, fields, run } = useAction();
  return (
    <Modal open onClose={onClose} size="sm" kicker={`STOP ${stop.stop_no} · ${stop.order.order_no}`} title="Why couldn't you complete it?"
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="danger" busy={busy} disabled={!reason} onClick={async () => {
        const r = await run(() => api.stopFail(stop.id, reason!, notes));
        if (r) onSaved(r.trip);
      }}>Mark failed</Button></>}>
      <div className="form-stack">
        <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
        <div className="reason-grid">
          {(Object.keys(FAIL_LABELS) as FailReason[]).map((r) => (
            <button key={r} type="button" className={reason === r ? "on" : ""} onClick={() => setReason(r)}>{FAIL_LABELS[r]}</button>
          ))}
        </div>
        <Textarea label={reason === "other" ? "What happened?" : "Notes (optional)"} value={notes} error={fields.notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={255} />
        <p className="fine-print">The order goes back to the branch to be rescheduled, and the customer is notified.</p>
      </div>
    </Modal>
  );
}
