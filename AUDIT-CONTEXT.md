# AquaFresh: project brief for a code audit

You are auditing a student capstone project. Please find **bugs, security holes, and inconsistencies** (between the
frontend and backend, the code and the database schema, or the code and the rules described below). This brief
explains what the system is supposed to do, so that you can tell a bug apart from an intended design choice.

- **Repository:** https://github.com/ty202500213-collab/aquafresh (public; branch `main`)
- **What it is:** an ordering and delivery system for a water refilling station business with several branches in
  Zamboanga City, Philippines. It is a school project for a thesis defense. It runs locally on XAMPP and is **not
  deployed online**.
- **Size:** about 80 tracked files. Single developer.

## Tech stack

| Layer | Tech | Folder |
| --- | --- | --- |
| Frontend | React 19, TypeScript, Vite 8, Leaflet maps, plain CSS (no UI library) | `frontend/` |
| Backend | Plain PHP 8 (no framework), PDO, JSON API, PHP sessions | `backend/` |
| Database | MariaDB / MySQL through XAMPP | `database/` |
| Tests | Node scripts plus headless Chrome over the DevTools protocol (no test framework) | `tests/` |

The frontend uses hash routing (`/#/orders/12`). In development, Vite proxies `/api/*` to the PHP built-in server on
port 8000. Timezone: `Asia/Manila`. Currency: Philippine peso (₱).

## How to run it

1. Start MySQL in XAMPP and import `database/schema.sql`. Warning: this drops and recreates the `water_station`
   database. Existing databases are upgraded instead with the files in `database/migrations/`, applied in order.
2. Backend: `C:\xampp\php\php.exe -S 0.0.0.0:8000 -t backend/public backend/public/index.php`. Then check
   `/api/health`.
3. Frontend: `cd frontend && npm install && npm run dev`, then open http://localhost:5173.
4. Tests: `node tests/run.mjs` (suites: api, pages, flows, buttons, paging). They use a separate
   `water_station_test` database, PHP on port 8099 and Vite on port 5199. See `tests/README.md`.

Demo logins all use the password `password123`. They are seed data only, and README lists all of them.

| Role | Example login |
| --- | --- |
| Owner | owner@aquafresh.test |
| Branch manager | admin1@aquafresh.test |
| Delivery staff | driver1@aquafresh.test |
| Customer | rosa@example.test |

## Code map

```
backend/
  config/config.php        DB settings (env vars can override them), allowed CORS origins, SMS driver
  public/index.php         Router: every /api/* route is registered here with $r->add(METHOD, path, handler)
  src/http.php             json_response, input helpers, the router
  src/auth.php             sessions, require_role(), require_manager(), branch_scope_sql()
  src/db.php               PDO connection, db()
  src/domain.php           business rules: pricing, nearest branch, cutoff/dispatch, stock, status changes
  src/sms.php              SMS sending (the default driver 'log' writes to backend/storage/sms-outbox.log)
  src/routes/*.php         auth, catalog, customer, admin_orders, trips, money, manage, messages, applications
  uploads/                 GCash receipts and proof photos. Not public; served through /api/uploads/{name}
database/
  schema.sql               full schema plus sample data (27 tables)
  migrations/              01 to 08, dated
frontend/src/
  App.tsx                  checks the session, then shows Landing, Customer, Admin or Driver app
  lib/api.ts               typed API client: every request and response type the backend should match
  lib/format.ts            labels, money and date formatting, status names
  lib/hooks.ts             useResource (fetch with polling), etc.
  ui/kit.tsx               shared components (Button, Modal, Segmented, Badge, Kpi, toasts...)
  auth/ customer/ admin/ driver/   the four apps
  styles.css               all styles, mobile first (down to 320px wide)
tests/                     run.mjs plus *.test.mjs suites; lib/cdp.mjs drives Chrome
```

## Roles and permissions (intended)

- **Owner:** sees and manages every branch. Only the owner can add branches, branch managers and products, or
  change prices and fees. Has the business overview (`GET /api/admin/overview`, with a 7, 30 or 90 day period).
- **Branch manager:** sees **only their own branch** and runs it: orders, trips, remittances, inventory, staff,
  reports and cash closing. Branch scoping is done in SQL with `branch_scope_sql()`. Customers are scoped
  with `customer_scope_sql()`: those who ordered at the branch, plus one looked up by full mobile number. **Any query that skips this
  scoping is a bug worth reporting.**
- **Delivery staff:** a single role covering drivers and helpers. Who drives is chosen per trip. They see only
  their own trips, mark stops done or failed, and the trip's driver hands over the cash (remittance).
- **Customer:** signs up, keeps addresses on a map, orders, pays cash or GCash (with a receipt upload), tracks
  orders, chats per order, rates orders, and can apply for a job or delete their account (personal data is
  anonymised; sales records are kept, as the Data Privacy Act requires; a job application keeps only branch,
  position and dates, and its uploaded files are deleted).

## Business rules (intended behaviour; check that the code really enforces them)

- **Prices are computed on the server** and copied into each order. The client never sends prices.
- **Nearest branch:** a delivery order goes to the nearest *active* branch, and only if the pin is inside that
  branch's delivery radius.
- **Dispatch queue:** delivery orders wait, grouped per barangay. A batch is ready when the first of these
  happens: it reaches the minimum load (default 60 gallons), the daily cutoff passes (default 2:00 PM), or the
  oldest order has waited the maximum hours (default 4). Express orders (which pay a fee) are ready right away.
  Managers can dispatch at any time.
- **Order status paths:**
  - Delivery: Pending → Scheduled (on a trip) → Out for delivery → Delivered & swapped → Completed (paid).
  - Older two-trip orders: Empties collected → Refilling → Out for delivery → Delivered → Completed.
  - Pick-up: Pending → Refilling → Ready for pick-up → Completed. Skipping Refilling (Pending → Ready) is
    allowed on purpose, for when filled gallons are already on hand.
  - Walk-in (POS): Completed immediately.
- **One-visit swap and gallon pool:** the crew hands over filled gallons from the branch pool and collects the
  customer's empties. Each missing empty is charged the branch gallon charge (after any gallon credit). Damaged
  empties are charged a damage penalty and never go back into stock. Tables: `branch_gallons`, `gallon_movements`.
- **Stock:** stocked items (new gallons) are deducted when an order is placed and returned when it is cancelled.
  Every change is logged in `inventory_movements`.
- **Failed stop:** the order goes back to the queue (or back to Refilling if the empties were already collected),
  and the customer and the branch are notified.
- **Trips:** the vehicle is a **truck or a tricycle** (`trips.vehicle_type`, default truck; nothing else is
  allowed). The frontend suggests a capacity of 50 for a truck and 12 for a tricycle, and warns when a trip is
  over capacity. Each trip has crew (`trip_crew`) and stops (`trip_stops`) that can be reordered.
- **Remittance:** Handed over (by the driver) → Received (the manager counts it; a mismatch becomes a
  Discrepancy) → Verified. Cash-on-delivery orders paid in full become paid and completed.
- **Cash closing:** each day the manager counts the drawer (walk-in cash, counter payments and remittances), and
  the owner reviews it.
- **Audit log:** every money action and every manual inventory change writes to `audit_log`. Stock and gallon
  movements caused by orders and trips are in `inventory_movements` / `gallon_movements` with who did them.
- **GCash:** paid only through Verify GCash (customer receipt) or Record GCash payment (reference number, for
  phone orders). A GCash delivery joins the dispatch queue only once paid. `mark_paid` is for cash only.
- **SMS:** customers can opt in (`users.sms_updates`) to text updates on their orders. Forgot password uses a
  code stored in `password_resets`.
- **Login** accepts an email address or a mobile number. A customer who first ordered by phone can sign up with
  the same number, after entering a code texted to that number, and then sees those orders.
- **Login brake:** failed logins are counted in `login_attempts` (per account and address), not in the session.

## API surface

All routes are listed in `backend/public/index.php` (about 100). The groups are:
`/api/auth/*`, `/api/products`, `/api/branches`, `/api/addresses*`, `/api/orders*` (customer),
`/api/notifications*`, `/api/me/*`, `/api/admin/*` (orders, customers, trips, dispatch, remittances,
cash-closing, applications, staff, branches, products, inventory, gallons, reports, overview, feedback, audit),
`/api/driver/trips*`, and `/api/stops/{id}/done|fail`. Every route's request and response shape should match
the types in `frontend/src/lib/api.ts`.

## Database

The 27 tables are: branches, users, staff_assignments, addresses, products, branch_inventory, orders, order_items,
order_status_history, trips, trip_crew, trip_stops, remittances, order_charges, notifications, feedback,
inventory_movements, branch_gallons, gallon_movements, order_messages, audit_log, cash_closings,
staff_applications, staff_application_files, sms_messages, password_resets and login_attempts.

A fresh import of `schema.sql` should give the same tables and columns as an older database upgraded with every
migration in order. Any drift between the two is a bug.

## Known and intentional (please don't report these)

- It runs locally over HTTP without HTTPS, because it is not deployed. GPS and the camera only work on localhost.
- XAMPP's default database login (`root` with no password) is in `config.php` on purpose. Environment variables can
  override it.
- The demo accounts and the shared demo password are seed data for the defense.
- SMS uses the `log` driver by default, so no real texts are sent.
- There is no framework, ORM or test framework. That was a deliberate choice for the course.

## What to look for (in priority order)

1. **Security:** missing role checks, managers reaching another branch's data, customers reaching other customers'
   orders, addresses or uploads (IDOR), SQL injection, path traversal in `/api/uploads/{name}`, file upload
   checks, session handling, CSRF, XSS, password reset weaknesses, rate limiting on login and forgot password.
2. **Money and stock correctness:** totals, charges, remittance math, cash closing, stock and gallon counts that can
   go negative or double-count, and race conditions (two people acting on the same order or trip at once).
3. **State machine:** order, trip or stop status changes that skip steps or are allowed from the wrong state.
4. **Inconsistencies** between the frontend types and the PHP responses, between `schema.sql` and the migrations,
   between the UI wording and the actual behaviour, and between README and the code.
5. **Frontend bugs:** stale state after actions, missing loading or error states, broken layouts on phones,
   accessibility problems.
6. **Missing test coverage** for the risks above.

For each finding, please give the **file and line, what goes wrong (concrete steps to trigger it), how severe it
is (critical / high / medium / low), and a suggested fix.** Mark anything you are unsure about as "needs
checking" instead of guessing.
