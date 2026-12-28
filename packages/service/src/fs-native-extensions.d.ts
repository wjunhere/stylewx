// 1.6.0 在 Linux Node 20 加载时段错误。兼容版 1.5.5 不附类型，仅声明用到的签名。
declare module 'fs-native-extensions' {
  export function tryLock(fd: number): boolean
}
