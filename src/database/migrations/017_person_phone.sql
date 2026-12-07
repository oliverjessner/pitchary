ALTER TABLE employees ADD COLUMN phone TEXT NOT NULL DEFAULT '' CHECK(length(phone) <= 100);
