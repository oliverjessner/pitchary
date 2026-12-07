ALTER TABLE app_settings ADD COLUMN theme TEXT CHECK(theme IS NULL OR theme IN ('light','dark'));
