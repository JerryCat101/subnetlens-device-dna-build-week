# Reference plugin

This directory records the advanced Device DNA Codex skill and MCP workflow used
while designing the integration. It is included for technical review.

It is **not** the judge installation path. The application creates a fresh bearer
token and injects the authenticated loopback endpoint into a one-shot Codex run
after the user explicitly connects. A static `.mcp.json` cannot supply that
per-launch token and should not be installed for the normal walkthrough.

Use the signed application and its in-app **Codex on this PC** connection instead.
