CREATE TABLE `host_sets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `host_sets_name_unique` ON `host_sets` (`name`);--> statement-breakpoint
ALTER TABLE `l4_proxy_hosts` ADD `hostSetId` integer REFERENCES host_sets(id);