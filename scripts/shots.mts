import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bySel, byText, clickControl, pointerAway, type Pilot } from '@miorin/dsh-plugin-shots'

const lines = (count: number, line: (index: number) => string) => Array.from({ length: count }, (_, i) => line(i)).join('\n') + '\n'
const files: Record<string, string> = {
  'src/app.ts': lines(420, i => `export const step${i} = ${i}`),
  'src/server/router.ts': lines(260, i => `export const route${i} = '/v1/${i}'`),
  'src/server/session.ts': lines(180, i => `export const session${i} = ${i}`),
  'src/ui/panel.tsx': lines(310, i => `export const Panel${i} = () => <p>${i}</p>`),
  'src/ui/theme.css': lines(140, i => `.tone-${i} { order: ${i}; }`),
  'crates/core/src/lib.rs': lines(360, i => `pub const LIMIT_${i}: usize = ${i};`),
  'scripts/release.py': lines(90, i => `STEP_${i} = ${i}`),
  'package.json': `${JSON.stringify({ name: 'demo', private: true }, null, 2)}\n`,
}
const panel = bySel('.dsh-iceberg-page')

export default {
  locales: ['zh', 'en'],
  async seed({ workspace }) {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(workspace, path, '..'), { recursive: true })
      await writeFile(join(workspace, path), content)
    }
  },
  scenes: [{
    id: 'main',
    async capture(page, { pick }) {
      if (!await page.eval(`Boolean(${panel})`)) {
        await clickControl(page, bySel('button[data-sidebar-right-expand]'), 'Open right sidebar')
        await clickControl(page, byText(pick('冰山一角', 'Tip of the iceberg'), '[data-sidebar-right-guide-entry]'), 'Iceberg guide card')
      }
      await pointerAway(page)
      const witness = await page.waitFor(`(() => {
        const root = ${panel}
        const rows = [...(root?.querySelectorAll('.dsh-iceberg-row-name') ?? [])].map(row => row.innerText.trim())
        const languages = [...(root?.querySelectorAll('.dsh-iceberg-lang-chip') ?? [])].map(chip => chip.innerText.trim().split('\\n')[0])
        if (rows.length < 3 || languages.length < 3 || root.querySelector('.dsh-iceberg-loading-row')) return false
        return { rows, languages }
      })()`, 30_000)
      return { finder: panel, frame: [bySel('.dsh-iceberg-summary'), `[...document.querySelectorAll('.dsh-iceberg-row')].at(-1)`], padding: 4, witness }
    },
  }],
} satisfies Pilot
