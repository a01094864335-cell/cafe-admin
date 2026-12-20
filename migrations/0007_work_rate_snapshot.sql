-- Existing records remain NULL and continue using their existing payroll rules.
-- Only new/explicitly edited records receive a stored rate and calculated base.
ALTER TABLE work_logs ADD COLUMN hourly_rate INTEGER CHECK(hourly_rate BETWEEN 1 AND 1000000000000);
ALTER TABLE work_logs ADD COLUMN base_amount INTEGER CHECK(base_amount BETWEEN 0 AND 9007199254740991);
ALTER TABLE work_logs ADD COLUMN rate_mode TEXT CHECK(rate_mode IN ('minimum','custom','settings'));
