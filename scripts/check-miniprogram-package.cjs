/* Repeatable preflight for the files shipped in the mini-program package. */
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', 'miniprogram')
const limit = 2 * 1024 * 1024
const signatures = {
  '.png': Buffer.from('89504e470d0a1a0a', 'hex'),
  '.jpg': Buffer.from('ffd8ff', 'hex'),
  '.jpeg': Buffer.from('ffd8ff', 'hex'),
  '.gif': Buffer.from('47494638', 'hex'),
}

function filesUnder(directory) {
  const result = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...filesUnder(fullPath))
    else result.push(fullPath)
  }
  return result
}

const files = filesUnder(root)
const total = files.reduce((sum, file) => sum + fs.statSync(file).size, 0)
const mismatches = []
for (const file of files) {
  const extension = path.extname(file).toLowerCase()
  const signature = signatures[extension]
  if (!signature) continue
  const actual = fs.readFileSync(file).subarray(0, signature.length)
  if (!actual.equals(signature)) mismatches.push(path.relative(root, file))
}

console.log(`miniprogram files: ${files.length}`)
console.log(`miniprogram bytes: ${total} (${(total / 1024 / 1024).toFixed(2)} MiB)`)
if (total > limit) {
  console.error(`package exceeds ${limit} bytes (2 MiB)`)
  process.exitCode = 1
}
if (mismatches.length) {
  console.error(`file signature/extension mismatch: ${mismatches.join(', ')}`)
  process.exitCode = 1
}
if (!process.exitCode) console.log('package size and image signatures passed')
