import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const bundle = JSON.parse(
  execFileSync(
    process.execPath,
    [
      redocly,
      'bundle',
      '--config',
      'contracts/http/redocly.yaml',
      'contracts/http/v1/openapi.yaml',
      '--ext',
      'json',
      '--component-renaming-conflicts-severity=error',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  ),
)

const bundleId = 'openapi.json'
const ajv = new Ajv2020({ strict: false })
addFormats(ajv)
ajv.addSchema(bundle, bundleId)

for (const name of Object.keys(bundle.components.schemas)) {
  const ref = `#/components/schemas/${name}`
  try {
    assert.ok(ajv.getSchema(`${bundleId}${ref}`), 'Bundled schema fragment did not resolve')
  } catch (cause) {
    throw new Error(`Cannot compile OpenAPI schema ${ref}`, { cause })
  }
}
