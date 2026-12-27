import spec from '../examples/periodical.srs.json' with { type: 'json' }
import { deriveDesign } from '../lib/agentic/spec/requirements.mjs'

function receipts() {
  const { modules, interactions } = deriveDesign(spec)
  const receipt = modules.find(m => m.prdId === 'PRD-012')
  const uses = interactions.filter(s => s.moduleIds.includes(receipt.id))
  return receipt.title + '  ' + uses.map(s => s.title).join(' / ')
}

console.log('-', receipts())
spec.scenarios.find(s => s.id === 'SCN-002').relatedPrdIds.push('PRD-012')
console.log('+', receipts())
