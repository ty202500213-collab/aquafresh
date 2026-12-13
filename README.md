# AquaFresh — Water Refilling Station Ordering & Delivery System

Multi-branch ordering and delivery system with three apps in one site:

- **Customer website** — public home page, sign-up, saved addresses on a map, ordering (delivery or pick-up),
  cash or GCash (with receipt upload), live order tracking, ratings, notifications.
- **Admin panel** (Owner / Branch Manager) — dashboard, order queue, phone orders, walk-in POS,
  GCash verification, trip builder with crew and capacity warnings, route map, remittances, inventory,
  customers, staff, branches, products and prices, reports with CSV export, customer feedback.
- **Driver / crew app** — today's trips, next stop with Call / Text / Google Maps, mark stops done
  (cash, empties, proof photo) or failed (reason), finish trip.

Works on phones (from 320px wide), tablets and desktops. It can be installed to the home screen.

| Layer    | Tech                                        | Folder      |
| -------- | ------------------------------------------- | ----------- |
| Frontend | React 19 + TypeScript + Vite, Leaflet maps, vanilla CSS | `frontend/` |
| Backend  | PHP 8 (plain PHP, PDO, JSON API, sessions)  | `backend/`  |
| Database | MySQL / MariaDB (XAMPP), MySQL Workbench    | `database/` |

```
SoloProjexxts/
├─ database/schema.sql          27 tables + sample data (import this first)
├─ backend/
│  ├─ config/config.php         DB host/user/password (or env vars DB_HOST, DB_NAME, …)
│  ├─ public/index.php          API router (every /api/* request)
│  ├─ src/domain.php            business rules: pricing, nearest branch, cutoff, stock, statuses
│  ├─ src/routes/*.php          auth, catalog, customer, admin_orders, trips, manage
│  └─ uploads/                  GCash receipts + proof photos (created automatically, not public)
└─ frontend/src/
   ├─ App.tsx                   session check → Landing / Customer / Admin / Driver app
   ├─ lib/                      api client + types, hash router, formatters, hooks
   ├─ ui/                       icons, UI kit (buttons, modals, toasts…), Leaflet maps
   ├─ auth/  customer/  admin/  driver/
   └─ styles.css                all styles (mobile-first)
```

## 1. Database

1. Open the **XAMPP Control Panel** and start **MySQL**.
2. In MySQL Workbench connect to `127.0.0.1:3306`, user `root`, no password.
3. **File → Open SQL Script…** → `database/schema.sql` → run it (⚡).

⚠️ Running the script **drops and recreates** the `water_station` database, which **deletes all your
data**. Only run it for a first-time setup or to start over with sample data. To update a database
that already holds your data, run the files in `database/migrations/` instead (see
[Database changes](#database-changes-migrations) below).

## 2. Backend (PHP API)

From the project folder:

```bash
C:\xampp\php\php.exe -S 0.0.0.0:8000 -t backend/public backend/public/index.php
```

Check it: <http://localhost:8000/api/health> should return `{"ok":true,...}`.

## 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. Vite forwards `/api/*` to the PHP server on port 8000.

**Test on your phone:** connect the phone to the same Wi-Fi, then open `http://<your-PC-IP>:5173`.
To find the IP, run `ipconfig` and use the IPv4 address. Windows Firewall may ask you to allow Node.js
the first time. Note that "Use my location" and the phone camera need HTTPS or localhost. On plain
HTTP over Wi-Fi, tap the map to place the pin instead.

## Demo accounts

All sample accounts use the password **`password123`**. Change them before real use.

| Role            | Login                   |
| --------------- | ----------------------- |
| Owner (all branches) | owner@aquafresh.test |
| Branch Manager  | admin1@aquafresh.test (Main · Bunguiao), admin2@aquafresh.test (Manicahan) — also cashier1 / cashier2 (former cashiers) |
| Delivery Staff  | driver1@aquafresh.test (Main · Bunguiao), driver2@aquafresh.test (Manicahan) |
| Delivery Staff (no login, helps only) | Paolo Garcia (Main · Bunguiao), Ramil Santos (Manicahan) |
| Customer        | rosa@example.test & ben@example.test (Bunguiao), carla@example.test (Manicahan) |

You can log in with an email **or** a mobile number. New sign-ups become customers. A customer who
first ordered by phone can sign up with the same number to see those orders: we text a 6-digit code to
that number first, so only the person holding the phone can take over the account.

Branches: **Main** at Zone 1, Bunguiao and **Manicahan**, both in Zamboanga City. Fine-tune the pins in **Admin → Branches**.

## How an order flows

| Fulfillment | Status path |
| --- | --- |
| Delivery (one visit) | Pending (in the dispatch queue) → Scheduled (on a trip) → Out for delivery → Delivered & swapped → Completed (paid / cash received) |
| Older two-trip orders | Empties collected → Refilling → Out for delivery → Delivered → Completed (still finish normally) |
| Pick-up | Pending → Refilling → Ready for pick-up → Completed (Refilling can be skipped when filled gallons are already on hand) |
| Walk-in (POS) | Completed immediately |

Rules enforced by the server:

- **Nearest branch / delivery radius:** a delivery order goes to the nearest active branch, and only
  if the pin is inside that branch's radius.
- **Dispatch queue:** delivery orders wait per barangay. A batch is ready when it reaches the truck
  minimum (default 60 gallons), at the daily dispatch cutoff (default 2:00 PM), or when the oldest
  order has waited the maximum hours (default 4) — whichever comes first. Express orders (fee) are
  ready at once. Managers can force a dispatch anytime. Customers see the estimate for their batch.
  A GCash delivery joins the queue only once the branch has verified the payment.
- **One-visit swap & gallon pool:** the crew hands over filled gallons from the branch pool and takes
  the customer's empties. Each empty the customer can't hand over is charged the branch's gallon
  charge (after any gallon credit); damaged empties (cracked, leaking, dirty) are charged the damage
  penalty and never go back into stock. Fees are set by the owner in Admin → Branches.
- **Prices** are computed server-side and copied into each order.
- **Stock** of stocked items (new gallons) is deducted when an order is placed and returned when it is
  cancelled. Every change is logged in `inventory_movements`.
- **Failed stops** send the order back to the queue (or back to "Refilling" if the empties were
  already collected) and notify the customer and the branch.
- **Remittance:** Handed over (the trip's driver submits the cash) → Received (the manager counts it;
  a mismatch becomes a Discrepancy) → Verified. COD orders paid in full become paid and completed.
- **GCash:** a GCash payment becomes paid only through **Verify GCash** (after checking the receipt), or
  **Record GCash payment** with the reference number when the customer had no way to upload one (a phone
  order). It can never be marked paid as cash.
- **Audit log & cash closing:** every money action and every manual inventory change (stock and gallon
  adjustments) is in the audit log. Stock and gallon movements caused by orders and trips are logged
  with who did them in `inventory_movements` and `gallon_movements`. Each day the manager
  counts the drawer (walk-in cash + counter payments + remittances) and the owner reviews it.
- **Permissions:** owners see every branch. Branch managers see only their own branch and run it (orders, trips,
  remittances, inventory, staff, reports). A manager sees the customers who ordered at their branch, plus a
  customer they look up by the full mobile number (to take a phone order). Order photos and GCash
  receipts follow the same rules as the order. Only the owner can add branch managers, branches, products or change fees.
- **Login brake:** 8 wrong passwords for an account from one address in 5 minutes (or 30 from anywhere in
  15 minutes) pause logins for it. It is kept in the database, so a new session does not reset it.
- **Delivery Staff:** one role for drivers and helpers. Who drives and who helps is picked per trip;
  the trip's driver hands over its cash. Anyone with a login can drive.
- **Job applications:** customers can apply from their account. Approving one gives the same account a
  staff role, so their login and order history stay.
- **Data Privacy Act:** sign-up requires consent, and customers can delete their account. Their
  personal data is anonymised, while sales records are kept. A job application they sent keeps only the
  branch, position and dates: its contact details are blanked and its uploaded ID and clearance files are deleted.

## Building for production (XAMPP / Apache)

```bash
cd frontend && npm run build      # outputs frontend/dist
```

1. Copy `frontend/dist/*` to a folder such as `C:\xampp\htdocs\aquafresh\`.
2. Make `/api` on the same host reach `backend/public`. For example, add this to `httpd.conf`:
   ```apache
   Alias /api "C:/Users/ASUS/Documents/Vscode/SoloProjexxts/backend/public"
   <Directory "C:/Users/ASUS/Documents/Vscode/SoloProjexxts/backend/public">
       AllowOverride All
       Require all granted
   </Directory>
   ```
3. Use HTTPS for a real deployment. Phones only allow GPS and camera access over HTTPS.

The site uses `#/` URLs (e.g. `/#/orders/12`), so no server rewrite rules are needed for the frontend.

## Progress (8-week plan)

- [x] Week 1 — database, login with roles, branch and staff management
- [x] Week 2 — address book with Leaflet map pin, "use my location"
- [x] Week 3 — customer ordering, price computation, nearest-branch check, tracking timeline
- [x] Week 4 — admin orders, phone orders, walk-in POS, GCash verification, inventory deduction
- [x] Week 5 — trips, crew, stops, capacity warning, trip map
- [x] Week 6 — driver stop actions, proof photo, failed stops, Google Maps link
- [x] Week 7 — remittances, notifications, feedback, reports, cutoff rule
- [ ] Week 8 — user testing, bug fixes, documentation, defense rehearsal

## Database changes (migrations)

Existing databases are upgraded with the dated files in `database/migrations/` (run each once, in order;
back up first). A fresh import of `schema.sql` already includes them all.

## Automated tests

`node tests/run.mjs` tests every account, page and button on a separate `water_station_test`
database, so your real data is never touched. See [tests/README.md](tests/README.md).
