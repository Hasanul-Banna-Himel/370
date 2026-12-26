-- Adds customer logins and customer (sales) orders.
-- Run after add_auth.sql and add_roles.sql on an existing database. Keeps all data.
-- (Or re-run schema.sql + seed.sql to start fresh with sample customers and orders.)
USE seafood_supply_chain;

ALTER TABLE users
    MODIFY role ENUM('OWNER', 'MANAGER', 'CLERK', 'DISPATCHER',
                     'RECEIVER', 'INSPECTOR', 'FINANCE', 'PENDING', 'CUSTOMER') NOT NULL,
    ADD COLUMN party_id INT,
    ADD FOREIGN KEY (party_id) REFERENCES party(party_id),
    ADD CHECK (role <> 'CUSTOMER' OR party_id IS NOT NULL);

ALTER TABLE product
    ADD COLUMN sale_price DECIMAL(10,2) CHECK (sale_price >= 0);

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

CREATE TABLE sales_order_line (
    so_id         INT           NOT NULL,
    product_id    INT           NOT NULL,
    qty           DECIMAL(10,2) NOT NULL CHECK (qty > 0),
    unit_price    DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
    PRIMARY KEY (so_id, product_id),
    FOREIGN KEY (so_id)      REFERENCES sales_order(so_id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES product(product_id)
);

ALTER TABLE shipment
    ADD COLUMN so_id INT,
    ADD FOREIGN KEY (so_id) REFERENCES sales_order(so_id);
