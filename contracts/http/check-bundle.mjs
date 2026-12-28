import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

function checkBundle(contractDir) {
  const bundle = JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        'contracts/http/redocly.yaml',
        `contracts/http/${contractDir}/openapi.yaml`,
        '--ext',
        'json',
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )

  const bundleId = `${contractDir}/openapi.json`
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  const validators = new Map()
  for (const name of Object.keys(bundle.components.schemas)) {
    const ref = `${bundleId}#/components/schemas/${name}`
    try {
      const validate = ajv.getSchema(ref)
      assert.ok(validate, 'Bundled schema fragment did not resolve')
      validators.set(name, validate)
    } catch (cause) {
      throw new Error(`Cannot compile OpenAPI schema ${ref}`, { cause })
    }
  }
  return validators
}

function checkExamples(examplesPath, validators, label) {
  const examples = JSON.parse(readFileSync(new URL(examplesPath, import.meta.url), 'utf8'))
  for (const { name, schema, value, valid } of examples) {
    const validate = validators.get(schema)
    assert.ok(validate, `${name}: unknown schema ${schema}`)
    assert.equal(validate(value), valid, `${name} (${schema}): ${JSON.stringify(validate.errors)}`)
  }
  process.stdout.write(
    `Checked ${examples.length} ${label} examples against the bundled schemas.\n`,
  )
}

checkBundle('v1')
checkExamples('./v2/examples.json', checkBundle('v2'), 'V2 HTTP')
checkExamples('./internal/v2/examples.json', checkBundle('internal/v2'), 'V2 internal HTTP')
