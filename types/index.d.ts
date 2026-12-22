/** MCP tool calls per server, keyed by the server's name as tool names spell it (`claude_ai_Slack`). */
export type UsageCounts = Record<string, number>

declare module 'claude-code' {
  interface PluginState {
    'mcp-status-band': { counts: UsageCounts }
  }
}
