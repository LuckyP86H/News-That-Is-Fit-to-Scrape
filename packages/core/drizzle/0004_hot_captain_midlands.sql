ALTER TABLE `summaries` ADD `category` text DEFAULT 'industry' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `significance` text DEFAULT 'notable' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `whyItMattersEn` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `whyItMattersZh` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `summaries` ADD `vocabularyVerdicts` text DEFAULT '[]' NOT NULL;