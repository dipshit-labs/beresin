import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'

import { copyFileSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

interface Selection {
  specs: string[]
  absent: string[]
}

const evidence = 'e2e-evidence'

// Raw Playwright errors, HTML, traces and Account pages can contain single-use links.
export default class CIReporter implements Reporter {
  private readonly missing: Set<string>
  private readonly lines: string[]
  private failed = false

  constructor({ specs, absent }: Selection) {
    this.missing = new Set(specs)
    this.lines = [
      `Revision: ${process.env.GITHUB_SHA ?? 'local'}`,
      ...absent.map(file => `Not in this revision: ${file}`),
    ]
    mkdirSync(evidence, { recursive: true })
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const file = basename(test.location.file)
    this.missing.delete(file)
    const line = result.error?.location?.line ?? test.location.line
    this.lines.push(`${result.status}: ${file}:${line} ${test.title}`)
    if (result.status === 'passed') {
      return
    }
    this.failed = true
    if (file === '04-demo-launcher.spec.ts' || file === '06-m04-service-authoring.spec.ts') {
      const screenshot = result.attachments.find(item => item.name === 'screenshot')
      if (screenshot?.path && screenshot.contentType === 'image/png') {
        copyFileSync(screenshot.path, join(evidence, `${file}-${test.location.line}.png`))
      }
    }
  }

  async onEnd(result: FullResult) {
    for (const file of this.missing) {
      this.lines.push(`No tests ran: ${file}`)
    }
    const status = this.failed || this.missing.size > 0 ? 'failed' : result.status
    const report = [...this.lines, `Result: ${status}`, ''].join('\n')
    await writeFile(join(evidence, 'results.txt'), report)
    process.stdout.write(report)
    return { status }
  }
}
