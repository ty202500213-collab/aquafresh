// Typed client for the PHP API. All calls send the session cookie.

/** Staff roles. "Driver" / "Helper" is chosen per trip (CrewMember.role on a trip), not per person. */
export type Role = "owner" | "branch_manager" | "delivery_staff" | "customer";

export interface Assignment {
  id?: number;
  branch_id: number | null;
  branch_name: string;
  role: Role;
  is_active?: boolean;
}

export interface PersonName {
  first_name: string;
  middle_name: string | null;
  last_name: string;
  suffix: string | null;
  /** Set when an old full name was split by guesswork and should be checked. */
  name_needs_review?: boolean;
}

/** Name as typed in forms (blank middle name / suffix = none). */
export interface NameInput {
  first_name: string;
  middle_name: string;
  last_name: string;
  suffix: string;
}

export const NAME_SUFFIXES = ["Jr.", "Sr.", "II", "III", "IV", "V"] as const;

export const nameInput = (n?: Partial<PersonName> | null): NameInput => ({
  first_name: n?.first_name ?? "",
  middle_name: n?.middle_name ?? "",
  last_name: n?.last_name ?? "",
  suffix: n?.suffix ?? "",
});

/** Server-side paging info returned with every paged list. */
export interface PageMeta {
  total: number;
  page: number;
  page_size: number;
  pages: number;
}
export type Paged<K extends string, T> = PageMeta & { [P in K]: T[] };

export interface User extends PersonName {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  sms_updates?: boolean;
  role: Role;
  assignments: Assignment[];
}

export interface Product {
  id: number;
  name: string;
  description: string | null;
  price: number;
  delivery_fee_per_unit: number;
  needs_empty_return: boolean;
  tracks_stock: boolean;
  sort_order: number;
  is_active: boolean;
  stock_by_branch?: Record<string, number> | null;
}

export interface Branch {
  id: number;
  name: string;
  street_address: string;
  barangay: string;
  city: string;
  province: string;
  address: string;
  lat: number;
  lng: number;
  contact_number: string;
  gcash_name: string | null;
  gcash_number: string | null;
  delivery_radius_km: number;
  order_cutoff_time: string;
  first_trip_time: string;
  open_time: string;
  close_time: string;
  /** Truck leaves for an area when this many gallons are queued... */
  dispatch_min_gallons: number;
  /** ...or at this time of day... */
  dispatch_cutoff_time: string;
  /** ...or when the oldest order has waited this long (0 = no limit). */
  dispatch_max_wait_hours: number;
  express_fee: number;
  damage_penalty: number;
  /** Charged per gallon kept without returning an empty (0 = not charged). */
  gallon_charge: number;
  is_active: boolean;
  team?: { branch_manager: number; delivery_staff: number };
}

export interface Address {
  id: number;
  label: "home" | "office" | "other";
  recipient_name: string;
  contact_number: string;
  alt_contact_number: string | null;
  province: string;
  city: string;
  barangay: string;
  street_house: string;
  landmark: string | null;
  delivery_notes: string | null;
  lat: number;
  lng: number;
  is_default: boolean;
  full_address: string;
  nearest_branch: { id: number; name: string; distance_km: number; in_range: boolean } | null;
}

export type AddressInput = Omit<Address, "id" | "is_default" | "full_address" | "nearest_branch"> & {
  is_default?: boolean;
};

export type OrderStatus =
  | "pending"
  | "scheduled"
  | "collected"
  | "refilling"
  | "ready_for_pickup"
  | "out_for_delivery"
  | "delivered"
  | "completed"
  | "cancelled";

export type PaymentMethod = "cash" | "cod" | "gcash";
export type PaymentStatus = "unpaid" | "for_verification" | "paid";
export type Fulfillment = "delivery" | "pickup" | "walk_in";

export interface OrderSummary {
  id: number;
  order_no: string;
  branch_id: number;
  branch_name: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  source: "online" | "phone" | "walk_in";
  fulfillment: Fulfillment;
  is_express: boolean;
  status: OrderStatus;
  status_label: string;
  preferred_date: string;
  distance_km: number | null;
  total: number;
  express_fee: number;
  /** Added at the door: unreturned and damaged gallons. Included in total. */
  charges_total: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  items_text: string | null;
  gallons: number | null;
  created_at: string;
  rating?: number | null;
  unread_messages?: number;
}

export interface OrderItem {
  product_id: number;
  product_name: string;
  qty: number;
  unit_price: number;
  delivery_fee_per_unit: number;
  needs_empty_return: boolean;
  line_total: number;
}

export interface OrderStop {
  id: number;
  trip_id: number;
  trip_label: string;
  trip_status: TripStatus;
  stop_type: StopType;
  qty: number;
  empties_expected: number;
  status: "pending" | "done" | "failed";
  failed_reason: FailReason | null;
  notes: string | null;
  cash_collected: number;
  empties_collected: number;
  empties_damaged: number;
  damage_reason: DamageReason | null;
  damage_photo_url: string | null;
  proof_photo_url: string | null;
  done_at: string | null;
}

export type DamageReason = "cracked" | "leaking" | "contaminated" | "other";

export interface OrderCharge {
  kind: "gallon_shortfall" | "damage_penalty";
  label: string;
  qty: number;
  unit_amount: number;
  amount: number;
  note: string | null;
  created_at: string;
}

/** Estimated delivery for an order still waiting (customer tracking). */
export interface OrderEta {
  status: "queued" | "ready" | "trip" | "on_the_way";
  leaves_by: string | null;
  text: string;
  batch_gallons?: number;
  min_gallons?: number;
}

export interface OrderDetail extends OrderSummary {
  branch: {
    id: number;
    name: string;
    contact_number: string;
    gcash_name: string | null;
    gcash_number: string | null;
    lat: number;
    lng: number;
  };
  customer: { id: number; full_name: string; phone: string | null; email: string | null; gallons_owed: number } | null;
  address: Omit<Address, "nearest_branch"> | null;
  subtotal: number;
  delivery_fee: number;
  charges: OrderCharge[];
  eta: OrderEta | null;
  gcash_ref_no: string | null;
  gcash_screenshot_url: string | null;
  verified_by: string | null;
  cancel_reason: string | null;
  notes: string | null;
  created_by: string | null;
  completed_at: string | null;
  items: OrderItem[];
  history: { status: string; label: string; note: string | null; by: string | null; at: string }[];
  stops: OrderStop[];
  feedback: { rating: number; comment: string | null; created_at: string } | null;
  next_statuses?: OrderStatus[];
  can_cancel?: boolean;
  change?: number | null;
  unread_messages?: number;
}

export interface QuoteLine {
  product_id: number;
  product_name: string;
  qty: number;
  unit_price: number;
  delivery_fee_per_unit: number;
  needs_empty_return: boolean;
  line_total: number;
}

export interface Quote {
  fulfillment: "delivery" | "pickup";
  branch: Branch;
  distance_km: number | null;
  lines: QuoteLine[];
  subtotal: number;
  delivery_fee: number;
  express: boolean;
  express_fee: number;
  total: number;
  gallons: number;
  preferred_date: string;
  schedule_note: string;
  eta: { leaves_by: string; ready: boolean; batch_gallons: number; min_gallons: number; area: string } | null;
}

export interface CartItem {
  product_id: number;
  qty: number;
}

export interface Notification {
  id: number;
  order_id: number | null;
  trip_id: number | null;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export type TripStatus = "planned" | "on_the_way" | "completed" | "cancelled";
export type StopType = "collect_empty" | "deliver_full";
export type FailReason = "not_home" | "wrong_address" | "refused" | "other";

export interface CrewMember {
  id: number;
  full_name: string;
  /** On a trip: the job on that trip. In the crew picker: always "delivery_staff". */
  role: "driver" | "helper" | "delivery_staff";
  phone: string | null;
  /** Anyone on the Delivery Staff with a login can drive a trip. */
  has_login?: boolean;
  on_trip?: boolean;
  trips_driven?: number;
}

export type RemitStatus = "pending" | "received" | "verified" | "discrepancy";

export interface RemittanceInfo {
  status: RemitStatus;
  status_label: string;
  expected_amount: number;
  submitted_amount: number | null;
  submitted_by: string | null;
  submitted_at: string | null;
  submit_notes: string | null;
  received_amount: number | null;
  difference: number | null;
  received_by: string | null;
  received_by_id?: number | null;
  received_at: string | null;
  notes: string | null;
  verified_by: string | null;
  verified_at: string | null;
  verify_notes: string | null;
}

export interface TripSummary {
  id: number;
  branch_id: number;
  branch_name: string | null;
  trip_date: string;
  trip_no: number;
  label: string;
  departure_time: string | null;
  trip_type: "collection" | "delivery" | "mixed";
  vehicle_type: VehicleType;
  truck_name: string;
  gallons_capacity: number;
  status: TripStatus;
  started_at: string | null;
  ended_at: string | null;
  driver: { id: number; full_name: string; phone: string | null } | null;
  crew: CrewMember[];
  stops_count: number;
  stops_done: number;
  stops_failed: number;
  load_qty: number;
  /** Empty gallons the crew should bring back from the swaps. */
  empties_qty: number;
  deliver_qty: number;
  over_capacity: boolean;
  /** Filled gallons this trip takes from the branch's shared stock. */
  pool_qty: number;
  cash_collected: number;
  remittance: RemittanceInfo | null;
}

export interface TripStop {
  id: number;
  stop_no: number;
  stop_type: StopType;
  qty: number;
  empties_expected: number;
  status: "pending" | "done" | "failed";
  failed_reason: FailReason | null;
  notes: string | null;
  cash_collected: number;
  empties_collected: number;
  empties_damaged: number;
  damage_reason: DamageReason | null;
  damage_photo_url: string | null;
  /** Charges added at this stop (unreturned / damaged gallons). */
  charges: number;
  proof_photo_url: string | null;
  done_at: string | null;
  amount_due: number;
  /** Gallons the customer already holds without returning an empty (null for walk-ins). */
  customer_gallons_owed: number | null;
  unread_messages: number;
  order: {
    id: number;
    order_no: string;
    status: OrderStatus;
    status_label: string;
    total: number;
    charges_total: number;
    is_express: boolean;
    payment_method: PaymentMethod;
    payment_status: PaymentStatus;
    items_text: string | null;
    notes: string | null;
  };
  customer_name: string | null;
  phone: string | null;
  alt_phone: string | null;
  address: string;
  landmark: string | null;
  delivery_notes: string | null;
  lat: number | null;
  lng: number | null;
}

export interface TripDetail extends TripSummary {
  gallon_stock: GallonStock;
  fees: { gallon_charge: number; damage_penalty: number };
  branch: { name: string; lat: number; lng: number; address: string };
  stops: TripStop[];
}

export interface TripCandidate extends OrderSummary {
  stop_type: StopType;
  qty: number;
  empties_expected: number;
  address: string;
  area: string | null;
  lat: number | null;
  lng: number | null;
}

export interface StaffMember extends PersonName {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  has_login: boolean;
  last_login_at: string | null;
  assignments: Assignment[];
}

export interface Customer extends Partial<PersonName> {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  has_login?: boolean;
  gallons_owed?: number;
  orders_count?: number;
  total_spent?: number;
  last_order_at?: string | null;
  created_at: string;
}

export interface InventoryItem {
  branch_id: number;
  branch_name: string;
  product_id: number;
  product_name: string;
  stock_qty: number;
  low_stock_level: number;
  is_low: boolean;
  sold_7d: number;
  updated_at: string;
}

/** Shared refill containers at a branch. */
export interface GallonStock {
  filled: number;
  empty: number;
  damaged: number;
  updated_at: string;
}

export interface GallonPool extends GallonStock {
  branch_id: number;
  branch_name: string;
  /** Loaded on trucks that are still on the road. */
  on_trucks: number;
  /** Station gallons customers hold without having returned or paid for them. */
  with_customers: number;
  /** Filled gallons that planned (not yet started) trips will need. */
  needed_for_planned_trips: number;
}

export interface GallonMovement {
  id: number;
  branch_name: string;
  kind: "load" | "swap" | "return_full" | "refill" | "add_new" | "damaged" | "dispose" | "correction";
  kind_label: string;
  filled_change: number;
  empty_change: number;
  damaged_change: number;
  owed_change: number;
  order_id: number | null;
  order_no: string | null;
  trip_id: number | null;
  trip_label: string | null;
  note: string | null;
  by: string | null;
  created_at: string;
}

export type GallonAction = "refill" | "add_new" | "damaged" | "dispose" | "correction";

export interface InventoryMovement {
  id: number;
  branch_name: string;
  product_name: string;
  change_qty: number;
  reason: string;
  order_no: string | null;
  order_id: number | null;
  note: string | null;
  by: string | null;
  created_at: string;
}

export type VehicleType = "truck" | "tricycle";

export interface OverviewBranch {
  id: number;
  name: string;
  is_active: boolean;
  sales: number;
  orders: number;
  prev_sales: number;
  prev_orders: number;
  stops_done: number;
  stops_failed: number;
  success_rate: number | null;
  gallons_delivered: number;
  rating_avg: number | null;
  rating_count: number;
  pending: number;
  to_verify: number;
  remittances_to_verify: number;
  gallons: { filled: number; empty: number; damaged: number };
  daily: number[];
}

export interface Overview {
  days: 7 | 30 | 90;
  from: string;
  to: string;
  prev_from: string;
  prev_to: string;
  dates: string[];
  customers: { new: number; active: number };
  branches: OverviewBranch[];
}

export interface Dashboard {
  kpi: {
    orders_today: number;
    sales_today: number;
    sales_yesterday: number;
    pending: number;
    pending_delivery: number;
    to_verify: number;
    in_progress: number;
    gallons_delivered_today: number;
    unremitted_trips: number;
    remittances_to_verify: number;
    dispatch_ready: number;
    applications_pending: number;
  };
  low_stock: { product_name: string; branch_name: string; stock_qty: number; low_stock_level: number }[];
  today_trips: TripSummary[];
  recent_orders: OrderSummary[];
  sales_7d: { date: string; sales: number; orders: number }[];
}

export interface Report {
  from: string;
  to: string;
  totals: {
    orders: number;
    sales: number;
    delivery_fees: number;
    collected: number;
    customers: number;
    avg_order: number;
    cancelled: number;
  };
  daily: { date: string; orders: number; sales: number }[];
  by_product: { key: string; qty: number; sales: number }[];
  by_source: { key: string; orders: number; sales: number }[];
  by_payment: { key: string; orders: number; sales: number }[];
  by_branch: { key: string; orders: number; sales: number }[];
  delivery: {
    stops_done: number;
    stops_failed: number;
    success_rate: number | null;
    gallons_delivered: number;
    empties_collected: number;
    fail_reasons: { key: FailReason; count: number }[];
  };
  remittance: {
    trips: number; expected: number; received: number; difference: number; short_trips: number;
    open_discrepancies: number; verified: number;
  };
  charges: { key: string; label: string; qty: number; amount: number }[];
  express: { orders: number; fees: number };
  rating: { count: number; average: number };
  top_customers: { full_name: string; phone: string | null; orders: number; sales: number }[];
}

export interface ChatMessage {
  id: number;
  body: string;
  side: "customer" | "station";
  sender_name: string;
  sender_role: Role;
  mine: boolean;
  created_at: string;
}

export interface ChatThread {
  order: { id: number; order_no: string; status: OrderStatus };
  peer: { name: string; phone: string | null } | null;
  can_send: boolean;
  messages: ChatMessage[];
}

export interface Remittance extends RemittanceInfo {
  trip_id: number;
  trip_label: string;
  branch_name: string;
  driver_name: string | null;
}

export interface DispatchGroup {
  key: string;
  area: string;
  barangay: string | null;
  gallons: number;
  express: number;
  oldest_at: string;
  orders: (OrderSummary & { address: string; lat: number | null; lng: number | null })[];
  min_gallons: number;
  deadline: string;
  deadline_reason: "cutoff" | "max_wait";
  ready: boolean;
  ready_reason: "express" | "full" | "cutoff" | "max_wait" | null;
}

export interface AuditEntry {
  id: number;
  branch_name: string | null;
  by: string | null;
  action: string;
  action_label: string;
  entity: string | null;
  entity_id: number | null;
  amount: number | null;
  payment_method: string | null;
  details: string | null;
  created_at: string;
}

export interface ClosingSummary {
  date: string;
  walkin_cash: number;
  counter_cash: number;
  remittances: number;
  expected_cash: number;
  gcash: number;
  collected_at_door: number;
  unremitted_cash: number;
  open_discrepancies: number;
  lines: AuditEntry[];
}

export interface CashClosing {
  id: number;
  branch_id: number;
  branch_name: string | null;
  closing_date: string;
  expected_cash: number;
  counted_cash: number;
  difference: number;
  gcash_total: number;
  unremitted_cash: number;
  notes: string | null;
  closed_by: string | null;
  closed_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
}

export type Position = "delivery_staff" | "branch_manager";

export interface JobApplication {
  id: number;
  user_id: number;
  applicant_name: string | null;
  branch_id: number;
  branch_name: string | null;
  position: Position;
  position_label: string;
  contact_phone: string;
  contact_email: string | null;
  home_address: string;
  experience: string | null;
  status: "pending" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  files?: { label: string; url: string; is_pdf: boolean }[];
  open_orders?: number;
}

export interface Feedback {
  order_id: number;
  order_no: string;
  branch_name: string;
  customer_name: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;
  constructor(status: number, message: string, fields?: Record<string, string> | null) {
    super(message);
    this.status = status;
    this.fields = fields ?? {};
  }
}

/** Called when any request comes back 401 (session expired). */
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  const isForm = body instanceof FormData;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "include",
      headers: body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your internet connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.fields);
  }
  return data as T;
}

const get = <T>(path: string) => request<T>("GET", path);
const post = <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {});
const put = <T>(path: string, body: unknown) => request<T>("PUT", path, body);
const del = <T>(path: string) => request<T>("DELETE", path);

export const qs = (params: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

type O = { order: OrderDetail };
type T = { trip: TripDetail };
type Params = Record<string, string | number | null | undefined>;
type GallonData = { pools: GallonPool[]; movements: GallonMovement[]; movements_page: PageMeta };

export const api = {
  // auth & account
  me: () => get<{ user: User | null }>("/auth/me"),
  login: (login: string, password: string) => post<{ user: User }>("/auth/login", { login, password }),
  // Signing up with a number that already has phone orders: the first call texts a code to it
  // ({ needs_code }), the second call sends the code back and creates the login ({ user }).
  register: (data: NameInput & { email: string; phone: string; password: string; privacy_consent: boolean; code?: string }) =>
    post<{ user?: User; needs_code?: boolean; message?: string }>("/auth/register", data),
  logout: () => post<{ ok: true }>("/auth/logout"),
  updateProfile: (data: NameInput & { email: string; phone: string }) => put<{ user: User }>("/auth/profile", data),
  changePassword: (current_password: string, new_password: string) =>
    put<{ ok: true }>("/auth/password", { current_password, new_password }),
  deleteAccount: (password: string) => post<{ ok: true }>("/auth/delete-account", { password }),
  forgotPassword: (login: string) => post<{ ok: true }>("/auth/forgot", { login }),
  resetPassword: (login: string, code: string, new_password: string) => post<{ ok: true }>("/auth/reset", { login, code, new_password }),
  setSmsUpdates: (enabled: boolean) => put<{ user: User }>("/auth/sms-updates", { enabled }),

  // catalogue
  products: () => get<{ products: Product[] }>("/products"),
  branches: () => get<{ branches: Branch[] }>("/branches"),

  // customer
  addresses: () => get<{ addresses: Address[] }>("/addresses"),
  createAddress: (a: AddressInput) => post<{ id: number; addresses: Address[] }>("/addresses", a),
  updateAddress: (id: number, a: AddressInput) => put<{ addresses: Address[] }>(`/addresses/${id}`, a),
  deleteAddress: (id: number) => del<{ addresses: Address[] }>(`/addresses/${id}`),
  defaultAddress: (id: number) => post<{ addresses: Address[] }>(`/addresses/${id}/default`),
  quote: (body: { fulfillment: string; address_id?: number | null; branch_id?: number | null; items: CartItem[]; express?: boolean }) =>
    post<{ quote: Quote }>("/orders/quote", body),
  placeOrder: (body: {
    fulfillment: string;
    address_id?: number | null;
    branch_id?: number | null;
    items: CartItem[];
    payment_method: "cod" | "gcash";
    express?: boolean;
    notes?: string;
  }) => post<O>("/orders", body),
  myOrders: (params: Params = {}) => get<Paged<"orders", OrderSummary>>(`/orders${qs(params)}`),
  order: (id: number) => get<O>(`/orders/${id}`),
  cancelOrder: (id: number, reason: string) => post<O>(`/orders/${id}/cancel`, { reason }),
  gcashProof: (id: number, form: FormData) => post<O>(`/orders/${id}/gcash`, form),
  feedback: (id: number, rating: number, comment: string) => post<O>(`/orders/${id}/feedback`, { rating, comment }),
  mySummary: () =>
    get<{ summary: { active_orders: number; completed_orders: number; gallons_received: number; gallons_owed: number } }>("/me/summary"),
  myApplications: () => get<{ applications: JobApplication[] }>("/me/applications"),
  apply: (form: FormData) => post<{ application: JobApplication }>("/me/applications", form),

  // notifications
  notifications: () => get<{ unread: number; notifications: Notification[] }>("/notifications"),
  notificationCount: () => get<{ unread: number; logged_in: boolean }>("/notifications/count"),
  readNotifications: (id?: number) => post<{ ok: true }>("/notifications/read", id ? { id } : {}),

  // admin
  dashboard: (branchId?: number | null) => get<Dashboard>(`/admin/dashboard${qs({ branch_id: branchId })}`),
  adminOrders: (params: Params) => get<Paged<"orders", OrderSummary> & { sum_total: number }>(`/admin/orders${qs(params)}`),
  adminOrder: (id: number) => get<O>(`/admin/orders/${id}`),
  adminQuote: (body: unknown) => post<{ quote: Quote }>("/admin/orders/quote", body),
  adminCreateOrder: (body: unknown) => post<O>("/admin/orders", body),
  adminOrderStatus: (id: number, status: OrderStatus, note?: string) =>
    post<O>(`/admin/orders/${id}/status`, { status, note }),
  // gcash_ref_no: for "verify" on a GCash order with no receipt from the customer (e.g. a phone order).
  adminOrderPayment: (id: number, action: "verify" | "reject" | "mark_paid", gcashRefNo?: string) =>
    post<O>(`/admin/orders/${id}/payment`, { action, gcash_ref_no: gcashRefNo }),
  adminCancelOrder: (id: number, reason: string) => post<O>(`/admin/orders/${id}/cancel`, { reason }),
  customers: (q: string, needsReview = false, paging: { page?: number; page_size?: number } = {}) =>
    get<Paged<"customers", Customer>>(`/admin/customers${qs({ q, needs_review: needsReview ? 1 : undefined, ...paging })}`),
  customer: (id: number) =>
    get<{ customer: Customer; addresses: Address[]; orders: OrderSummary[] }>(`/admin/customers/${id}`),
  customerName: (id: number, name: NameInput) =>
    put<{ customer: Customer; addresses: Address[]; orders: OrderSummary[] }>(`/admin/customers/${id}/name`, name),
  createCustomer: (name: NameInput, phone: string) =>
    post<{ customer: Customer; addresses: Address[]; orders: OrderSummary[] }>("/admin/customers", { ...name, phone }),
  createCustomerAddress: (id: number, a: AddressInput) =>
    post<{ id: number; addresses: Address[] }>(`/admin/customers/${id}/addresses`, a),

  trips: (params: Record<string, string | number | null | undefined>) =>
    get<{ trips: TripSummary[] }>(`/admin/trips${qs(params)}`),
  trip: (id: number) => get<T>(`/admin/trips/${id}`),
  tripCandidates: (branchId: number) => get<{ orders: TripCandidate[]; gallon_stock: GallonStock }>(`/admin/trip-candidates${qs({ branch_id: branchId })}`),
  crew: (branchId: number) => get<{ crew: CrewMember[] }>(`/admin/crew${qs({ branch_id: branchId })}`),
  createTrip: (body: unknown) => post<T>("/admin/trips", body),
  updateTrip: (id: number, body: unknown) => put<T>(`/admin/trips/${id}`, body),
  addStops: (id: number, order_ids: number[]) => post<T>(`/admin/trips/${id}/stops`, { order_ids }),
  removeStop: (id: number, stopId: number) => del<T>(`/admin/trips/${id}/stops/${stopId}`),
  reorderStops: (id: number, stop_ids: number[]) => post<T>(`/admin/trips/${id}/reorder`, { stop_ids }),
  startTrip: (id: number, start_early = false) => post<T>(`/admin/trips/${id}/start`, { start_early }),
  finishTrip: (id: number) => post<T>(`/admin/trips/${id}/finish`),
  cancelTrip: (id: number) => post<T>(`/admin/trips/${id}/cancel`),
  remit: (id: number, received_amount: number, notes: string) =>
    post<T>(`/admin/trips/${id}/remittance`, { received_amount, notes }),
  verifyRemit: (id: number, notes: string) => post<T>(`/admin/trips/${id}/remittance/verify`, { notes }),
  remittances: (params: Params) => get<Paged<"remittances", Remittance>>(`/admin/remittances${qs(params)}`),
  dispatch: (branchId?: number | null) =>
    get<{ now: string; branches: { branch: Branch; groups: DispatchGroup[] }[] }>(`/admin/dispatch${qs({ branch_id: branchId })}`),

  audit: (params: Params) => get<Paged<"entries", AuditEntry>>(`/admin/audit${qs(params)}`),
  cashClosing: (branchId: number, date: string) =>
    get<{ branch: Branch; summary: ClosingSummary; closing: CashClosing | null }>(`/admin/cash-closing${qs({ branch_id: branchId, date })}`),
  closeDay: (body: { branch_id: number; date: string; counted_cash: number; notes?: string }) =>
    post<{ branch: Branch; summary: ClosingSummary; closing: CashClosing | null }>("/admin/cash-closing", body),
  closings: (params: Params) => get<Paged<"closings", CashClosing>>(`/admin/cash-closings${qs(params)}`),
  reviewClosing: (id: number, notes: string) => post<{ closing: CashClosing }>(`/admin/cash-closings/${id}/review`, { notes }),

  applications: (params: Params) => get<Paged<"applications", JobApplication>>(`/admin/applications${qs(params)}`),
  application: (id: number) => get<{ application: JobApplication }>(`/admin/applications/${id}`),
  approveApplication: (id: number, body: { branch_id?: number; role?: Position; notes?: string }) =>
    post<{ application: JobApplication }>(`/admin/applications/${id}/approve`, body),
  rejectApplication: (id: number, notes: string) => post<{ application: JobApplication }>(`/admin/applications/${id}/reject`, { notes }),

  staff: (branchId?: number | null) => get<{ staff: StaffMember[] }>(`/admin/staff${qs({ branch_id: branchId })}`),
  createStaff: (body: unknown) => post<{ staff: StaffMember[] }>("/admin/staff", body),
  updateStaff: (id: number, body: unknown) => put<{ staff: StaffMember[] }>(`/admin/staff/${id}`, body),
  adminBranches: () => get<{ branches: Branch[] }>("/admin/branches"),
  createBranch: (body: unknown) => post<{ branches: Branch[] }>("/admin/branches", body),
  updateBranch: (id: number, body: unknown) => put<{ branches: Branch[] }>(`/admin/branches/${id}`, body),
  adminProducts: () => get<{ products: Product[] }>("/admin/products"),
  createProduct: (body: unknown) => post<{ products: Product[] }>("/admin/products", body),
  updateProduct: (id: number, body: unknown) => put<{ products: Product[] }>(`/admin/products/${id}`, body),
  inventory: (branchId?: number | null) =>
    get<{ items: InventoryItem[]; movements: InventoryMovement[] }>(`/admin/inventory${qs({ branch_id: branchId })}`),
  adjustInventory: (body: unknown) =>
    post<{ items: InventoryItem[]; movements: InventoryMovement[] }>("/admin/inventory/adjust", body),
  inventorySettings: (body: unknown) =>
    post<{ items: InventoryItem[]; movements: InventoryMovement[] }>("/admin/inventory/settings", body),
  gallons: (params: Params) => get<GallonData>(`/admin/gallons${qs(params)}`),
  adjustGallons: (body: { branch_id: number; action: GallonAction; qty?: number; from?: "filled" | "empty"; filled?: number; empty?: number; damaged?: number; note?: string }) =>
    post<GallonData>("/admin/gallons/adjust", body),
  reports: (params: Params) => get<Report>(`/admin/reports${qs(params)}`),
  overview: (days: number) => get<Overview>(`/admin/overview${qs({ days })}`),
  reportsExportUrl: (params: Params) => `/api/admin/reports/export${qs(params)}`,
  feedbackList: (params: Params) => get<Paged<"feedback", Feedback> & { average: number }>(`/admin/feedback${qs(params)}`),

  // chat
  messages: (orderId: number, after = 0) => get<ChatThread>(`/orders/${orderId}/messages${qs({ after: after || undefined })}`),
  sendMessage: (orderId: number, body: string) => post<{ message: ChatMessage }>(`/orders/${orderId}/messages`, { body }),

  // driver
  driverTrips: () => get<{ trips: TripSummary[] }>("/driver/trips"),
  driverTrip: (id: number) => get<T>(`/driver/trips/${id}`),
  driverStart: (id: number, start_early = false) => post<T>(`/driver/trips/${id}/start`, { start_early }),
  driverReportFilled: (id: number, filled: number) => post<T>(`/driver/trips/${id}/filled`, { filled }),
  driverFinish: (id: number) => post<T>(`/driver/trips/${id}/finish`),
  driverRemit: (id: number, amount: number, notes: string) => post<T>(`/driver/trips/${id}/remittance`, { amount, notes }),
  stopDone: (id: number, form: FormData) => post<T>(`/stops/${id}/done`, form),
  stopFail: (id: number, reason: FailReason, notes: string) => post<T>(`/stops/${id}/fail`, { reason, notes }),
};
