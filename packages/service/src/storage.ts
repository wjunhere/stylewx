import { randomUUID } from 'node:crypto'
import { accessSync, closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { tryLock } from 'fs-native-extensions'
import { serviceError } from './errors.js'

// 锁定独立文件，目标 rename 后锁仍有效。不能删除锁文件，否则等待者可能锁住旧 inode。
// 进程退出时系统释放锁，无需按时间猜测持有者是否存活。
export function withFileLock<T>(file: string, operation: () => T): T {
  mkdirSync(dirname(file), { recursive: true })
  const fd = openSync(join(dirname(file), '.' + basename(file) + '.lock'), 'a+', 0o600)
  try {
    const deadline = performance.now() + 5000
    const wait = new Int32Array(new SharedArrayBuffer(4))
    while (!tryLock(fd)) {
      if (performance.now() >= deadline) throw new Error('等待写锁超时：' + file)
      Atomics.wait(wait, 0, 0, 10)
    }
    return operation()
  } finally {
    closeSync(fd)
  }
}

/** 调用方持锁。只替换普通文件，避免把软链接本身或只读文件换掉。 */
export function atomicWrite(file: string, contents: string | Buffer): void {
  const old = lstatSync(file, { throwIfNoEntry: false })
  if (old) {
    if (!old.isFile()) throw new Error('拒绝替换非普通文件：' + file)
    accessSync(file, constants.W_OK)
  }
  const temp = join(dirname(file), '.' + randomUUID() + '.tmp')
  const fd = openSync(temp, 'wx', old ? old.mode & 0o777 : 0o600)
  try {
    try {
      writeFileSync(fd, contents)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

export function readOptional(file: string): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !lstatSync(file, { throwIfNoEntry: false })) return
    throw new Error(`读取失败：${file}（${(error as NodeJS.ErrnoException).code ?? '编码错误'}）`, { cause: error })
  }
}

export function readStore<T>(file: string, decode: (input: unknown) => T, empty: T): T {
  const raw = readOptional(file)
  if (raw === undefined) return empty
  try {
    return decode(JSON.parse(raw))
  } catch {
    throw serviceError('store_corrupted', '存储文件格式错误：' + file, '请保留原件，检查 JSON 和条目格式，或从备份恢复。')
  }
}

export function writeStore(file: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2)
  if (lstatSync(file, { throwIfNoEntry: false })) {
    const backup = join(dirname(file), '.' + basename(file) + '.stylewx.bak')
    atomicWrite(backup, readFileSync(file))
  }
  atomicWrite(file, json)
}

export function uniqueNames(items: { name: string }[]): boolean {
  return new Set(items.map(item => item.name)).size === items.length
}
