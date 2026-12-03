import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'public', 'ocr')
await mkdir(path.join(output, 'core'), { recursive: true })
await mkdir(path.join(output, 'lang'), { recursive: true })
await mkdir(path.join(output, 'lang-lstm'), { recursive: true })
await copyFile(path.join(root, 'node_modules/tesseract.js/dist/tesseract.min.js'), path.join(output, 'tesseract.min.js'))
await copyFile(path.join(root, 'node_modules/tesseract.js/dist/tesseract.min.js.map'), path.join(output, 'tesseract.min.js.map'))
await copyFile(path.join(root, 'node_modules/tesseract.js/dist/tesseract.min.js.LICENSE.txt'), path.join(output, 'tesseract.min.js.LICENSE.txt'))
await copyFile(path.join(root, 'node_modules/tesseract.js/dist/worker.min.js'), path.join(output, 'worker.min.js'))
const core = path.join(root, 'node_modules/tesseract.js-core')
for (const name of await readdir(core)) {
  if (/^tesseract-core.*\.wasm(?:\.js)?$/.test(name)) await copyFile(path.join(core, name), path.join(output, 'core', name))
}
await copyFile(path.join(root, 'node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz'), path.join(output, 'lang', 'eng.traineddata.gz'))
await copyFile(path.join(root, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), path.join(output, 'lang-lstm', 'eng.traineddata.gz'))
console.log('Local OCR browser module, worker, engine and English language assets prepared.')
