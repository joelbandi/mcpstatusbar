import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const SERVERS = [
  { name: 'grafana', scope: 'user', state: 'connected' },
  { name: 'claude.ai Slack', scope: 'claudeai', state: 'needs-auth' },
] as const

const OWN = '\u001b[2m[Opus] 30% ctx | $2.42 this session\u001b[0m'
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '')

const statusLine = (columns: number, maxRows = 5) =>
  ({
    plugin: 'engine',
    component: 'StatusLine',
    requestId: 'status',
    surface: 'terminal',
    props: { text: OWN, isManaged: false, isWorking: false, maxRows, columns },
  }) as never

const seed = (on: Parameters<TestBody>[1]) => {
  on('state.get', (_, e) =>
    String(e.plugin) === 'engine'
      ? { value: { value: SERVERS, version: 1 } }
      : { value: { value: { grafana: 12 }, version: 1 } },
  )
  // The engine beneath the mod: it draws the text it is handed, styles taken off.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{plain((e.props as { text: string }).text)}</Text>
  })
}

for (const [columns, shows] of [
  [120, /grafana ▰+▱* 12/],
  [50, /grafana 12/],
  [46, /grafana\s+│/],
] as const) {
  test(`at ${columns} columns the band is a line of its own under the status line`, async ($, on) => {
    seed(on)
    const ui = await $.ui.mount(statusLine(columns))
    const [own, band] = ((await ui.find({ type: 'Text', text: /30% ctx/ }))?.text ?? '').split('\n')

    expect(own).toBe('[Opus] 30% ctx | $2.42 this session')
    expect(band?.startsWith('⏺ MCP')).toBe(true)
    expect(band).toMatch(shows)
    expect(band).toContain('needs sign-in')
    await ui.unmount()
  })
}

test('with no row to spare the status line is left as it was', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount(statusLine(120, 1))
  expect((await ui.find({ type: 'Text', text: /ctx/ }))?.text).toBe('[Opus] 30% ctx | $2.42 this session')
  await ui.unmount()
})
