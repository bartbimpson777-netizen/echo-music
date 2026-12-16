ALTER TABLE releases ADD COLUMN clip TEXT;
--> statement-breakpoint
ALTER TABLE releases ADD COLUMN caption TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN request_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX message_request ON messages(sender,request_id);
--> statement-breakpoint
CREATE INDEX track_video ON releases(handle,title);
