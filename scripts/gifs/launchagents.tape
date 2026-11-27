# Records docs/launchagents-install.gif: the real LaunchAgent install on the
# owner's Mac (plan Step 6), never mocked. Run from the repo root on macOS,
# with the checkout on master:  vhs scripts/gifs/launchagents.tape
# Re-running is safe: the installer restarts the agents and the schedule
# upsert is idempotent. NEWSROOM_REPO may point the agents at another
# checkout (used when recording from a branch worktree).
Output docs/launchagents-install.gif
Set Shell "bash"
Set Width 1200
Set Height 900
Set FontSize 16
Set Theme "Catppuccin Mocha"
Set Framerate 8
Set TypingSpeed 0.03

Hide
Type "export PATH=/opt/homebrew/bin:$PATH PS1='$ ' && clear"
Enter
Show

Type "# 1. In the repo, on master: install (or reinstall) the three agents"
Enter
Type "sh ops/launchd/install.sh"
Enter
Wait+Screen@120s /OLLAMA_NO_CLOUD=1/
Wait+Screen@60s /daily-edition: paused=false/
Sleep 5s

Type "clear"
Enter
Type "# 2. Any time later: check the state without changing anything"
Enter
Type "sh ops/launchd/install.sh --check"
Enter
Wait+Screen@60s /daily-edition: paused=false/
Sleep 3s
Type "ls ~/Library/LaunchAgents | grep newsroom"
Enter
Sleep 2s
Type "# Web UI: http://localhost:8233   To remove: sh ops/launchd/install.sh --uninstall"
Sleep 5s
