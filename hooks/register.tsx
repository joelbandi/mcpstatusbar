import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { UsageCounts } from '../types'

const STORE_KEY = 'counts'
const SEEDED_KEY = 'seeded'
const CHUNK = 4 * 1024 * 1024
// A tool_use block as transcripts record it; group 1 is the server.
const CALL = /"type":"tool_use","id":"[^"]*","name":"mcp__([A-Za-z0-9_-]+?)__/g
const TOP = 3

const counts = atom({ plugin: 'mcp-status-band', key: 'counts' } as const, {} as UsageCounts)
const servers = atom({ plugin: 'engine', key: 'servers' } as const, undefined)

// Tool names spell a server `mcp__<server>__<tool>`, with every character
// outside [A-Za-z0-9_-] turned into `_`; /mcp lists the raw name.
const toolKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_')

// `claude.ai Claude Docs` -> `Claude Docs`, `plugin:buildkite-tools:buildkite` -> `buildkite`.
const shortName = (name: string) =>
  name
    .replace(/^claude\.ai /, '')
    .replace(/^plugin:[^:]+:/, '')
    .replace(/_MCP$| MCP$/, '')
    .replace(/_/g, ' ')

// SGR styles: the status line's text is the one place that draws escape
// sequences, and drawing the band as that text lets the engine lay out the row.
const ESC = '\u001b['
const sgr = (codes: string, text: string) => `${ESC}${codes}m${text}${ESC}0m`
const CLAUDE = '38;5;173'
const GREEN = '32'
const AMBER = '33'
const RED = '31'
const GREY = '90'

const STATE_LOOK = {
  connected: { dot: '●', color: GREEN, label: '' },
  pending: { dot: '◌', color: GREY, label: 'connecting' },
  failed: { dot: '✕', color: RED, label: 'failed' },
  'needs-auth': { dot: '◆', color: AMBER, label: 'needs sign-in' },
  disabled: { dot: '○', color: GREY, label: 'off' },
} as const

// What a terminal shows of a styled line: SGR styles and OSC 8 links take no cells.
// eslint-disable-next-line no-control-regex
const visible = (text: string) => text.replace(/\u001b\[[0-9;]*m|\u001b\]8;[^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')

type Chip = { styled: string; width: number }

type Detail = 'meter' | 'count' | 'bare'

const BAR_CELLS = 5

// Share of the busiest server's calls, as a small meter: ▰▰▰▱▱.
const meter = (n: number, most: number) => {
  const filled = most > 0 && n > 0 ? Math.max(1, Math.round((n / most) * BAR_CELLS)) : 0
  return { filled: '▰'.repeat(filled), empty: '▱'.repeat(BAR_CELLS - filled) }
}

const compact = (n: number) =>
  n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`

/**
 * Counts past MCP calls per server across every kept transcript
 * (~/.claude/projects/<project>/<session>.jsonl), read in ranges since a
 * transcript can pass the 4 MiB a single read allows.
 */
async function scanTranscripts($: EngineInterface): Promise<UsageCounts> {
  const home = (await $.env.get('HOME')) ?? ''
  const root = `${(await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`}/projects`
  const found: UsageCounts = {}
  if (!(await $.fs.exists(root))) {
    return found
  }

  for (const project of await $.fs.list(root)) {
    if (project.kind !== 'dir') continue
    const dir = `${root}/${project.name}`
    for (const file of await $.fs.list(dir)) {
      if (file.kind !== 'file' || !file.name.endsWith('.jsonl')) continue
      let carry = ''
      for (let offset = 0; offset < file.size; offset += CHUNK) {
        const text = carry + (await $.fs.read(`${dir}/${file.name}`, { offset, length: CHUNK }))
        // Keep the unfinished last line for the next chunk, so no match is cut in two.
        const cut = text.lastIndexOf('\n')
        const whole = cut === -1 ? '' : text.slice(0, cut)
        carry = cut === -1 ? text : text.slice(cut + 1)
        for (const m of whole.matchAll(CALL)) {
          const key = m[1]!
          found[key] = (found[key] ?? 0) + 1
        }
      }
      for (const m of carry.matchAll(CALL)) {
        const key = m[1]!
        found[key] = (found[key] ?? 0) + 1
      }
    }
  }

  return found
}

/**
 * Names this install: its folder and when its manifest was written. A
 * reinstall or an update writes the files again, so the value changes and
 * the seed runs again; the store, kept under the user's config, outlives an
 * uninstall and so cannot say this alone.
 */
async function installId($: EngineInterface): Promise<string> {
  const manifest = await $.fs.stat(`${$.plugin.root}/.claude-plugin/plugin.json`)

  return `${$.plugin.root}@${manifest.mtimeMs}`
}

/** Folds a scan into the stored counts, the higher count winning, as both see this session's calls. */
async function seed($: EngineInterface): Promise<UsageCounts> {
  const install = await installId($)
  const scanned = await scanTranscripts($)
  const merged = { ...(((await $.store.get(STORE_KEY)) as UsageCounts | undefined) ?? {}) }
  for (const [key, n] of Object.entries(scanned)) {
    merged[key] = Math.max(merged[key] ?? 0, n)
  }
  await $.store.set(STORE_KEY, merged)
  await $.store.set(SEEDED_KEY, install)
  await update($, counts, () => merged)

  return merged
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const stored = (await $.store.get(STORE_KEY)) as UsageCounts | undefined
    if (stored) {
      await update($, counts, () => stored)
    }
    await $.command.register({
      name: 'mcp-band-reseed',
      description: 'Recount past MCP calls from your transcripts for the MCP status band',
    })
    // Once per install, off the start's path: the scan reads every kept transcript.
    void (async () => {
      if ((await $.store.get(SEEDED_KEY)) !== (await installId($))) {
        await seed($)
      }
    })().catch(() => {})

    return next(e)
  })

  on('command.run', { command: 'mcp-band-reseed' }, async $ => {
    const merged = await seed($)
    const top = Object.entries(merged)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, n]) => `${key} ${n}`)
      .join(', ')

    return { text: `MCP usage recounted: ${top || 'no MCP calls found'}` }
  })

  on('tool.call', ($, e, next) => {
    const parts = e.tool.split('__')
    const key = parts[0] === 'mcp' && parts.length >= 3 ? parts[1] : undefined
    if (key) {
      // Counted off the call's path: a store hiccup never holds up the tool.
      void (async () => {
        const merged = { ...(((await $.store.get(STORE_KEY)) as UsageCounts | undefined) ?? {}) }
        merged[key] = (merged[key] ?? 0) + 1
        await $.store.set(STORE_KEY, merged)
        await update($, counts, () => merged)
      })().catch(() => {})
    }

    return next(e)
  })

  // Under the prompt box: the person's own status line as it was, the band on
  // a line of its own beneath it.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const list = (await read($, servers)) ?? []
    if (list.length === 0) {
      return next(e)
    }

    const used = await read($, counts)
    const top = [...list]
      .map((server, i) => ({ server, i, n: used[toolKey(server.name)] ?? 0 }))
      .sort((a, b) => b.n - a.n || a.i - b.i)
      .slice(0, TOP)
    const most = Math.max(0, ...top.map(t => t.n))

    const band = (detail: Detail): Chip => {
      const parts: string[] = [sgr(`1;${CLAUDE}`, '⏺ MCP')]
      top.forEach(({ server, n }, i) => {
        const look = STATE_LOOK[server.state]
        const isLive = server.state === 'connected'
        const bits = [sgr(look.color, look.dot), sgr(isLive ? '1' : '2', shortName(server.name))]
        if (look.label !== '') bits.push(sgr(look.color, look.label))
        if (detail === 'meter' && n > 0) {
          const bar = meter(n, most)
          bits.push(sgr(isLive ? CLAUDE : GREY, bar.filled) + sgr('2', bar.empty))
        }
        if (detail !== 'bare' && n > 0) bits.push(sgr('2', compact(n)))
        parts.push((i > 0 ? sgr('2', '│') + ' ' : '') + bits.join(' '))
      })
      const styled = parts.join('  ')
      return { styled, width: [...visible(styled)].length }
    }

    const own = e.props.text ?? ''
    const lines = own === '' ? [] : own.split('\n')
    // A line of its own under the person's status line, if the row has one to spare.
    if (lines.length + 1 > e.props.maxRows) {
      return next(e)
    }
    // The row's columns count the setting's padding; keep a margin for it.
    const room = e.props.columns - 4
    const chip = (['meter', 'count', 'bare'] as const).map(band).find(c => c.width <= room)
    if (!chip) {
      return next(e)
    }

    lines.push(chip.styled)
    return next({ ...e, props: { ...e.props, text: lines.join('\n') } })
  })
}
