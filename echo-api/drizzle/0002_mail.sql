ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE mail_codes (
  purpose TEXT NOT NULL,
  email TEXT NOT NULL,
  handle TEXT NOT NULL,
  challenge TEXT NOT NULL UNIQUE,
  proof TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(purpose,email)
);
--> statement-breakpoint
CREATE INDEX mail_expiry ON mail_codes(expires);
