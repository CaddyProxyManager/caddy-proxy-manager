-- WAF exclusions become sets: several rule ids, paths and client ranges each, and a uuid for URLs. Random v4 here, as SQL cannot make a v7.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_waf_exclusions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text,
	`ruleIds` text DEFAULT '[]' NOT NULL,
	`proxyHostId` integer,
	`dashboard` integer DEFAULT false NOT NULL,
	`paths` text DEFAULT '[]' NOT NULL,
	`target` text,
	`clientIps` text DEFAULT '[]' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`createdBy` integer,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`proxyHostId`) REFERENCES `proxy_hosts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_waf_exclusions`("id", "uuid", "ruleIds", "proxyHostId", "dashboard", "paths", "target", "clientIps", "reason", "createdBy", "createdAt", "updatedAt") SELECT "id", (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))), json_array("ruleId"), "proxyHostId", "dashboard", CASE WHEN "path" IS NULL OR "path" = '' THEN '[]' WHEN substr("path", -1) = '*' THEN json_array(json_object('type', 'prefix', 'value', substr("path", 1, length("path") - 1))) ELSE json_array(json_object('type', 'exact', 'value', "path")) END, "target", CASE WHEN "clientIp" IS NULL OR "clientIp" = '' THEN '[]' ELSE json_array("clientIp") END, "reason", "createdBy", "createdAt", "updatedAt" FROM `waf_exclusions`;--> statement-breakpoint
DROP TABLE `waf_exclusions`;--> statement-breakpoint
ALTER TABLE `__new_waf_exclusions` RENAME TO `waf_exclusions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `waf_exclusions_host_idx` ON `waf_exclusions` (`proxyHostId`);--> statement-breakpoint
CREATE UNIQUE INDEX `waf_exclusions_uuid_unique` ON `waf_exclusions` (`uuid`);
