-- Host sets: layer-4 hosts switched on and off together.
CREATE TABLE IF NOT EXISTS "host_sets" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"createdAt" text NOT NULL,
	"updatedAt" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "host_sets_name_unique" ON "host_sets" ("name");
--> statement-breakpoint
ALTER TABLE "l4_proxy_hosts" ADD COLUMN IF NOT EXISTS "hostSetId" integer REFERENCES "public"."host_sets"("id") ON DELETE set null;
