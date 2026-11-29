CREATE TABLE `episode_scripts` (
	`editionDate` text NOT NULL,
	`language` text NOT NULL,
	`version` integer NOT NULL,
	`scriptVersion` text NOT NULL,
	`script` text NOT NULL,
	`verdict` text DEFAULT 'pending' NOT NULL,
	`problems` text DEFAULT '[]' NOT NULL,
	`model` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`editionDate`, `language`, `version`)
);
--> statement-breakpoint
CREATE TABLE `episodes` (
	`editionDate` text NOT NULL,
	`language` text NOT NULL,
	`status` text NOT NULL,
	`scriptVersion` integer,
	`failure` text,
	`problems` text DEFAULT '[]' NOT NULL,
	`durationSec` integer,
	`bytes` integer,
	`audioKey` text,
	`adapter` text,
	`model` text,
	`voices` text DEFAULT '{}' NOT NULL,
	`costMicroUsd` integer DEFAULT 0 NOT NULL,
	`workflowId` text,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`editionDate`, `language`)
);
--> statement-breakpoint
CREATE TABLE `tts_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`editionDate` text NOT NULL,
	`language` text NOT NULL,
	`segmentId` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`unit` text NOT NULL,
	`amount` integer NOT NULL,
	`costMicroUsd` integer DEFAULT 0 NOT NULL,
	`cached` integer DEFAULT false NOT NULL,
	`ok` integer NOT NULL,
	`ms` integer NOT NULL,
	`workflowId` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
