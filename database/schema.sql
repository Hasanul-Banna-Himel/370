-- =====================================================================
-- Seafood Supply Chain & Logistics Management: relational schema (MySQL 8)
-- Mapped from the Chen ER diagram (10 entities, plus SALES_ORDER for customer orders).
-- Run this first, then seed.sql.
-- =====================================================================

DROP DATABASE IF EXISTS seafood_supply_chain;
CREATE DATABASE seafood_supply_chain;
USE seafood_supply_chain;

-- ---------------------------------------------------------------------
-- 1. Master data
-- ---------------------------------------------------------------------

-- Entity PARTY (supplier, buyer or both)
CREATE TABLE party (
    party_id      INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    phone         VARCHAR(20)
);

-- Multivalued attribute Role (double oval) becomes its own table
CREATE TABLE party_role (
    party_id      INT NOT NULL,
    role          ENUM('SUPPLIER', 'BUYER', 'TRANSPORTER') NOT NULL,
    PRIMARY KEY (party_id, role),
    FOREIGN KEY (party_id) REFERENCES party(party_id) ON DELETE CASCADE
);

-- Entity USER (named users because USER is a MySQL keyword)
-- email + password_hash are for signing in. They are optional, so staff added
-- from the Users page without a password are still valid users.
-- Works_For (PARTY 1 : N USER, partial) -> party_id: a CUSTOMER signs in on behalf
-- of one buyer party (their fish market or shop). Staff have no party.
CREATE TABLE users (
    user_id       INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    -- PENDING = signed up, waiting for an owner/manager to give a real role
    -- CUSTOMER = a buyer's own login: places and tracks their orders
    role          ENUM('OWNER', 'MANAGER', 'CLERK', 'DISPATCHER',
                       'RECEIVER', 'INSPECTOR', 'FINANCE', 'PENDING', 'CUSTOMER') NOT NULL,
    email         VARCHAR(150) UNIQUE,
    password_hash VARCHAR(200),         -- scrypt "salt:hash", never the plain password
    party_id      INT,
    FOREIGN KEY (party_id) REFERENCES party(party_id),
    CHECK (role <> 'CUSTOMER' OR party_id IS NOT NULL)
);

-- A signed-in browser. The token is kept in an HttpOnly cookie.
CREATE TABLE user_session (
    token         CHAR(64) PRIMARY KEY,
    user_id       INT      NOT NULL,
    expires_at    DATETIME NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- Entity PRODUCT
CREATE TABLE product (
    product_id    INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    unit          VARCHAR(10)  NOT NULL DEFAULT 'KG',
    -- Selling price per unit. NULL = not for sale to customers yet.
    sale_price    DECIMAL(10,2) CHECK (sale_price >= 0)
);

-- Entity WAREHOUSE
CREATE TABLE warehouse (
    warehouse_id  INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    address       VARCHAR(255)
);

-- ---------------------------------------------------------------------
-- 2. Purchasing and receiving
-- ---------------------------------------------------------------------

-- Entity PURCHASE_ORDER
-- Supplies (PARTY 1 : N PURCHASE_ORDER, total) -> supplier_id NOT NULL
CREATE TABLE purchase_order (
    po_no         VARCHAR(20) PRIMARY KEY,
    supplier_id   INT  NOT NULL,
    order_date    DATE NOT NULL,
    status        ENUM('DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED',
                       'RECEIVED', 'CLOSED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    FOREIGN KEY (supplier_id) REFERENCES party(party_id)
);

-- Relationship Orders (PURCHASE_ORDER M : N PRODUCT) with Qty, Unit_Cost
CREATE TABLE order_line (
    po_no         VARCHAR(20)   NOT NULL,
    product_id    INT           NOT NULL,
    qty           DECIMAL(10,2) NOT NULL CHECK (qty > 0),
    unit_cost     DECIMAL(10,2) NOT NULL CHECK (unit_cost >= 0),
    PRIMARY KEY (po_no, product_id),
    FOREIGN KEY (po_no)      REFERENCES purchase_order(po_no) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES product(product_id)
);

-- ---------------------------------------------------------------------
-- 3. Stock
-- ---------------------------------------------------------------------

-- Entity BATCH
-- Received_As (PURCHASE_ORDER 1 : N BATCH, total) -> po_no + its attributes
-- Belongs_To  (PRODUCT 1 : N BATCH, total)        -> product_id
-- Stored_In   (WAREHOUSE 1 : N BATCH, total)      -> warehouse_id
CREATE TABLE batch (
    batch_code    VARCHAR(20) PRIMARY KEY,
    po_no         VARCHAR(20)   NOT NULL,
    product_id    INT           NOT NULL,
    warehouse_id  INT           NOT NULL,
    accepted_qty  DECIMAL(10,2) NOT NULL CHECK (accepted_qty >= 0),
    rejected_qty  DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
    quantity      DECIMAL(10,2) NOT NULL CHECK (quantity >= 0),   -- stock left now
    status        ENUM('ACTIVE', 'DEPLETED', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
    FOREIGN KEY (po_no)        REFERENCES purchase_order(po_no),
    FOREIGN KEY (product_id)   REFERENCES product(product_id),
    FOREIGN KEY (warehouse_id) REFERENCES warehouse(warehouse_id),
    CHECK (quantity <= accepted_qty)
);

-- ---------------------------------------------------------------------
-- 3b. Customer (sales) orders
-- ---------------------------------------------------------------------

-- Entity SALES_ORDER: what a buyer asks for
-- Places   (PARTY 1 : N SALES_ORDER, total) -> buyer_id NOT NULL
-- Submits  (USER  1 : N SALES_ORDER, total) -> placed_by NOT NULL (the customer login)
CREATE TABLE sales_order (
    so_id            INT AUTO_INCREMENT PRIMARY KEY,
    buyer_id         INT          NOT NULL,
    placed_by        INT          NOT NULL,
    order_date       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivery_address VARCHAR(255) NOT NULL,
    note             VARCHAR(255),
    status           ENUM('PLACED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'COMPLETED')
                     NOT NULL DEFAULT 'PLACED',
    FOREIGN KEY (buyer_id)  REFERENCES party(party_id),
    FOREIGN KEY (placed_by) REFERENCES users(user_id)
);

-- Relationship Requests (SALES_ORDER M : N PRODUCT) with Qty, Unit_Price
-- unit_price is copied from product.sale_price when the order is placed,
-- so a later price change never alters an existing order.
CREATE TABLE sales_order_line (
    so_id         INT           NOT NULL,
    product_id    INT           NOT NULL,
    qty           DECIMAL(10,2) NOT NULL CHECK (qty > 0),
    unit_price    DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
    PRIMARY KEY (so_id, product_id),
    FOREIGN KEY (so_id)      REFERENCES sales_order(so_id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES product(product_id)
);

-- ---------------------------------------------------------------------
-- 4. Shipments and 5. Handover
-- ---------------------------------------------------------------------

-- Entity SHIPMENT
-- Buys       (PARTY 1 : N SHIPMENT, total) -> buyer_id NOT NULL
-- Dispatches (USER  1 : N SHIPMENT)        -> dispatched_by, sent_qty, sent_at
-- Receives   (USER  1 : N SHIPMENT)        -> received_by, received_qty
-- Fulfils    (SALES_ORDER 1 : N SHIPMENT, partial) -> so_id (NULL = shipment not tied to an order)
-- Sender and receiver values live in separate columns, so neither overwrites the other.
CREATE TABLE shipment (
    shipment_no   VARCHAR(20) PRIMARY KEY,
    buyer_id      INT NOT NULL,
    destination   VARCHAR(255) NOT NULL,
    status        ENUM('DRAFT', 'ALLOCATED', 'DISPATCHED', 'RECEIVED',
                       'PENDING_RECONCILIATION', 'RECONCILED', 'CLOSED')
                  NOT NULL DEFAULT 'DRAFT',
    dispatched_by INT,
    sent_qty      DECIMAL(10,2) CHECK (sent_qty > 0),
    sent_at       DATETIME,
    received_by   INT,
    received_qty  DECIMAL(10,2) CHECK (received_qty >= 0),
    so_id         INT,
    FOREIGN KEY (buyer_id)      REFERENCES party(party_id),
    FOREIGN KEY (so_id)         REFERENCES sales_order(so_id),
    FOREIGN KEY (dispatched_by) REFERENCES users(user_id),
    FOREIGN KEY (received_by)   REFERENCES users(user_id),
    -- the receiver cannot record more than was sent (no negative shortage)
    CHECK (received_qty IS NULL OR received_qty <= sent_qty),
    -- one person cannot both send and confirm the same shipment
    CHECK (received_by IS NULL OR received_by <> dispatched_by)
);

-- Relationship Contains (SHIPMENT M : N BATCH) with Allocated_Qty
CREATE TABLE shipment_batch (
    shipment_no   VARCHAR(20)   NOT NULL,
    batch_code    VARCHAR(20)   NOT NULL,
    allocated_qty DECIMAL(10,2) NOT NULL CHECK (allocated_qty > 0),
    PRIMARY KEY (shipment_no, batch_code),
    FOREIGN KEY (shipment_no) REFERENCES shipment(shipment_no) ON DELETE CASCADE,
    FOREIGN KEY (batch_code)  REFERENCES batch(batch_code)
);

-- Derived attribute Shortage_Qty (dashed oval): calculated, not stored
CREATE VIEW shipment_shortage AS
SELECT  shipment_no,
        sent_qty,
        received_qty,
        sent_qty - received_qty AS shortage_qty
FROM    shipment
WHERE   received_qty IS NOT NULL;

-- ---------------------------------------------------------------------
-- 6. Inspection
-- ---------------------------------------------------------------------

-- Entity INSPECTION
-- Conducts (USER 1 : N INSPECTION, total) -> conducted_by NOT NULL
-- Inspects (SHIPMENT 1 : N INSPECTION)    -> shipment_no
CREATE TABLE inspection (
    inspection_id INT AUTO_INCREMENT PRIMARY KEY,
    shipment_no   VARCHAR(20),
    conducted_by  INT NOT NULL,
    result        ENUM('PASS', 'FAIL', 'DAMAGED', 'DOWNGRADED') NOT NULL,
    photo_url     VARCHAR(500),
    inspected_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (shipment_no)  REFERENCES shipment(shipment_no),
    FOREIGN KEY (conducted_by) REFERENCES users(user_id)
);

-- ---------------------------------------------------------------------
-- 7. Claims and settlement
-- ---------------------------------------------------------------------

-- Entity CLAIM
-- Raised_On (SHIPMENT 1 : N CLAIM, total) -> shipment_no NOT NULL
CREATE TABLE claim (
    claim_id      INT AUTO_INCREMENT PRIMARY KEY,
    shipment_no   VARCHAR(20) NOT NULL,
    claim_type    ENUM('SHORTAGE', 'DAMAGE', 'QUALITY', 'OTHER') NOT NULL,
    disputed_qty  DECIMAL(10,2) NOT NULL CHECK (disputed_qty > 0),
    status        ENUM('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED', 'SETTLED')
                  NOT NULL DEFAULT 'OPEN',
    FOREIGN KEY (shipment_no) REFERENCES shipment(shipment_no)
);

-- Weak entity SETTLEMENT, identified by its owner CLAIM (Settled_By, 1 : 1)
-- Each claim has at most one settlement, so claim_id alone is the primary key
CREATE TABLE settlement (
    claim_id      INT NOT NULL PRIMARY KEY,
    settlement_no INT NOT NULL DEFAULT 1,
    amount        DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
    settled_on    DATE NOT NULL,
    FOREIGN KEY (claim_id) REFERENCES claim(claim_id) ON DELETE CASCADE
);
