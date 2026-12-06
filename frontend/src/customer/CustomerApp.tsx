import { useCallback, useEffect, useState } from "react";
import { api, type Address, type Branch, type CartItem, type Notification, type OrderSummary, type Product, type User } from "../lib/api";
import { useResource, useUnreadCount } from "../lib/hooks";
import { firstName, fmtTime, peso } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { BrandMark, Icon, WaterJug, type IconName } from "../ui/Icon";
import { Avatar, IconButton, LoadError, NotificationList, Segmented, Spinner, StatusBadge, Stepper } from "../ui/kit";
import { Checkout } from "./Checkout";
import { OrderDetailPage, OrdersPage } from "./Orders";
import { AddressesPage } from "./Addresses";
import { AccountPage } from "./Account";

export interface Cart {
  items: Record<number, number>;
  fulfillment: "delivery" | "pickup";
  addressId: number | null;
  branchId: number | null;
}

const CART_KEY = "aquafresh_cart";
const loadCart = (userId: number): Cart => {
  try {
    const c = JSON.parse(localStorage.getItem(`${CART_KEY}_${userId}`) ?? "");
    if (c && typeof c === "object" && c.items) return c;
  } catch {
    /* empty */
  }
  return { items: {}, fulfillment: "delivery", addressId: null, branchId: null };
};

export function CustomerApp({ user, onUser, onLogout }: { user: User; onUser: (u: User) => void; onLogout: () => void }) {
  const { segments } = useRoute();
  const page = segments[0] ?? "";
  const [cart, setCart] = useState<Cart>(() => loadCart(user.id));
  const products = useResource(() => api.products().then((r) => r.products), [], 120000);
  const branches = useResource(() => api.branches().then((r) => r.branches), [], 120000);
  const addresses = useResource(() => api.addresses().then((r) => r.addresses), []);
  const { unread, refresh: refreshUnread } = useUnreadCount();

  useEffect(() => {
    try {
      localStorage.setItem(`${CART_KEY}_${user.id}`, JSON.stringify(cart));
    } catch {
      /* storage may be unavailable */
    }
  }, [cart, user.id]);

  // Default delivery address and pick-up branch.
  useEffect(() => {
    const list = addresses.data;
    if (list && (!cart.addressId || !list.some((a) => a.id === cart.addressId))) {
      const def = list.find((a) => a.is_default) ?? list[0];
      setCart((c) => ({ ...c, addressId: def?.id ?? null }));
    }
  }, [addresses.data, cart.addressId]);
  useEffect(() => {
    const list = branches.data;
    if (list?.length && (!cart.branchId || !list.some((b) => b.id === cart.branchId))) {
      setCart((c) => ({ ...c, branchId: list[0].id }));
    }
  }, [branches.data, cart.branchId]);

  const cartItems: CartItem[] = Object.entries(cart.items)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ product_id: Number(id), qty }));
  const itemCount = cartItems.reduce((s, i) => s + i.qty, 0);
  const estimate = cartItems.reduce((s, i) => {
    const p = products.data?.find((x) => x.id === i.product_id);
    return p ? s + i.qty * (p.price + (cart.fulfillment === "delivery" ? p.delivery_fee_per_unit : 0)) : s;
  }, 0);

  const selectedAddress = addresses.data?.find((a) => a.id === cart.addressId) ?? null;

  const nav: { id: string; label: string; icon: IconName }[] = [
    { id: "", label: "Order", icon: "droplet" },
    { id: "orders", label: "My orders", icon: "orders" },
    { id: "addresses", label: "Addresses", icon: "pin" },
    { id: "account", label: "Account", icon: "user" },
  ];

  let content;
  if (page === "checkout") {
    content = (
      <Checkout
        cart={cart}
        setCart={setCart}
        items={cartItems}
        products={products.data ?? []}
        branches={branches.data ?? []}
        addresses={addresses.data ?? []}
        onAddresses={(list) => addresses.setData(list)}
        onPlaced={(id) => {
          setCart((c) => ({ ...c, items: {} }));
          navigate(`/orders/${id}?new=1`, true);
          refreshUnread();
        }}
      />
    );
  } else if (page === "orders" && segments[1]) {
    content = <OrderDetailPage id={Number(segments[1])} onReorder={(items) => {
      setCart((c) => ({ ...c, items: Object.fromEntries(items.map((i) => [i.product_id, i.qty])) }));
      navigate("/checkout");
    }} />;
  } else if (page === "orders") {
    content = <OrdersPage />;
  } else if (page === "addresses") {
    content = <AddressesPage addresses={addresses} />;
  } else if (page === "account") {
    content = <AccountPage user={user} onUser={onUser} onLogout={onLogout} />;
  } else if (page === "notifications") {
    content = <NotificationsPage onChange={refreshUnread} />;
  } else {
    content = (
      <ShopPage
        user={user}
        products={products}
        branches={branches.data ?? []}
        cart={cart}
        setCart={setCart}
        address={selectedAddress}
        hasAddresses={!!addresses.data?.length}
      />
    );
  }

  return (
    <div className="cust-shell">
      <header className="cust-header">
        <div className="container cust-header-inner">
          <a href="#/" className="brand-link" aria-label="AquaFresh home"><BrandMark /></a>
          <nav className="cust-topnav">
            {nav.map((n) => (
              <a key={n.id} href={`#/${n.id}`} className={page === n.id || (n.id === "" && page === "checkout") ? "active" : ""}>
                {n.label}
              </a>
            ))}
          </nav>
          <div className="cust-header-actions">
            {cart.fulfillment === "delivery" && selectedAddress && (
              <button type="button" className="location-pill" onClick={() => navigate("/addresses")}>
                <Icon name="pin" size={16} />
                <span><small>DELIVER TO</small>{selectedAddress.label === "other" ? selectedAddress.barangay : capitalize(selectedAddress.label)}</span>
              </button>
            )}
            <IconButton icon="bell" label="Notifications" badge={unread} onClick={() => navigate("/notifications")} />
            <button type="button" className="avatar-btn desktop-only" onClick={() => navigate("/account")} aria-label="Account">
              <Avatar name={user.full_name} size={36} />
            </button>
          </div>
        </div>
      </header>

      <main className="cust-main">
        <div className="container">{content}</div>
      </main>

      {page === "" && itemCount > 0 && (
        <div className="checkout-dock">
          <div className="container">
            <button type="button" onClick={() => navigate("/checkout")}>
              <span>
                <small>{itemCount} {itemCount === 1 ? "gallon" : "gallons"} · {cart.fulfillment === "delivery" ? "Delivery" : "Pick-up"}</small>
                <strong>{peso(estimate)}</strong>
              </span>
              <b>Checkout <Icon name="arrow" size={20} /></b>
            </button>
          </div>
        </div>
      )}

      <nav className="bottom-nav">
        {nav.map((n) => (
          <a key={n.id} href={`#/${n.id}`} className={page === n.id || (n.id === "" && page === "checkout") ? "active" : ""}>
            <Icon name={n.icon} />
            <span>{n.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function ShopPage({
  user,
  products,
  branches,
  cart,
  setCart,
  address,
  hasAddresses,
}: {
  user: User;
  products: ReturnType<typeof useResource<Product[]>>;
  branches: Branch[];
  cart: Cart;
  setCart: React.Dispatch<React.SetStateAction<Cart>>;
  address: Address | null;
  hasAddresses: boolean;
}) {
  const active = useResource(
    () => api.myOrders({ status: "active", page_size: 100 }).then((r) => r.orders),
    [],
    30000,
  );
  const branch = cart.fulfillment === "delivery"
    ? branches.find((b) => b.id === address?.nearest_branch?.id)
    : branches.find((b) => b.id === cart.branchId);
  const setQty = (id: number, q: number) => setCart((c) => ({ ...c, items: { ...c.items, [id]: q } }));
  const hour = new Date().getHours();

  return (
    <div className="shop">
      <section className="shop-hero">
        <div>
          <span className="eyebrow">{hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, {firstName(user.full_name)}</span>
          <h1>What do you need today?</h1>
          <p>Purified with care and delivered from your nearest station.</p>
        </div>
        <div className="hero-drop"><Icon name="droplet" size={56} /></div>
      </section>

      {!!active.data?.length && (
        <section className="active-orders">
          {active.data.slice(0, 2).map((o) => <ActiveOrderCard key={o.id} order={o} />)}
          {active.data.length > 2 && <a className="link" href="#/orders">See all {active.data.length} active orders</a>}
        </section>
      )}

      <div className="shop-toolbar">
        <Segmented
          value={cart.fulfillment}
          onChange={(v) => setCart((c) => ({ ...c, fulfillment: v }))}
          options={[
            { value: "delivery", label: "Delivery", icon: "truck" },
            { value: "pickup", label: "Pick-up", icon: "store" },
          ]}
        />
        {cart.fulfillment === "delivery" ? (
          address ? (
            address.nearest_branch?.in_range ? (
              <span className="muted small"><Icon name="check" size={15} /> Delivers from {address.nearest_branch.name} · {address.nearest_branch.distance_km.toFixed(1)} km</span>
            ) : (
              <span className="text-bad small"><Icon name="alert" size={15} /> Your address is outside our delivery area. Choose Pick-up or another address.</span>
            )
          ) : (
            <a className="link small" href="#/addresses">{hasAddresses ? "Choose an address" : "Add your delivery address"} <Icon name="arrow" size={14} /></a>
          )
        ) : (
          <label className="inline-select">
            <span>Pick up at</span>
            <select value={cart.branchId ?? ""} onChange={(e) => setCart((c) => ({ ...c, branchId: Number(e.target.value) }))}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        )}
      </div>

      {products.loading && !products.data ? (
        <Spinner />
      ) : products.error ? (
        <LoadError error={products.error} onRetry={products.reload} />
      ) : (
        <div className="product-grid">
          {products.data!.map((p) => {
            const stock = p.stock_by_branch && branch ? (p.stock_by_branch[String(branch.id)] ?? 0) : null;
            const unit = p.price + (cart.fulfillment === "delivery" ? p.delivery_fee_per_unit : 0);
            const qty = cart.items[p.id] ?? 0;
            return (
              <article key={p.id} className={`product-card ${qty > 0 ? "selected" : ""}`}>
                <div className={`product-visual ${p.needs_empty_return ? "" : "full"}`}>
                  <WaterJug full={!p.needs_empty_return} />
                </div>
                <div className="product-info">
                  <span className={`product-tag ${p.needs_empty_return ? "" : "new"}`}>
                    {p.needs_empty_return ? "BRING YOUR EMPTY" : "CONTAINER INCLUDED"}
                  </span>
                  <h3>{p.name}</h3>
                  <p>{p.description}</p>
                  <div className="product-footer">
                    <div className="product-price">
                      <strong>{peso(unit, true)}</strong>
                      <span>/ gallon</span>
                      {cart.fulfillment === "delivery" && p.delivery_fee_per_unit > 0 && (
                        <small>incl. {peso(p.delivery_fee_per_unit, true)} delivery</small>
                      )}
                      {stock !== null && (
                        <small className={stock <= 5 ? "text-bad" : ""}>{stock > 0 ? `${stock} in stock` : "Out of stock"}</small>
                      )}
                    </div>
                    <Stepper value={qty} onChange={(q) => setQty(p.id, q)} max={stock !== null ? Math.max(0, Math.min(99, stock)) : 99} label={`${p.name} quantity`} />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {branch && (
        <aside className="schedule-note">
          <div className="note-icon"><Icon name="clock" size={21} /></div>
          <div>
            {cart.fulfillment === "delivery" ? (
              <>
                <strong>Delivered in batches per barangay</strong>
                <p>
                  The truck leaves when {branch.dispatch_min_gallons} gallons are queued for your area, by {fmtTime(branch.dispatch_cutoff_time)},
                  or after {branch.dispatch_max_wait_hours} h of waiting, whichever comes first. Need it sooner? Choose Express ({peso(branch.express_fee, true)}) at checkout.
                </p>
              </>
            ) : (
              <>
                <strong>{branch.name} is open {fmtTime(branch.open_time)} – {fmtTime(branch.close_time)}</strong>
                <p>{branch.address}</p>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

function ActiveOrderCard({ order }: { order: OrderSummary }) {
  return (
    <a className="active-order-card" href={`#/orders/${order.id}`}>
      <div className="aoc-icon"><Icon name={order.status === "out_for_delivery" ? "truck" : "clock"} /></div>
      <div className="aoc-text">
        <small>{order.order_no} · {order.items_text}</small>
        <strong>{order.status_label}</strong>
      </div>
      <StatusBadge status={order.status} />
      <Icon name="chevron" size={18} />
    </a>
  );
}

function NotificationsPage({ onChange }: { onChange: () => void }) {
  const list = useResource(() => api.notifications(), [], 30000);
  const open = useCallback(
    async (n: Notification) => {
      if (!n.is_read) {
        await api.readNotifications(n.id).catch(() => undefined);
        onChange();
      }
      if (n.order_id) navigate(`/orders/${n.order_id}${n.title.startsWith("Message from") ? "?chat=1" : ""}`);
      else void list.reload(true);
    },
    [list, onChange],
  );
  const readAll = async () => {
    await api.readNotifications().catch(() => undefined);
    onChange();
    void list.reload(true);
  };
  return (
    <section className="page narrow">
      <div className="page-head">
        <div>
          <span className="kicker">UPDATES</span>
          <h1>Notifications</h1>
        </div>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <LoadError error={list.error} onRetry={list.reload} /> : (
        <div className="card">
          <NotificationList items={list.data!.notifications} onOpen={open} onReadAll={readAll} />
        </div>
      )}
    </section>
  );
}
