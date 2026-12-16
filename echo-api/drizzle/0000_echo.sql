CREATE TABLE users(handle TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'listener', profile TEXT NOT NULL DEFAULT '{}', playing TEXT, seen INTEGER);
--> statement-breakpoint
CREATE UNIQUE INDEX owner ON users(role) WHERE role='admin';
--> statement-breakpoint
CREATE TABLE sessions(id TEXT PRIMARY KEY, handle TEXT NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE limits(id TEXT PRIMARY KEY, count INTEGER, expires INTEGER);
--> statement-breakpoint
CREATE TABLE friends(pair TEXT PRIMARY KEY, sender TEXT NOT NULL, recipient TEXT NOT NULL, accepted INTEGER DEFAULT 0);
--> statement-breakpoint
CREATE INDEX sent ON friends(sender);
--> statement-breakpoint
CREATE INDEX received ON friends(recipient);
--> statement-breakpoint
CREATE TABLE messages(id INTEGER PRIMARY KEY, pair TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, time INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX chats ON messages(pair,id);
--> statement-breakpoint
CREATE TABLE releases(id TEXT PRIMARY KEY, handle TEXT NOT NULL, title TEXT NOT NULL, played INTEGER DEFAULT 0, created INTEGER, cover TEXT);
--> statement-breakpoint
CREATE INDEX artists ON releases(handle,created);
--> statement-breakpoint
CREATE TABLE connections(session TEXT, provider TEXT, state TEXT UNIQUE, verifier TEXT, access TEXT, expires INTEGER, PRIMARY KEY(session,provider));
