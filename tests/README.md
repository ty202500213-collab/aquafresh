# Automated tests

These scripts test the whole system the way people use it: every account, every page and every button,
on a laptop screen and a phone screen.

## Run them

1. Start **MySQL** in the XAMPP Control Panel.
2. Stop your own `php -S` and `npm run dev` if they are running. The tests start their own copies on
   ports 8099 and 5199.
3. From the project folder:

```bash
node tests/run.mjs                # everything, about 30 minutes
node tests/run.mjs api            # only the server checks, about 2 minutes
node tests/run.mjs api pages      # pick any of: api pages flows buttons paging
```

At the end you get a PASS or FAIL line for each suite. Logs and screenshots go to `tests/output/`.

**Your real data is safe.** The tests use a separate database called `water_station_test`. It is wiped
and refilled with the sample data before each run. Your `water_station` database is never touched. Photos
uploaded during the tests go to `tests/output/uploads`, not `backend/uploads`.

## What each suite checks

| Suite     | What it does |
| --------- | ------------ |
| `api`     | 420 checks on every server function, for every account: ordering, pricing, trips, gallon pool, cash, chat, permissions, uploads |
| `pages`   | Opens every page for every account on laptop and phone, looking for crashes, blank pages and errors |
| `flows`   | Clicks through a full day: customer signs up and orders on a phone with GPS, the manager plans a trip, the driver delivers and hands over cash, the owner reviews the day |
| `buttons` | Presses every button that doesn't save or delete anything, on every page, and checks each popup opens and closes |
| `paging`  | Creates many orders and customers, then checks the page counters and Prev / Next |

Needs Node 22 or newer and Google Chrome. Chrome runs hidden in the background. If Chrome is installed
somewhere else, set `CHROME` to its path. If MySQL runs on another port, set `DB_PORT`.
