-- =====================================================================
-- Seafood Supply Chain & Logistics Management: sample data
-- Run after schema.sql
-- =====================================================================
USE seafood_supply_chain;

-- Clear old sample data first, so this file can be run again safely.
-- Children are deleted before parents, so foreign keys are never broken.
DELETE FROM settlement;
DELETE FROM claim;
DELETE FROM inspection;
DELETE FROM shipment_batch;
DELETE FROM shipment;
DELETE FROM sales_order_line;
DELETE FROM sales_order;
DELETE FROM batch;
DELETE FROM order_line;
DELETE FROM purchase_order;
DELETE FROM warehouse;
DELETE FROM product;
DELETE FROM user_session;
DELETE FROM users;
DELETE FROM party_role;
DELETE FROM party;

-- Restart the auto-numbered IDs at 1
ALTER TABLE party      AUTO_INCREMENT = 1;
ALTER TABLE users      AUTO_INCREMENT = 1;
ALTER TABLE product    AUTO_INCREMENT = 1;
ALTER TABLE warehouse  AUTO_INCREMENT = 1;
ALTER TABLE inspection AUTO_INCREMENT = 1;
ALTER TABLE claim      AUTO_INCREMENT = 1;
ALTER TABLE sales_order AUTO_INCREMENT = 1;

-- Parties: fishing suppliers, seafood buyers, a cold-chain transporter
INSERT INTO party (name, phone) VALUES
    ('Cox''s Bazar Fishermen Co-op', '01711000001'),   -- 1
    ('Dhaka Fresh Fish Market',      '01711000002'),   -- 2
    ('Khulna Shrimp Farms',          '01711000003'),   -- 3
    ('Sylhet Seafood Mart',          '01711000004'),   -- 4
    ('Cold Chain Carriers',          '01711000005');   -- 5
INSERT INTO party_role VALUES
    (1, 'SUPPLIER'), (2, 'BUYER'), (3, 'SUPPLIER'), (3, 'BUYER'),
    (4, 'BUYER'), (5, 'TRANSPORTER');

-- Staff
-- Every demo user signs in with the password: demo1234
SET @demo_pw = '0673361dbad0e8f142be09e4751db967:f1198bb3bd78d7705068f7ac107c069b616fc37b4139ec8e8c927e7b85926cf52c6abbcc9f814514b5ef5953008e2b527ab50c398347811c07ec4b396bc786bb';
INSERT INTO users (name, role, email, password_hash) VALUES
    ('Rahim',  'DISPATCHER', 'rahim@seafood.test',  @demo_pw),   -- 1
    ('Karim',  'RECEIVER',   'karim@seafood.test',  @demo_pw),   -- 2
    ('Nadia',  'INSPECTOR',  'nadia@seafood.test',  @demo_pw),   -- 3
    ('Sadia',  'MANAGER',    'sadia@seafood.test',  @demo_pw),   -- 4
    ('Tanvir', 'FINANCE',    'tanvir@seafood.test', @demo_pw),   -- 5
    ('Himel',  'OWNER',      'himel@seafood.test',  @demo_pw);   -- 6

-- Customer logins: each one orders on behalf of a buyer party
INSERT INTO users (name, role, email, password_hash, party_id) VALUES
    ('Jamal',  'CUSTOMER',   'market@seafood.test', @demo_pw, 2),   -- 7  Dhaka Fresh Fish Market
    ('Rupa',   'CUSTOMER',   'sylhet@seafood.test', @demo_pw, 4);   -- 8  Sylhet Seafood Mart

-- Seafood products (all counted in KG)
-- sale_price = what customers pay per KG
INSERT INTO product (name, unit, sale_price) VALUES
    ('Hilsa (Ilish)',     'KG', 1050.00),   -- 1
    ('Bagda Shrimp',      'KG',  950.00),   -- 2
    ('Rupchanda Pomfret', 'KG', 1350.00),   -- 3
    ('Mud Crab',          'KG',  780.00);   -- 4

-- Cold storage warehouses
INSERT INTO warehouse (name, address) VALUES
    ('Chattogram Cold Store',   'Fishery Ghat, Chattogram'),   -- 1
    ('Khulna Cold Storage Hub', 'Rupsha, Khulna');             -- 2

-- PO-001: 520 kg Hilsa, 510 accepted, 10 rejected (spoiled)
INSERT INTO purchase_order VALUES ('PO-001', 1, '2026-12-01', 'RECEIVED');
INSERT INTO order_line     VALUES ('PO-001', 1, 520, 850.00);
INSERT INTO batch VALUES ('B-001', 'PO-001', 1, 1, 510, 10, 10, 'ACTIVE');

-- PO-002: shrimp and crab from Khulna
INSERT INTO purchase_order VALUES ('PO-002', 3, '2026-12-03', 'RECEIVED');
INSERT INTO order_line VALUES ('PO-002', 2, 300, 750.00), ('PO-002', 4, 120, 600.00);
INSERT INTO batch VALUES
    ('B-002', 'PO-002', 2, 2, 295, 5, 295, 'ACTIVE'),
    ('B-003', 'PO-002', 4, 2, 120, 0, 120, 'ACTIVE');

-- PO-003: pomfret, ordered but not arrived yet
INSERT INTO purchase_order VALUES ('PO-003', 1, '2026-12-05', 'SUBMITTED');
INSERT INTO order_line VALUES ('PO-003', 3, 200, 1100.00);

-- SH-001: 500 kg Hilsa sent, 485 kg received -> 15 kg shortage
INSERT INTO shipment (shipment_no, buyer_id, destination, status,
                      dispatched_by, sent_qty, sent_at, received_by, received_qty) VALUES
    ('SH-001', 2, 'Karwan Bazar Fish Market, Dhaka', 'PENDING_RECONCILIATION',
     1, 500, '2026-12-02 06:00:00', 2, 485);
INSERT INTO shipment_batch VALUES ('SH-001', 'B-001', 500);

INSERT INTO inspection (shipment_no, conducted_by, result, photo_url)
    VALUES ('SH-001', 3, 'DAMAGED', 'https://example.com/evidence/sh-001.jpg');

INSERT INTO claim (shipment_no, claim_type, disputed_qty, status)
    VALUES ('SH-001', 'SHORTAGE', 15, 'SETTLED');
INSERT INTO settlement (claim_id, amount, settled_on) VALUES (1, 12750.00, '2026-12-03');

-- Customer orders
-- SO 1: Sylhet Seafood Mart ordered crab; staff confirmed it and made SH-002 for it
INSERT INTO sales_order (buyer_id, placed_by, order_date, delivery_address, status)
    VALUES (4, 8, '2026-12-06 09:30:00', 'Zindabazar, Sylhet', 'CONFIRMED');
INSERT INTO sales_order_line VALUES (1, 4, 40, 780.00);

-- SO 2: Dhaka Fresh Fish Market wants shrimp and crab, waiting for staff to confirm
INSERT INTO sales_order (buyer_id, placed_by, order_date, delivery_address, note, status)
    VALUES (2, 7, '2026-12-07 08:15:00', 'Karwan Bazar Fish Market, Dhaka', 'Please deliver before 7am', 'PLACED');
INSERT INTO sales_order_line VALUES (2, 2, 60, 950.00), (2, 4, 25, 780.00);

-- SH-002: new shipment for SO 1, nothing allocated yet
INSERT INTO shipment (shipment_no, buyer_id, destination, status, so_id)
    VALUES ('SH-002', 4, 'Zindabazar, Sylhet', 'DRAFT', 1);