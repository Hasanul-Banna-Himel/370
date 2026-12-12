-- Adds sign in / sign up to a database created before login existed.
-- Only needed if you don't want to re-run schema.sql + seed.sql (which reset everything).
USE seafood_supply_chain;

ALTER TABLE users
    ADD COLUMN email         VARCHAR(150) UNIQUE,
    ADD COLUMN password_hash VARCHAR(200);

CREATE TABLE IF NOT EXISTS user_session (
    token         CHAR(64) PRIMARY KEY,
    user_id       INT      NOT NULL,
    expires_at    DATETIME NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- Give the demo users a login. Password for all of them: demo1234
SET @demo_pw = '0673361dbad0e8f142be09e4751db967:f1198bb3bd78d7705068f7ac107c069b616fc37b4139ec8e8c927e7b85926cf52c6abbcc9f814514b5ef5953008e2b527ab50c398347811c07ec4b396bc786bb';
UPDATE users SET email = CONCAT(LOWER(name), '@seafood.test'), password_hash = @demo_pw
WHERE email IS NULL AND name IN ('Rahim', 'Karim', 'Nadia', 'Sadia', 'Tanvir');
