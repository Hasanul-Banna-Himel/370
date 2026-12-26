# Seafood Supply Chain & Logistics Management

A database course group project. It tracks seafood from fishing suppliers, through cold storage, to fish markets and shops. The sender and the receiver each record their own quantity, and any gap between them becomes a shortage that can be inspected, claimed and settled.

Seafood loses weight and quality in transit through melting ice, spoilage, damage and theft. So the core idea is that the **sender and receiver each record their own count**, and the system shows the gap without blaming anyone.

- **Database:** MySQL (16 tables, 1 view)
- **Backend:** Node.js and Express, with plain SQL queries (no ORM)
- **Frontend:** HTML, CSS and JavaScript, served by the same server

---

## 1. Install the tools (one time)

| Tool | What it's for | Download |
|---|---|---|
| **Node.js 18 or newer** (LTS) | Runs the backend | https://nodejs.org |
| **MySQL** | The database. Use either **XAMPP** (includes MySQL and phpMyAdmin) or **MySQL Community Server** with Workbench | https://www.apachefriends.org or https://dev.mysql.com/downloads/ |
| **VS Code** (optional) | Editing the code | https://code.visualstudio.com |

To check that Node is installed, open a terminal and run:
```
node -v
npm -v
```

## 2. Create the database

Make sure MySQL is running. In XAMPP, press **Start** next to MySQL. Then use one of these methods.

**phpMyAdmin (XAMPP)**
1. Open http://localhost/phpmyadmin
2. Go to **Import**, choose `database/schema.sql`, and click **Go**.
3. Go to **Import** again, choose `database/seed.sql`, and click **Go**.

**MySQL Workbench**
- Go to **File → Open SQL Script → `database/schema.sql`** and click ⚡ to run it. Do the same for `database/seed.sql`.

**Command line**
```
mysql -u root -p < database/schema.sql
mysql -u root -p < database/seed.sql
```

You should now have a database called `seafood_supply_chain` with sample data in it.

## 3. Configure and start the app

Open a terminal in the project folder (the one that contains `package.json`) and run:

```
npm install
```

Next, copy `.env.example` to a new file called `.env` and fill in your MySQL details:

```
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=          <- XAMPP's root user has no password by default, so leave this empty
DB_NAME=seafood_supply_chain
PORT=3000
```

Then start the server:

```
npm start
```

You should see:
```
Connected to MySQL database "seafood_supply_chain"
Seafood Supply Chain app running at http://localhost:3000
```

Open **http://localhost:3000** in your browser. You'll see a sign-in screen first.

**Signing in.** Every sample user signs in with the password `demo1234`:

| Email | Role |
|---|---|
| `himel@seafood.test` | Owner (everything, including giving the Owner role) |
| `sadia@seafood.test` | Manager (sees everything, manages users) |
| `rahim@seafood.test` | Dispatcher |
| `karim@seafood.test` | Receiver |
| `nadia@seafood.test` | Inspector |
| `tanvir@seafood.test` | Finance |
| `market@seafood.test` | Customer (Dhaka Fresh Fish Market) |
| `sylhet@seafood.test` | Customer (Sylhet Seafood Mart) |

**Roles.** Each person only sees the menu items and buttons their role allows, and the server refuses anything else (HTTP 403), even if someone calls the API directly. The rules live in one file, `permissions.js`.

| Role | Can do |
|---|---|
| Owner | Everything, including giving the Owner role and deleting |
| Manager | Everything except Owner accounts, including deleting |
| Clerk | Parties, products & warehouses, purchase orders, receiving goods, stock |
| Dispatcher | Stock, creating shipments, allocating stock, dispatching |
| Receiver | View shipments, confirm receipt, view inspections |
| Inspector | View shipments, record inspections, raise claims |
| Clerk (also) | Confirm, reject, cancel and complete customer orders |
| Dispatcher (also) | View customer orders and create shipments from confirmed ones |
| Finance | View purchase orders, customer orders and shipments, review and settle claims |
| Customer | Their own business only: order seafood, track and cancel their orders, confirm their deliveries |
| Pending | Nothing, until an owner or manager approves them |

Anyone can click **Create an account** and choose **I'm a customer** or **I work here**.
A name is required, and every account's email must end with **@seafood.test**. This applies to sign-up and to users added or edited on the **Users** page. An address created before this rule still signs in, and can be kept when the user is edited.

- **Staff** accounts start as **Pending**. An owner or manager opens **Users**, picks a role and clicks **Approve**. They can change anyone's role there too, and the change applies straight away.
- **Customer** accounts can order straight away. Signing up also creates their business as a new **buyer** party. Customers only ever see their own business's orders and deliveries, and the server returns "not found" for anyone else's.

**Customer orders.** How an order moves through the system:

1. The customer opens **Order seafood**, enters quantities and a delivery address, and places the order. Prices come from each product's **sale price** (set in *Products & warehouses*; products without one aren't for sale). An order can't ask for more than is in stock right now.
2. The order is **Placed**. The customer can still cancel it. A clerk or manager opens **Customer orders** and clicks **Confirm** or **Reject**.
3. Once it's **Confirmed**, a dispatcher creates a shipment from the order page. The buyer and address are copied over, and the shipment shows which order it fills. Then stock is allocated and dispatched as usual.
4. When the goods arrive, the **customer** weighs them and confirms what they received under **My orders**. This is the receiver's side of the handover, so any gap shows up as a shortage, exactly like a staff receiver's count.
5. Staff click **Mark completed**.

**Editing and deleting.** Roles that can add a record can also **Edit** it. **Delete** is for owners and managers only, and every delete asks for confirmation first. Some records lock once they matter to the stock or money trail:

| Record | Edit | Delete |
|---|---|---|
| Party, product, warehouse | Any time | Only if nothing uses it yet (no orders, batches or shipments) |
| User | Name, email, new password | Not yourself, and not if they dispatched, received or inspected anything |
| Purchase order | Only while *Submitted* and nothing has been received | Only if nothing has been received |
| Shipment | Buyer and destination, until it's dispatched | Until it's dispatched. Allocated stock goes back to its batch |
| Stock allocation | — | **Remove** it before dispatch. The stock goes back to the batch |
| Inspection | Result and photo link | Any time |
| Claim | Only while *Open* | Only while *Open* or *Rejected* (never once settled) |

Batches and settlements can't be edited or deleted, so the stock and money history always adds up.

Dispatching, confirming receipt and recording an inspection are saved under **the signed-in person**, so you can't act in someone else's name. The person who dispatched a shipment can't also confirm its receipt.

> Already created the database before sign-in was added? Either re-run `schema.sql` and `seed.sql` (this resets all data), or run `database/add_auth.sql`, `database/add_roles.sql` and then `database/add_customers.sql` to keep your existing data. If your database already has sign-in and roles, only `add_customers.sql` is needed.

While you're editing code, `npm run dev` restarts the server automatically every time you save.

## 4. Project structure

```
seafood-supply-chain/
├── database/
│   ├── schema.sql        tables, keys, CHECK rules, shortage view
│   ├── seed.sql          sample data
│   └── add_*.sql         upgrade an older database without losing data
├── routes/               one file per group of features (all the SQL lives here)
│   ├── auth.js           sign up, sign in, sessions, role checks (allow)
│   ├── dashboard.js      summary numbers
│   ├── master.js         F1  parties, users, products, warehouses
│   ├── purchasing.js     F2  purchase orders + receiving, F3 stock (batches)
│   ├── shipments.js      F4  shipments + allocation, F5 dispatch / receipt
│   ├── claims.js         F6  inspections, F7 claims + settlement
│   └── sales.js          F8  customer orders (customer side and staff side)
├── public/               the frontend
│   ├── index.html        page layout and menu
│   ├── styles.css        design
│   └── app.js            every page and form, which calls the API
├── permissions.js        which role may see and do what
├── db.js                 MySQL connection pool + transaction helper
├── errors.js             turns database errors into readable messages
├── server.js             starts Express
├── .env.example          settings template
└── package.json
```

## 5. How a request flows

```
Browser (app.js)  --fetch-->  Express route (routes/*.js)  --SQL-->  MySQL
       ^                                                         |
       +------------------------- JSON <-------------------------+
```

For example, when you click **Confirm receipt**:

1. `app.js` sends `POST /api/shipments/SH-002/receive` with `{ user_id, received_qty }`.
2. `routes/shipments.js` starts a transaction. It locks the shipment row with `SELECT ... FOR UPDATE`, checks the status and the rules, then runs `UPDATE shipment SET received_by = ?, received_qty = ? ...`.
3. MySQL's CHECK constraints are a second safety net. They block a negative shortage, or the same person confirming both sides.
4. The page reloads and shows the shortage from the `shipment_shortage` view.

## 6. API reference

| Method | Path | Feature |
|---|---|---|
| POST | `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout` | Sign up / in / out (sets a session cookie) |
| GET | `/api/auth/me` | The signed-in user |
| GET | `/api/dashboard` | Summary numbers |
| GET/POST | `/api/parties` (`?role=SUPPLIER`) | F1 |
| GET/POST | `/api/users` | F1 (owner/manager) |
| POST | `/api/users/:id/role` | Change a role / approve a sign-up |
| PUT/DELETE | `/api/parties/:id`, `/api/products/:id`, `/api/warehouses/:id`, `/api/users/:id` | Edit / delete |
| PUT/DELETE | `/api/purchase-orders/:po`, `/api/shipments/:no`, `/api/inspections/:id`, `/api/claims/:id` | Edit / delete (with the rules above) |
| DELETE | `/api/shipments/:no/allocations/:batch` | Remove an allocation, returning the stock |
| GET/POST | `/api/products`, `/api/warehouses` | F1 |
| GET/POST | `/api/purchase-orders` | F2 |
| GET | `/api/purchase-orders/:po` | F2 |
| POST | `/api/purchase-orders/:po/receive` | F2: creates a batch |
| POST | `/api/purchase-orders/:po/status` | F2: close or cancel |
| GET | `/api/batches` (`?active=1`) | F3 |
| GET/POST | `/api/shipments` | F4 |
| GET | `/api/shipments/:no` | F4 |
| POST | `/api/shipments/:no/allocate` | F4: row-locked stock hold |
| POST | `/api/shipments/:no/dispatch` | F5: sender's side |
| POST | `/api/shipments/:no/receive` | F5: receiver's side |
| POST | `/api/shipments/:no/close` | F5 |
| GET/POST | `/api/inspections` | F6 |
| GET/POST | `/api/claims` | F7 |
| POST | `/api/claims/:id/status` | F7: review, resolve, reject |
| POST | `/api/claims/:id/settle` | F7: insert settlement |
| GET | `/api/shop/products` | F8 customer: products for sale with stock |
| GET/POST | `/api/my/orders` | F8 customer: own orders / place an order |
| GET | `/api/my/orders/:id` | F8 customer: one own order with its deliveries |
| POST | `/api/my/orders/:id/cancel` | F8 customer: cancel while Placed |
| POST | `/api/my/shipments/:no/receive` | F8 customer: confirm receipt of own delivery |
| GET | `/api/sales-orders`, `/api/sales-orders/:id` | F8 staff: all customer orders |
| POST | `/api/sales-orders/:id/status` | F8 staff: confirm, reject, cancel, complete |
| POST | `/api/sales-orders/:id/shipments` | F8 staff: create a shipment from a confirmed order |
| DELETE | `/api/sales-orders/:id` | F8: delete (only if it has no shipments) |

## 7. Demo script (about 5 minutes)

1. **Dashboard:** point out the seafood in cold storage, active shipments and the transit shortage in red.
2. **Purchase orders:** create `PO-010` from *Cox's Bazar Fishermen Co-op* for 100 kg Hilsa. Open it and receive 70 accepted and 2 rejected into batch `B-020`. The status becomes **Partially received**.
3. Try to receive 50 more. The app refuses: only 28 kg is still expected.
4. **Stock:** batch `B-020` shows 70 kg left.
5. **Shipments:** create `SH-020` for *Sylhet Seafood Mart*.
   - Allocate 80 kg from `B-020`. It's refused, with only 70 available.
   - Allocate 60 kg. The stock left drops to 10.
6. Sign in as **Rahim** (dispatcher) and **Dispatch**. Notice he has no Purchase orders or Claims menu. Then sign in as **Karim** (receiver) and **confirm receipt**. Type 57 and watch the live shortage show 3. Confirm, and you'll see two separate records with a 3 kg gap.
7. Sign in as a manager, dispatch another shipment, and open it: the receipt form isn't offered, because the same person can't confirm their own dispatch. The API refuses it too.
8. **Claims:** raise a 3 kg shortage claim, then move it through *Under review*, *Resolved* and *Settle* (৳2,700).
9. **Inspections:** add a *Damaged* inspection with a photo link. It appears on the shipment page.
10. **Customer order:** sign in as `market@seafood.test`. You only see *Order seafood* and *My orders*. Order 20 kg Bagda Shrimp. Try 500 kg Mud Crab first: it's refused, because only 120 kg is in stock.
11. Sign in as **Sadia**, open **Customer orders**, confirm the order and create shipment `SH-021` from it. Allocate 20 kg from `B-002` and dispatch as Rahim.
12. Back as the customer, open the order: it says *On the way*. Confirm delivery of 19.5 kg. The order shows a 0.5 kg shortage, and the staff shipment page shows the same two-sided record.

## 8. Database rules worth explaining in the viva

- **Transactions.** Creating an order with its lines, receiving goods, allocating stock and settling a claim each run as one transaction, so either everything saves or nothing does (see `db.js`).
- **Row locks.** Allocation uses `SELECT ... FOR UPDATE` on the batch. If two people try to take 15 kg each from a batch that has 20 kg left, the second one waits and is then refused. Stock can never be allocated twice.
- **Two-sided handover.** `sent_qty`/`dispatched_by` and `received_qty`/`received_by` are separate columns, so neither side overwrites the other.
- **CHECK constraints.** These block negative quantities, receiving more than was sent, and the same person on both sides.
- **Foreign keys.** You can't create an order for a party that doesn't exist.
- **Derived attribute.** The shortage is never stored. The `shipment_shortage` view calculates it as `sent_qty - received_qty`.

## 9. Common problems

| Problem | Fix |
|---|---|
| `Could not connect to MySQL` | Make sure MySQL is started in XAMPP, and check `DB_USER` and `DB_PASSWORD` in `.env` |
| `ER_NOT_SUPPORTED_AUTH_MODE` | Upgrade mysql2 (`npm install mysql2@latest`), or in MySQL run `ALTER USER 'root'@'localhost' IDENTIFIED WITH mysql_native_password BY 'yourpassword';` |
| `Unknown database 'seafood_supply_chain'` | You haven't run `database/schema.sql` yet |
| Port 3000 already in use | Change `PORT=3001` in `.env` |
| CHECK rules don't seem to work | You need MySQL 8.0.16+ or MariaDB 10.2+. The app also checks these rules itself |
| You want a fresh start | Run `schema.sql` and `seed.sql` again. The schema drops and recreates the database |
