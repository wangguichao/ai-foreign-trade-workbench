import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

// Only the bundled, static 1000-em TrueType face is read. It has long loca offsets,
// decomposed glyphs, a Unicode format 4 cmap and no hint or layout dependencies.
function loadFace() {
  const bytes = brotliDecompressSync(readFileSync(join(__dirname, '../src/trade-sc.ttf.br')))
  const tables = new Map<string, Buffer>()
  for (let i = 0; i < bytes.readUInt16BE(4); i++) {
    const p = 12 + 16 * i,
      start = bytes.readUInt32BE(p + 8)
    tables.set(
      bytes.toString('ascii', p, p + 4),
      bytes.subarray(start, start + bytes.readUInt32BE(p + 12)),
    )
  }
  const cmap = tables.get('cmap')!
  const sub = cmap.subarray(cmap.readUInt32BE(8))
  const segmentBytes = sub.readUInt16BE(6)
  const ids = new Uint16Array(65536)
  for (let p = 14; p < 14 + segmentBytes; p += 2) {
    const start = sub.readUInt16BE(p + segmentBytes + 2),
      end = sub.readUInt16BE(p)
    const delta = sub.readInt16BE(p + 2 * segmentBytes + 2)
    const offset = p + 3 * segmentBytes + 2,
      range = sub.readUInt16BE(offset)
    for (let code = start; code <= end; code++) {
      const gid = range ? sub.readUInt16BE(offset + range + 2 * (code - start)) : code
      if (gid) ids[code] = gid + delta
    }
  }
  const metrics = tables.get('hmtx')!,
    count = tables.get('hhea')!.readUInt16BE(34)
  const width = (gid: number) => metrics.readUInt16BE(Math.min(gid, count - 1) * 4)
  return { tables, ids, width, metrics, count }
}
let loaded: ReturnType<typeof loadFace> | undefined
const face = () => (loaded ??= loadFace())
export function glyphWidth(char: string) {
  const { ids, width } = face()
  const gid = ids[char.codePointAt(0)!]
  return gid ? width(gid) : 0
}

function checksum(b: Buffer) {
  let sum = 0
  for (let i = 0; i < b.length; i += 4) sum = (sum + b.readUInt32BE(i)) >>> 0
  return sum
}
// Rebuild sfnt directory, table checksums and global checksum for this PDF's glyphs only.
function sfnt(tables: Map<string, Buffer>) {
  const n = tables.size,
    log = Math.floor(Math.log2(n)),
    dir = Buffer.alloc(12 + n * 16)
  dir.writeUInt32BE(0x10000)
  dir.writeUInt16BE(n, 4)
  dir.writeUInt16BE(16 << log, 6)
  dir.writeUInt16BE(log, 8)
  dir.writeUInt16BE(n * 16 - (16 << log), 10)
  let offset = dir.length,
    p = 12,
    head = 0
  const parts = [dir]
  for (const name of [...tables.keys()].sort()) {
    const data = tables.get(name)!
    const part = Buffer.concat([data], (data.length + 3) & ~3)
    if (name === 'head') {
      head = offset
      part.writeUInt32BE(0, 8)
    }
    dir.write(name, p)
    dir.writeUInt32BE(checksum(part), p + 4)
    dir.writeUInt32BE(offset, p + 8)
    dir.writeUInt32BE(data.length, p + 12)
    parts.push(part)
    p += 16
    offset += part.length
  }
  const out = Buffer.concat(parts)
  out.writeUInt32BE((0xb1b0afba - checksum(out)) >>> 0, head + 8)
  return out
}
export function subset(chars: string[]) {
  const { tables, ids, width, metrics, count } = face()
  const glyf = tables.get('glyf')!,
    loca = tables.get('loca')!
  const glyphs = [0, ...chars.map((c) => ids[c.charCodeAt(0)])]
  const offsets = Buffer.alloc(4 * (glyphs.length + 1)),
    hmtx = Buffer.alloc(4 * glyphs.length)
  let end = 0
  const outlines = glyphs.map((gid, i) => {
    const data = glyf.subarray(loca.readUInt32BE(4 * gid), loca.readUInt32BE(4 * gid + 4))
    end += data.length
    offsets.writeUInt32BE(end, (i + 1) * 4)
    hmtx.writeUInt16BE(width(gid), i * 4)
    const bearing = gid < count ? 4 * gid + 2 : 4 * count + 2 * (gid - count)
    hmtx.writeInt16BE(metrics.readInt16BE(bearing), i * 4 + 2)
    return data
  })
  const maxp = Buffer.from(tables.get('maxp')!),
    hhea = Buffer.from(tables.get('hhea')!)
  maxp.writeUInt16BE(glyphs.length, 4)
  hhea.writeUInt16BE(glyphs.length, 34)
  // PDF Identity-H maps CIDs directly to these glyph indices. Include a Unicode
  // cmap as well for readers which validate the embedded TrueType program.
  const cmap = Buffer.alloc(28 + 12 * chars.length)
  cmap.writeUInt16BE(1, 2)
  cmap.writeUInt16BE(3, 4)
  cmap.writeUInt16BE(10, 6)
  cmap.writeUInt32BE(12, 8)
  cmap.writeUInt16BE(12, 12)
  cmap.writeUInt32BE(cmap.length - 12, 16)
  cmap.writeUInt32BE(chars.length, 24)
  chars
    .map((c, i) => ({ code: c.charCodeAt(0), gid: i + 1 }))
    .sort((a, b) => a.code - b.code)
    .forEach(({ code, gid }, i) => {
      cmap.writeUInt32BE(code, 28 + 12 * i)
      cmap.writeUInt32BE(code, 32 + 12 * i)
      cmap.writeUInt32BE(gid, 36 + 12 * i)
    })
  return sfnt(
    new Map([
      ['head', tables.get('head')!],
      ['name', tables.get('name')!],
      ['post', tables.get('post')!],
      ['OS/2', tables.get('OS/2')!],
      ['maxp', maxp],
      ['hhea', hhea],
      ['hmtx', hmtx],
      ['loca', offsets],
      ['glyf', Buffer.concat(outlines)],
      ['cmap', cmap],
    ]),
  )
}
