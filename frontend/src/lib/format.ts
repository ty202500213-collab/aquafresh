import type { DamageReason, FailReason, OrderStatus, PaymentMethod, PaymentStatus, RemitStatus, Role, StopType, TripStatus } from "./api";

const pesoFmt = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2 });
const pesoShort = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 });

/** ₱1,234.50 — or ₱1,235 when `short`. */
export const peso = (n: number, short = false) => (short && Number.isInteger(n) ? pesoShort : pesoFmt).format(n);

const parse = (s: string) => new Date(s.includes("T") || s.length <= 10 ? s : s.replace(" ", "T"));

export const fmtDate = (s: string) => parse(s).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

export const fmtDay = (s: string) =>
  parse(s.length <= 10 ? `${s}T00:00:00` : s).toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric" });

export const fmtDateTime = (s: string) =>
  parse(s).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const fmtTime = (hhmm: string | null) => {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
};

/** "5 min ago", "Yesterday", "Nov 3". */
export const timeAgo = (s: string) => {
  const d = parse(s);
  const sec = (Date.now() - d.getTime()) / 1000;
  if (sec < 60) return "Just now";
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} hr ago`;
  if (sec < 172800) return "Yesterday";
  return d.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
};

export const today = () => toISODate(new Date());
export const toISODate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISODate(d);
};

export const fmtPhone = (p: string | null) => (p && /^09\d{9}$/.test(p) ? `${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : (p ?? ""));

export const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export const firstName = (name: string) => name.split(" ")[0] ?? name;

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  branch_manager: "Branch Manager",
  delivery_staff: "Delivery Staff",
  customer: "Customer",
};

export const DAMAGE_LABELS: Record<DamageReason, string> = {
  cracked: "Cracked",
  leaking: "Leaking",
  contaminated: "Dirty / contaminated",
  other: "Other",
};

export const REMIT_LABELS: Record<RemitStatus, string> = {
  pending: "Handed over",
  received: "Received",
  verified: "Verified",
  discrepancy: "Discrepancy",
};
export const REMIT_TONE: Record<RemitStatus, string> = {
  pending: "warn",
  received: "info",
  verified: "ok",
  discrepancy: "bad",
};

/** "today 2:00 PM", "tomorrow 4:00 AM", "Fri, Nov 14 2:00 PM". */
export const fmtWhen = (s: string) => {
  const d = parse(s);
  const day = toISODate(d);
  const label = day === today() ? "today" : day === addDays(today(), 1) ? "tomorrow" : fmtDay(day);
  return `${label} ${d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}`;
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Pending",
  scheduled: "Scheduled",
  collected: "Empties collected",
  refilling: "Refilling",
  ready_for_pickup: "Ready for pick-up",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const STATUS_TONE: Record<OrderStatus, string> = {
  pending: "warn",
  scheduled: "info",
  collected: "info",
  refilling: "info",
  ready_for_pickup: "accent",
  out_for_delivery: "accent",
  delivered: "ok",
  completed: "ok",
  cancelled: "bad",
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = { cash: "Cash", cod: "Cash on delivery", gcash: "GCash" };
export const PAYMENT_SHORT: Record<PaymentMethod, string> = { cash: "Cash", cod: "COD", gcash: "GCash" };
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  for_verification: "To verify",
  paid: "Paid",
};

export const VEHICLE_LABELS = { truck: "Truck", tricycle: "Tricycle" } as const;
/** Usual load when a vehicle is picked; the manager can still change it per trip. */
export const VEHICLE_CAPACITY = { truck: 50, tricycle: 12 } as const;

export const SOURCE_LABELS = { online: "Online", phone: "Phone", walk_in: "Walk-in" } as const;
export const FULFILLMENT_LABELS = { delivery: "Delivery", pickup: "Pick-up", walk_in: "Walk-in" } as const;

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  planned: "Planned",
  on_the_way: "On the way",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const TRIP_STATUS_TONE: Record<TripStatus, string> = {
  planned: "info",
  on_the_way: "accent",
  completed: "ok",
  cancelled: "bad",
};

export const STOP_LABELS: Record<StopType, string> = { collect_empty: "Collect empties", deliver_full: "Deliver" };

/** Customer gallon balance: kept our gallons without returning an empty (+) or returned extra (−). */
export const gallonsOwedText = (n: number) =>
  n > 0 ? `Holds ${n} of our gallon${n === 1 ? "" : "s"}` : n < 0 ? `${-n} gallon${n === -1 ? "" : "s"} credit` : "No gallons owed";

type StopLike = { stop_type: StopType; qty: number; empties_expected?: number };
/** Empties the crew should take at this stop (older pickup stops: all of them). */
export const stopEmpties = (s: StopLike) => (s.stop_type === "collect_empty" ? s.qty : s.empties_expected ?? 0);
/** "Deliver + swap", "Deliver", or "Collect empties" for older two-trip stops. */
export const stopLabel = (s: StopLike) =>
  s.stop_type === "collect_empty" ? "Collect empties" : stopEmpties(s) > 0 ? "Deliver + swap" : "Deliver";
/** "3 full · take 3 empties" */
export const stopText = (s: StopLike) =>
  s.stop_type === "collect_empty"
    ? `Collect ${s.qty} empt${s.qty === 1 ? "y" : "ies"}`
    : `${s.qty} full${stopEmpties(s) ? ` · take ${stopEmpties(s)} empt${stopEmpties(s) === 1 ? "y" : "ies"}` : ""}`;
export const FAIL_LABELS: Record<FailReason, string> = {
  not_home: "Nobody home",
  wrong_address: "Wrong / can't find address",
  refused: "Customer refused",
  other: "Other",
};

/** The steps shown on the customer's tracking timeline. */
export function trackingSteps(fulfillment: string, hasRefill: boolean): { status: OrderStatus; label: string }[] {
  if (fulfillment === "pickup") {
    return [
      { status: "pending", label: "Order placed" },
      { status: "refilling", label: "Preparing" },
      { status: "ready_for_pickup", label: "Ready for pick-up" },
      { status: "completed", label: "Picked up" },
    ];
  }
  if (fulfillment === "walk_in") return [{ status: "completed", label: "Completed" }];
  // One trip, one visit: the crew brings full gallons and swaps your empties at the door.
  return [
    { status: "pending", label: "Order placed" },
    { status: "scheduled", label: "Scheduled" },
    { status: "out_for_delivery", label: hasRefill ? "On the way · have empties ready" : "Out for delivery" },
    { status: "delivered", label: hasRefill ? "Delivered & swapped" : "Delivered" },
    { status: "completed", label: "Completed" },
  ];
}

export const STATUS_ORDER: OrderStatus[] = [
  "pending",
  "scheduled",
  "collected",
  "refilling",
  "ready_for_pickup",
  "out_for_delivery",
  "delivered",
  "completed",
];

/** "Driver: Jun Dela Cruz · Helper: Paolo Garcia" */
export const crewText = (crew: { full_name: string; role: string }[], short = false) => {
  const name = (n: string) => (short ? n.split(" ")[0] : n);
  const d = crew.filter((c) => c.role === "driver").map((c) => name(c.full_name));
  const h = crew.filter((c) => c.role === "helper").map((c) => name(c.full_name));
  return [d.length ? `Driver: ${d.join(", ")}` : "No driver", h.length ? `Helper${h.length > 1 ? "s" : ""}: ${h.join(", ")}` : "No helper"].join(" · ");
};

export const telLink = (p: string | null) => (p ? `tel:${p}` : undefined);
export const smsLink = (p: string | null, body = "") => (p ? `sms:${p}${body ? `?body=${encodeURIComponent(body)}` : ""}` : undefined);

/** "1 gallon", "2 gallons", "1 empty", "3 empties". */
export function plural(n: number, one: string, many = one.endsWith("y") && !/[aeiou]y$/.test(one) ? one.slice(0, -1) + "ies" : one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}
