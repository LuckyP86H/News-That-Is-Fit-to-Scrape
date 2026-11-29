CREATE TABLE `episode_scripts` (
	`date` text NOT NULL,
	`language` text NOT NULL,
	`scriptVersion` text NOT NULL,
	`script` text NOT NULL,
	`verdict` text DEFAULT 'unchecked' NOT NULL,
	`problems` text DEFAULT '[]' NOT NULL,
	`model` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`date`, `language`, `scriptVersion`)
);
--> statement-breakpoint
CREATE TABLE `episodes` (
	`date` text NOT NULL,
	`language` text NOT NULL,
	`status` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`meta` text,
	`adapter` text,
	`model` text,
	`costUsd` real DEFAULT 0 NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`date`, `language`)
);
--> statement-breakpoint
CREATE TABLE `tts_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`language` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`unit` text NOT NULL,
	`amount` real NOT NULL,
	`costUsd` real NOT NULL,
	`ms` integer NOT NULL,
	`ok` integer NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `summaries` ADD `whyEn` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `whyZh` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `category` text;--> statement-breakpoint
ALTER TABLE `summaries` ADD `importance` integer;