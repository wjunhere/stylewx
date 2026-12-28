import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export function installArtifact(repoRoot, work, manifest) {
  execFileSync(`pnpm --filter "@stylewx/mcp-server..." pack --pack-destination "${work}"`, {
    cwd: repoRoot,
    shell: true,
    stdio: 'pipe',
  })
  const tarballs = readdirSync(work).filter((file) => file.endsWith('.tgz'))
  const packages = [manifest.name, ...Object.keys(manifest.dependencies).filter((n) => n.startsWith('@stylewx/'))]
  const dependencies = {}
  for (const name of packages) {
    const file = name.slice(1).replace('/', '-') + '-' + manifest.version + '.tgz'
    assert.ok(tarballs.includes(file), '缺少本次打包的 ' + file)
    dependencies[name] = 'file:./' + file
  }
  writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true, dependencies }))
  // 第三方依赖可联网安装，内部包禁止从 registry 补齐。
  writeFileSync(join(work, '.npmrc'), '@stylewx:registry=http://127.0.0.1:1/\n')
  execFileSync('npm install --ignore-scripts --prefer-offline --no-audit --no-fund --fetch-retries=1', {
    cwd: work, shell: true, stdio: 'inherit', timeout: 180_000,
  })
  const lock = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8'))
  for (const name of packages) {
    const entry = lock.packages['node_modules/' + name]
    assert.equal(entry.resolved, dependencies[name].replace('file:./', 'file:'))
  }
  console.log('  ✓ 已从本地 tarball 安装 ' + packages.length + ' 个包')
  return join(work, 'node_modules', manifest.name)
}
