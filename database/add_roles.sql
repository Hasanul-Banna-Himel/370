-- Adds the PENDING role used by role-based access (new sign-ups wait for approval).
-- Run after add_auth.sql on a database created before roles were added. Keeps all data.
USE seafood_supply_chain;

ALTER TABLE users
    MODIFY role ENUM('OWNER', 'MANAGER', 'CLERK', 'DISPATCHER',
                     'RECEIVER', 'INSPECTOR', 'FINANCE', 'PENDING') NOT NULL;
