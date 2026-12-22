# mcp-status-band

A Claude Code mod that shows the connection status of your three most-used MCP servers on a line under your status line, just below the prompt box.

```
[Opus 5.5] 30% ctx | $2.42 this session
⏺ MCP  ● grafana ▰▰▰▰▰ 412  │ ● buildkite ▰▱▱▱▱ 120  │ ◆ Slack needs sign-in 114
```

- **Status dot:** green `●` connected, amber `◆` needs sign-in, red `✕` failed, grey `◌` connecting, `○` off. A server that isn't connected also shows the state in words.
- **Usage meter and count:** how often you've called each server's tools, against your busiest server.
- **Fits the width:** on narrower terminals the meters drop, then the counts; below about 45 columns the line is left out.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install mcp-status-band --marketplace joelbandi/mcpstatusbar
```

Answer `y` to add the marketplace, then pick a scope (user scope is first; press Enter).

From a shell:

```
claude plugin install mcp-status-band --marketplace joelbandi/mcpstatusbar
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `joelbandi/mcpstatusbar`, then **Add plugin**.

## How "most used" is worked out

- Every MCP tool call (`mcp__<server>__<tool>`) adds one to that server's count. Counts are kept across sessions.
- On the first session after an install, reinstall or update, the mod counts the MCP calls already in your kept Claude Code transcripts (`~/.claude/projects/*/*.jsonl`, or under `CLAUDE_CONFIG_DIR`), so the ranking is right from the start. This runs in the background and only reads local files; nothing leaves your machine.
- Run `/mcp-band-reseed` any time to recount from your transcripts.

Until there's any history, the first three servers in your `/mcp` list are shown.

## Notes

- The line is added to the status line area, so it shows in the terminal. If Claude Code can only spare one row for the status line (for example while a task list needs the space in fullscreen), the line is left out until there's room again.
- Transcripts only go back as far as Claude Code keeps them (30 days by default, `cleanupPeriodDays`).

## Development

```
claude plugin validate .
claude plugin test .
```

Run it from this folder without installing: `claude --plugin-dir .`

## License

MIT
