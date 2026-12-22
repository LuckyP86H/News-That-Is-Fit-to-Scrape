# Podcast sound experiments, paused 2026-12-22

Prototypes kept so the work can resume. Nothing in the pipeline uses them; what each one showed
is in [`../podcast-conversation-format.md`](../podcast-conversation-format.md). They read a run
folder outside the repository, `<dir>/<run>/turns.json`: a list of
`{seg, segKind, speaker, kind, text}`. Real scripts and audio stay out of this public repository.

- `delivery_pass.py <dir> <run> <en|zh>`: a model marks pauses, pace and reply timing from
  meaning, and code checks that no word changed. Rejected by ear ("still sounds performed").
- `pause_spread.py <dir> <name>=<file.mp3> ...`: how uniform the pauses are over whole episodes.
- `two_host_dialogue.py <dir> <run> <en|zh> <voice A> <voice B> [--go]`: both hosts in one
  ElevenLabs request per section. Never run with `--go`, which spends money; without it, it prints
  the sections and the price.
