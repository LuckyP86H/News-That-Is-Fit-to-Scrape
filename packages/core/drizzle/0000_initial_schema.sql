CREATE TABLE `articles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sourceId` text NOT NULL,
	`canonicalUrl` text NOT NULL,
	`title` text NOT NULL,
	`excerpt` text DEFAULT '' NOT NULL,
	`publishedAt` text,
	`firstSeenAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sourceId`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `articles_canonicalUrl_unique` ON `articles` (`canonicalUrl`);--> statement-breakpoint
CREATE TABLE `editions` (
	`date` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`missingSources` text DEFAULT '[]' NOT NULL,
	`storyCount` integer DEFAULT 0 NOT NULL,
	`publishedAt` text,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `llm_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`storyId` integer,
	`purpose` text NOT NULL,
	`model` text NOT NULL,
	`inputTokens` integer,
	`outputTokens` integer,
	`ms` integer NOT NULL,
	`ok` integer NOT NULL,
	`workflowId` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`storyId`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`feedUrl` text NOT NULL,
	`language` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`etag` text,
	`lastModified` text,
	`lastFetchedAt` text
);
--> statement-breakpoint
CREATE TABLE `stories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`editionDate` text NOT NULL,
	`headline` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `story_articles` (
	`storyId` integer NOT NULL,
	`articleId` integer NOT NULL,
	PRIMARY KEY(`storyId`, `articleId`),
	FOREIGN KEY (`storyId`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`articleId`) REFERENCES `articles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `story_articles_articleId_unique` ON `story_articles` (`articleId`);--> statement-breakpoint
CREATE TABLE `summaries` (
	`storyId` integer NOT NULL,
	`promptVersion` text NOT NULL,
	`headlineEn` text NOT NULL,
	`summaryEn` text NOT NULL,
	`headlineZh` text NOT NULL,
	`summaryZh` text NOT NULL,
	`model` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`storyId`, `promptVersion`),
	FOREIGN KEY (`storyId`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
