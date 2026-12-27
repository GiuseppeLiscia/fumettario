// «Cloud» su cartella locale per le prove: stesso interfaccia dei driver di Google Drive, OneDrive e Dropbox.
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function folderStorage(root) {
  const full = (path) => join(root, path)
  const names = async (prefix, wantDirs) => {
    try {
      const entries = await readdir(full(prefix), { withFileTypes: true })
      return entries.filter((e) => (wantDirs ? e.isDirectory() : e.isFile())).map((e) => e.name).sort()
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }
  return {
    listDirs: (prefix) => names(prefix, true),
    listFiles: (prefix) => names(prefix, false),
    async read(path) {
      try {
        return new Uint8Array(await readFile(full(path)))
      } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    },
    async write(path, bytes) {
      await mkdir(dirname(full(path)), { recursive: true })
      const tmp = `${full(path)}.tmp`
      await writeFile(tmp, bytes)
      await rename(tmp, full(path))
    },
    async remove(path) {
      await rm(full(path), { force: true })
    },
    ensureDir: (path) => mkdir(full(path), { recursive: true }),
  }
}
