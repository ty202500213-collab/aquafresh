import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, type Address, type AddressInput, type Branch } from "../lib/api";
import { useAction } from "../lib/hooks";
import { Alert, Button, Checkbox, Input, Modal, Segmented, Select, Textarea } from "../ui/kit";
import { MapPicker, type LatLng } from "../ui/Map";
import { findByName, forwardLookup, loadBarangays, loadCities, loadProvinces, reverseLookup, type City, type Place } from "../lib/places";

const EMPTY: AddressInput = {
  label: "home",
  recipient_name: "",
  contact_number: "",
  alt_contact_number: "",
  province: "Zamboanga Del Sur",
  city: "City of Zamboanga",
  barangay: "",
  street_house: "",
  landmark: "",
  delivery_notes: "",
  lat: 0,
  lng: 0,
};

/** Add / edit an address. `save` lets admin screens save to a customer instead of the logged-in user. */
export function AddressModal({
  open,
  onClose,
  address,
  defaults,
  onSaved,
  save,
}: {
  open: boolean;
  onClose: () => void;
  address?: Address | null;
  defaults?: Partial<AddressInput>;
  onSaved: (addresses: Address[], newId?: number) => void;
  save?: (a: AddressInput) => Promise<{ id?: number; addresses: Address[] }>;
}) {
  const [form, setForm] = useState<AddressInput>(EMPTY);
  const [pin, setPin] = useState<LatLng | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [autoNote, setAutoNote] = useState("");
  const lookupSeq = useRef(0);
  const { busy, error, fields, run, reset } = useAction();

  useEffect(() => {
    if (!open) return;
    reset();
    setFocus(null);
    setAutoNote("");
    if (address) {
      const { id: _id, is_default, full_address: _f, nearest_branch: _n, ...rest } = address;
      setForm({ ...rest, alt_contact_number: rest.alt_contact_number ?? "", landmark: rest.landmark ?? "", delivery_notes: rest.delivery_notes ?? "", is_default });
      setPin({ lat: address.lat, lng: address.lng });
    } else {
      setForm({ ...EMPTY, ...defaults });
      setPin(null);
      // A customer adding their own address: start with the name and number from their account.
      if (!save && !defaults) {
        api
          .me()
          .then(({ user }) => {
            if (!user) return;
            setForm((f) => ({
              ...f,
              recipient_name: f.recipient_name || user.full_name,
              contact_number: f.contact_number || user.phone || "",
            }));
          })
          .catch(() => undefined);
      }
    }
    api.branches().then((r) => setBranches(r.branches)).catch(() => undefined);
  }, [open, address, defaults, reset]);

  const set = <K extends keyof AddressInput>(k: K, v: AddressInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Dropping / dragging the pin fills province, city and barangay (and the street if still blank).
  const onPin = (p: LatLng) => {
    setPin(p);
    const seq = ++lookupSeq.current;
    setAutoNote("Looking up this location…");
    reverseLookup(p.lat, p.lng)
      .then((r) => {
        if (seq !== lookupSeq.current) return; // a newer pin won
        const city = r.city;
        if (!city) {
          setAutoNote("Couldn't name this spot. Please choose the province, city and barangay below.");
          return;
        }
        setForm((f) => ({
          ...f,
          province: r.province?.name ?? f.province,
          city: city.name,
          barangay: r.barangay?.name ?? "",
          street_house: f.street_house || r.street || "",
        }));
        setAutoNote(r.barangay ? "Filled in from the pin. Please check it." : "Filled in from the pin. Please choose your barangay.");
      })
      .catch(() => {
        if (seq === lookupSeq.current) setAutoNote("");
      });
  };

  // Picking from the lists before dropping a pin moves the map there.
  const focusOn = (...parts: string[]) => {
    if (pin) return;
    forwardLookup(parts.filter(Boolean).join(", ") + ", Philippines")
      .then((c) => c && setFocus(c))
      .catch(() => undefined);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = { ...form, lat: pin?.lat ?? 0, lng: pin?.lng ?? 0 };
    const r = await run(async (): Promise<{ id?: number; addresses: Address[] }> => {
      if (save) return save(body);
      if (address) return api.updateAddress(address.id, body);
      return api.createAddress(body);
    });
    if (r) onSaved(r.addresses, r.id);
  };

  const center = branches[0] ? { lat: branches[0].lat, lng: branches[0].lng } : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      kicker={address ? "EDIT ADDRESS" : "NEW ADDRESS"}
      title={address ? "Update delivery address" : "Where should we deliver?"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} onClick={() => submit()} icon="check">Save address</Button>
        </>
      }
    >
      <form className="form-stack" onSubmit={submit} noValidate>
        <Alert>{error}</Alert>
        <div>
          <MapPicker
            value={pin}
            onChange={onPin}
            center={center}
            focus={focus}
            branches={branches.map((b) => ({ lat: b.lat, lng: b.lng, name: b.name, radius_km: b.delivery_radius_km }))}
          />
          {fields.pin && <span className="field-error">{fields.pin}</span>}
          <p className="field-hint">{autoNote || "Drop the pin and we'll fill in the address. Shaded circles show each branch's delivery area."}</p>
        </div>
        <Segmented
          value={form.label}
          onChange={(v) => set("label", v)}
          options={[
            { value: "home", label: "Home", icon: "home" },
            { value: "office", label: "Office", icon: "store" },
            { value: "other", label: "Other", icon: "pin" },
          ]}
        />
        <div className="grid-2">
          <Input label="Recipient name" value={form.recipient_name} error={fields.recipient_name} onChange={(e) => set("recipient_name", e.target.value)} autoComplete="name" />
          <Input label="Mobile number" type="tel" inputMode="tel" placeholder="0917 123 4567" value={form.contact_number} error={fields.contact_number} onChange={(e) => set("contact_number", e.target.value)} autoComplete="tel" />
        </div>
        <PlaceFields
          open={open}
          value={form}
          errors={fields}
          onChange={(v) => setForm((f) => ({ ...f, ...v }))}
          onPicked={focusOn}
        />
        <Input label="House no. / street / building" value={form.street_house} error={fields.street_house} onChange={(e) => set("street_house", e.target.value)} autoComplete="street-address" />
        <div className="grid-2">
          <Input label="Landmark (optional)" placeholder="e.g. Blue gate beside the chapel" value={form.landmark ?? ""} onChange={(e) => set("landmark", e.target.value)} />
          <Input label="Alternate number (optional)" type="tel" inputMode="tel" value={form.alt_contact_number ?? ""} error={fields.alt_contact_number} onChange={(e) => set("alt_contact_number", e.target.value)} />
        </div>
        <Textarea label="Notes for the crew (optional)" placeholder="e.g. Call when near, leave at the guard house" value={form.delivery_notes ?? ""} onChange={(e) => set("delivery_notes", e.target.value)} maxLength={255} rows={2} />
        <Checkbox label="Make this my default address" checked={!!form.is_default} onChange={(v) => set("is_default", v)} />
      </form>
    </Modal>
  );
}

type PlaceValue = Pick<AddressInput, "province" | "city" | "barangay">;

/**
 * Province -> City -> Barangay dropdowns from the official PSGC list.
 * If the list can't load (offline), falls back to plain text boxes.
 */
function PlaceFields({ open, value, errors, onChange, onPicked }: {
  open: boolean;
  value: PlaceValue;
  errors: Record<string, string>;
  onChange: (v: Partial<PlaceValue>) => void;
  onPicked: (...parts: string[]) => void;
}) {
  const [provinces, setProvinces] = useState<Place[] | null>(null);
  const [cities, setCities] = useState<City[] | null>(null);
  const [barangays, setBarangays] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    Promise.all([loadProvinces(), loadCities()])
      .then(([p, c]) => {
        setProvinces(p);
        setCities(c);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [open]);

  const province = provinces ? findByName(provinces, value.province) : undefined;
  const provinceCities = useMemo(
    () => (cities && province ? cities.filter((c) => c.province === province.code) : []),
    [cities, province],
  );
  const city = findByName(provinceCities, value.city);
  const cityCode = city?.code;

  useEffect(() => {
    setBarangays(null);
    if (!cityCode) return;
    let live = true;
    loadBarangays(cityCode)
      .then((b) => live && setBarangays(b))
      .catch(() => live && setBarangays([]));
    return () => {
      live = false;
    };
  }, [cityCode]);

  // Old addresses typed by hand (e.g. "Zamboanga City") snap to the official spelling once lists load.
  useEffect(() => {
    const fix: Partial<PlaceValue> = {};
    if (province && province.name !== value.province) fix.province = province.name;
    if (city && city.name !== value.city) fix.city = city.name;
    const brgy = barangays ? findByName(barangays, value.barangay) : undefined;
    if (brgy && brgy.name !== value.barangay) fix.barangay = brgy.name;
    if (Object.keys(fix).length) onChange(fix);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [province, city, barangays]);

  if (failed || !provinces || !cities) {
    return (
      <div className="grid-3">
        <Input label="Province" value={value.province} error={errors.province} disabled={!failed}
          onChange={(e) => onChange({ province: e.target.value })} />
        <Input label="City / municipality" value={value.city} error={errors.city} disabled={!failed}
          onChange={(e) => onChange({ city: e.target.value })} />
        <Input label="Barangay" value={value.barangay} error={errors.barangay} disabled={!failed}
          hint={failed ? "Couldn't load the place list. Type it in instead." : undefined}
          onChange={(e) => onChange({ barangay: e.target.value })} />
      </div>
    );
  }

  // Keep a hand-typed value visible even if it isn't in the official list.
  const extra = (list: Place[], v: string) => (v && !findByName(list, v) ? <option value={v}>{v}</option> : null);

  return (
    <div className="grid-3">
      <Select label="Province" value={province?.name ?? value.province} error={errors.province}
        onChange={(e) => {
          onChange({ province: e.target.value, city: "", barangay: "" });
          onPicked(e.target.value);
        }}>
        <option value="">Select province</option>
        {extra(provinces, value.province)}
        {provinces.map((p) => <option key={p.code} value={p.name}>{p.name}</option>)}
      </Select>
      <Select label="City / municipality" value={city?.name ?? value.city} error={errors.city} disabled={!province && !value.city}
        onChange={(e) => {
          onChange({ city: e.target.value, barangay: "" });
          onPicked(e.target.value, value.province);
        }}>
        <option value="">{province ? "Select city" : "Choose a province first"}</option>
        {extra(provinceCities, value.city)}
        {provinceCities.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
      </Select>
      <Select label="Barangay" value={value.barangay} error={errors.barangay} disabled={!city}
        onChange={(e) => {
          onChange({ barangay: e.target.value });
          onPicked(e.target.value, value.city, value.province);
        }}>
        <option value="">{!city ? "Choose a city first" : barangays ? "Select barangay" : "Loading…"}</option>
        {barangays && extra(barangays, value.barangay)}
        {barangays?.map((b) => <option key={b.code} value={b.name}>{b.name}</option>)}
      </Select>
    </div>
  );
}
