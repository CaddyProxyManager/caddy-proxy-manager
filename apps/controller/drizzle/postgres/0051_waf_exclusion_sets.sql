-- WAF exclusions become sets: several rule ids, paths and client ranges each, and a uuid for URLs.
ALTER TABLE "waf_exclusions" ADD COLUMN IF NOT EXISTS "uuid" text;--> statement-breakpoint
ALTER TABLE "waf_exclusions" ADD COLUMN IF NOT EXISTS "ruleIds" text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "waf_exclusions" ADD COLUMN IF NOT EXISTS "paths" text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "waf_exclusions" ADD COLUMN IF NOT EXISTS "clientIps" text DEFAULT '[]' NOT NULL;--> statement-breakpoint
-- Spelled out rather than json_build_*, whose text has spaces JSON.stringify and SQLite's json_* never write.
UPDATE "waf_exclusions" SET
  "uuid" = gen_random_uuid()::text,
  "ruleIds" = '[' || "ruleId" || ']',
  "paths" = CASE
    WHEN "path" IS NULL OR "path" = '' THEN '[]'
    WHEN right("path", 1) = '*' THEN '[{"type":"prefix","value":' || to_json(left("path", -1))::text || '}]'
    ELSE '[{"type":"exact","value":' || to_json("path")::text || '}]'
  END,
  "clientIps" = CASE WHEN "clientIp" IS NULL OR "clientIp" = '' THEN '[]' ELSE '[' || to_json("clientIp")::text || ']' END
WHERE "uuid" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "waf_exclusions_uuid_unique" ON "waf_exclusions" ("uuid");--> statement-breakpoint
ALTER TABLE "waf_exclusions" DROP COLUMN IF EXISTS "ruleId";--> statement-breakpoint
ALTER TABLE "waf_exclusions" DROP COLUMN IF EXISTS "path";--> statement-breakpoint
ALTER TABLE "waf_exclusions" DROP COLUMN IF EXISTS "clientIp";
