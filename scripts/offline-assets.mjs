import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function writeOfflineAssets(nitro) {
  const root = nitro.options.output.publicDir
  const dir = join(root, '_nuxt')
  const { id } = JSON.parse(await readFile(join(dir, 'builds/latest.json'), 'utf8'))
  const files = await readdir(dir)
  const assets = files.filter(file => /\.(js|mjs|css|woff2?|png|svg)$/.test(file)).map(file => '/_nuxt/' + file)
  await writeFile(join(root, 'offline-assets.json'), JSON.stringify({ id, assets }))
}
