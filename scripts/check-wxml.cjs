const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', 'miniprogram')
const files = []

function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) collect(target)
    else if (entry.isFile() && entry.name.endsWith('.wxml')) files.push(target)
  }
}

collect(root)
const failures = []
for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, index) => {
    if ((line.match(/"/g) || []).length % 2 !== 0) {
      failures.push(`${path.relative(root, file)}:${index + 1}: unbalanced double quote`)
    }
    for (const directive of ['wx:if', 'wx:elif']) {
      if (line.includes(`${directive}=`) && !new RegExp(`${directive}="\\{\\{.*?\\}\\}"`).test(line)) {
        failures.push(`${path.relative(root, file)}:${index + 1}: malformed ${directive}`)
      }
    }
  })
}

if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`WXML checks passed (${files.length} files)`)
