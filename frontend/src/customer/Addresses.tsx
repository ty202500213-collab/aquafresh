import { useState } from "react";
import { api, type Address } from "../lib/api";
import type { useResource } from "../lib/hooks";
import { fmtPhone } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Badge, Button, EmptyState, LoadError, Spinner, useConfirm, useToast } from "../ui/kit";
import { AddressModal } from "./AddressForm";

export function AddressesPage({ addresses }: { addresses: ReturnType<typeof useResource<Address[]>> }) {
  const [editing, setEditing] = useState<Address | null>(null);
  const [open, setOpen] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();

  const remove = async (a: Address) => {
    if (!(await confirm({ title: "Remove this address?", message: a.full_address, confirmLabel: "Remove", tone: "danger" }))) return;
    try {
      const r = await api.deleteAddress(a.id);
      addresses.setData(r.addresses);
      toast("Address removed");
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };
  const makeDefault = async (a: Address) => {
    try {
      const r = await api.defaultAddress(a.id);
      addresses.setData(r.addresses);
      toast("Default address updated");
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };

  return (
    <section className="page narrow">
      <div className="page-head">
        <div>
          <span className="kicker">SAVED PLACES</span>
          <h1>Delivery addresses</h1>
        </div>
        <Button icon="plus" onClick={() => { setEditing(null); setOpen(true); }}>Add address</Button>
      </div>

      {addresses.loading && !addresses.data ? (
        <Spinner />
      ) : addresses.error ? (
        <LoadError error={addresses.error} onRetry={addresses.reload} />
      ) : !addresses.data!.length ? (
        <EmptyState icon="pin" title="No saved addresses" action={<Button icon="plus" onClick={() => setOpen(true)}>Add your first address</Button>}>
          Pin your home or office on the map so our crew can find you.
        </EmptyState>
      ) : (
        <div className="address-list">
          {addresses.data!.map((a) => (
            <article key={a.id} className="address-card">
              <div className="address-icon"><Icon name={a.label === "office" ? "store" : a.label === "home" ? "home" : "pin"} /></div>
              <div className="address-body">
                <h3>
                  {a.label.charAt(0).toUpperCase() + a.label.slice(1)}
                  {a.is_default && <Badge tone="info">Default</Badge>}
                </h3>
                <p>{a.recipient_name} · {fmtPhone(a.contact_number)}</p>
                <p className="muted">{a.full_address}</p>
                {a.landmark && <p className="muted small">Landmark: {a.landmark}</p>}
                {a.nearest_branch && (
                  <p className={`small ${a.nearest_branch.in_range ? "text-ok" : "text-bad"}`}>
                    <Icon name={a.nearest_branch.in_range ? "check" : "alert"} size={14} />{" "}
                    {a.nearest_branch.in_range
                      ? `Delivered by ${a.nearest_branch.name} (${a.nearest_branch.distance_km.toFixed(1)} km)`
                      : `Outside delivery area (${a.nearest_branch.distance_km.toFixed(1)} km from ${a.nearest_branch.name})`}
                  </p>
                )}
                <div className="address-actions">
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => { setEditing(a); setOpen(true); }}>Edit</Button>
                  {!a.is_default && <Button size="sm" variant="ghost" onClick={() => makeDefault(a)}>Set default</Button>}
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => remove(a)}>Remove</Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <AddressModal
        open={open}
        address={editing}
        onClose={() => setOpen(false)}
        onSaved={(list) => {
          addresses.setData(list);
          setOpen(false);
          toast(editing ? "Address updated" : "Address saved");
        }}
      />
    </section>
  );
}
