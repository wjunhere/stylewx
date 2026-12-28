import { PRESET_THEMES } from '@stylewx/theme'
import { saveTheme } from '../src/theme-store.js'
import { saveUserComponent } from '../src/component-store.js'
import { brandLearn } from '../src/brand-store.js'
import { withFileLock } from '../src/storage.js'

const prefix = process.argv[2]
if (prefix === 'hold') {
  withFileLock(process.env.STYLEWX_THEMES_PATH!, () => {
    process.send!('locked')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000)
  })
} else {
  process.once('message', () => {
    process.send!('writing')
    for (let i = 0; i < 8; i++) {
      const name = prefix + '-' + i
      saveTheme({ ...PRESET_THEMES[0], name })
      saveUserComponent({ name, template: '<p>' + name + '</p>' })
      brandLearn('sample', name)
    }
  })
  process.send!('ready')
}
