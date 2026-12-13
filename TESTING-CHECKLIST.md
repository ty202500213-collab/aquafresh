# AquaFresh manual test checklist

Tick each box as you go (in VS Code, open the preview with **Ctrl+Shift+V**, or just type an `x` between
the brackets). Each **→** line says what should happen. If something doesn't match, take a screenshot.

## Before you start

- [ ] Start **MySQL** in XAMPP
- [ ] Terminal 1 (project folder): `C:\xampp\php\php.exe -S 0.0.0.0:8000 -t backend/public backend/public/index.php`
- [ ] Terminal 2: `cd frontend` then `npm run dev`
- [ ] Open <http://localhost:5173>

Use a **normal window** and an **incognito window** side by side, so you can be two people at once.
All sample accounts use the password **`password123`**.

| Who | Login |
| --- | --- |
| Owner | `owner@aquafresh.test` |
| Manager, Main (Bunguiao) | `admin1@aquafresh.test` |
| Manager, Manicahan | `admin2@aquafresh.test` |
| Driver, Main | `driver1@aquafresh.test` |
| Driver, Manicahan | `driver2@aquafresh.test` |
| Customer | `rosa@example.test` (or sign up a new one) |

---

## Part 1: Main story (do these in order)

### 1. Manager sets up gallons (`admin1`)
- [ ] Log in as admin1
- [ ] Go to **Inventory**, then **Correct counts**, and enter about 50 filled gallons. Write a note.
  → Saving without a note is refused. With a note, the new counts show.

### 2. Customer signs up (incognito window, or your phone)
- [ ] Click **Sign up** and press **Create account** with everything empty
  → Red messages appear under the missing fields
- [ ] Fill in your name: First and Middle on one row, Last and Suffix on the next. "Optional" shows inside the boxes.
- [ ] Fill in email, mobile number and password, tick the privacy box, then **Create account**
  → You land on the shop page, logged in

### 3. Customer adds an address
- [ ] Go to **Addresses**, then **Add address**
- [ ] Tap the map to drop the pin
  → Province, city and barangay fill in by themselves
- [ ] Try the layers button (top right of the map) to switch to satellite view
- [ ] Save the address

### 4. Customer places a cash order
- [ ] On **Order**, add a few gallons, then go to checkout
- [ ] Pick **Delivery** and **Cash on delivery**, then place the order
  → The order page shows "Order placed" on the tracker
- [ ] Place the same order again within a few seconds
  → No double order appears (only one order is kept)

### 5. Customer places a GCash order
- [ ] Order again with a different amount, choosing **GCash**
- [ ] On the order page, upload any photo as the receipt, then **Submit payment**
  → It says the payment is waiting for verification

### 6. Manager handles the orders (`admin1`)
- [ ] Go to **Orders**. Both new orders are there.
- [ ] Click the **GCash to verify** filter, open the GCash order, look at the receipt, then **Verify GCash**
- [ ] Open the chat on an order and send a message
  → On the customer side, the message appears and the bell shows a notification
- [ ] Reply as the customer
  → The reply shows as **Customer** on the manager side

### 7. Manager plans a trip
- [ ] Go to **Trips**, then **Plan a trip**, choose **Today**, pick **driver1** as the crew, then **Add stops** and choose both orders
- [ ] Open the trip and use the move up / move down arrows to reorder the stops
- [ ] Look at the trip map
  → Both stops have pins
  → On the customer side, the orders now say **Scheduled**

### 8. Driver delivers (`driver1`, on your phone if you can)
- [ ] Log in as driver1. The trip is shown.
- [ ] **Report** the filled gallons loaded, then **Start trip** and confirm
  → Orders say **Out for delivery** on the customer side
  → Inventory: filled gallons go down
- [ ] Open **Navigate** on the first stop
  → A route line is drawn on the map
- [ ] On stop 1, choose **Delivered & swapped**. Mark one gallon as damaged with a reason and photo, then save.
  → Customer sees **Delivered & swapped**
- [ ] On stop 2, choose **Failed**, then "Nobody home", then **Mark failed**
  → That order goes back to **Pending**
- [ ] Chat with the customer from the driver app
- [ ] **Finish trip**, then **I handed over the cash**, and enter the amount

### 9. Manager receives the cash (`admin1`)
- [ ] Open the trip. Press **Receive cash · ₱…**, count it, then **Confirm receipt**.
  → The COD order becomes **Completed** and paid
- [ ] **Verify remittance**, then **Mark verified**
- [ ] Inventory: the empties and the damaged gallon are counted in the gallon pool

### 10. Close the day
- [ ] Manager: **Cash closing**, then close the day
- [ ] Owner (`owner`): **Cash closing**, choose **All branches**, press the **To review** chip, then **Review** and **Mark reviewed**
- [ ] Owner: **Reports**. The sales from today are there. Export the CSV and open it.

### 11. Customer finishes up
- [ ] **My orders** has **Active** and **History** tabs. The completed order is in History.
- [ ] Rate the completed order with stars and a comment, then **Submit rating**
  → Manager sees it under **Feedback**

---

## Part 2: Everything else

### Customer
- [ ] **Pick-up** order: the tracker shows Order placed, Preparing, Ready for pick-up, then Picked up
- [ ] **Express** order: the express fee is added to the total
- [ ] **Cancel order** while it is still pending, with a reason
- [ ] Reorder an old order from History
- [ ] **Edit rating** on an order you already rated
- [ ] GCash receipt rejected by the manager, then **Resubmit** a new one
- [ ] Order when the account has no gallons yet: a gallon deposit is added
- [ ] **Use my location** on an address (works on localhost, not over plain Wi-Fi)
- [ ] Second address: **Set default**, **Edit**, **Remove**
- [ ] **Account**: change your name, then **Save changes**
- [ ] **Change password**, log out, and log back in with the new one
- [ ] Bell: notifications for every status change
- [ ] More than 10 orders: **My orders** shows pages with **Prev / Next**
- [ ] Throwaway account only: **Delete my account**, then **Delete permanently**
  → You can't log in anymore, but the manager still sees its past orders

### Job application
- [ ] Customer: **Account**, then **Apply as employee**. Upload an ID photo and a file, then **Send application**.
- [ ] Manager: **Job applications**, open it, **Approve**, then **Confirm approval**
- [ ] Log in as that person
  → They get the driver app, not the shop
- [ ] Try another application and **Reject** it

### Manager: orders
- [ ] **Phone order** for an existing customer (search by name or phone), then **Save order**
- [ ] **Phone order** with **New customer**, then **Add customer**
- [ ] **Walk-in**: sell at the counter, then **Complete sale**
  → "Sale completed", with **Print** and **New sale**
- [ ] **Reject** a GCash receipt
- [ ] **Cancel order** with a reason
- [ ] Pick-up order: move it to **Refilling**, then **Ready for pick-up**, then **Completed**
- [ ] Try every status filter chip, plus the search
- [ ] **Add to a trip** straight from an order

### Manager: dispatch and trips
- [ ] **Dispatch**: waiting orders are grouped by barangay, with the 60-gallon minimum and cutoff time
- [ ] **Edit trip** and **Cancel trip** on a planned trip
- [ ] Start a trip with more gallons than the pool has
  → It is blocked

### Manager: inventory
- [ ] Products: **Adjust stock**, then **Restock** with a quantity
- [ ] Gallon pool: **Refill**, **Add new**, **Damaged**, **Correct counts**
- [ ] Movement history: try the filters and the pagination

### Manager: people
- [ ] **Customers**: search by name, phone or email, try **Names to check**, and use the pages at the bottom
- [ ] Open a customer: you see their orders and gallons owed
- [ ] **Staff**: **Add staff**, edit them, deactivate them

### Manager: money and records
- [ ] **Remittances**: try the filters (To verify, Discrepancies, Verified)
- [ ] Hand over less cash than expected
  → It shows as a discrepancy
- [ ] **Audit log**: your actions today are listed
- [ ] **Reports**: switch between Today and This month, and look at the by-product, by-payment and by-branch breakdowns
- [ ] **Feedback**: ratings show up

### Owner only
- [ ] Switch between branches and **All branches**
- [ ] **Branches**, then **Edit branch**: change the express fee, damage penalty, gallon charge, cutoff time and minimum gallons
- [ ] **Add product**, then edit its price
  → The customer sees the new price
- [ ] **Add branch**, then **Manage team**
- [ ] Log in as admin1 and try to change the fees
  → Not allowed (owner only)

### Second branch (Manicahan)
- [ ] Log in as `admin2`
  → Only Manicahan orders, trips and inventory are shown
- [ ] Log in as `driver2`
  → Only Manicahan trips are shown

### Phone screens
- [ ] Open the customer pages on your phone (same Wi-Fi, `http://<your PC's IP>:5173`)
- [ ] Open the driver app on your phone
- [ ] Open a few manager pages on your phone. The menu opens from the top-left button.

### Logged out
- [ ] Open `#/orders` while logged out
  → You are sent to log in
- [ ] Log in with a wrong password
  → An error message is shown, not a crash
- [ ] Log in with a phone number instead of an email

---

## When you're done

- [ ] Click **Stop** on MySQL in XAMPP before closing it or shutting down the PC
