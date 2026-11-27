CREATE TABLE `hn_verdicts` (
	`canonicalUrl` text PRIMARY KEY NOT NULL,
	`verdict` text NOT NULL,
	`checkedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
