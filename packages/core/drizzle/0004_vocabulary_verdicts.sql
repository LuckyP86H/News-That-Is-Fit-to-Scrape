CREATE TABLE `vocabulary_verdicts` (
	`storyId` integer NOT NULL,
	`promptVersion` text NOT NULL,
	`position` integer NOT NULL,
	`term` text NOT NULL,
	`definitionEn` text NOT NULL,
	`glossZh` text NOT NULL,
	`status` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`checker` text,
	`model` text,
	`checkedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`storyId`, `promptVersion`, `position`),
	FOREIGN KEY (`storyId`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
