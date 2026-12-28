import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { requireThat } from '@ftw/persistence'

const budget = 20 * 1024 * 1024
export const decoder = new TextDecoder('utf-8', { fatal: true })
export function check(ok: unknown): asserts ok {
  requireThat(ok, 422, 'invalid_sheet')
}

// ZIP32 only. Inspect the entire directory before inflating anything. No extraction to disk.
export function workbookParts(bytes: Buffer) {
  const u16 = (i: number) => bytes.readUInt16LE(i)
  const u32 = (i: number) => bytes.readUInt32LE(i)
  const end = bytes.lastIndexOf(Buffer.from([80, 75, 5, 6]))
  check(end >= 0 && end + 22 + u16(end + 20) === bytes.length && u32(end + 4) === 0)
  const count = u16(end + 10),
    start = u32(end + 16)
  check(count > 0 && count <= 128 && count === u16(end + 8) && start + u32(end + 12) === end)
  const directory = new Map<string, { body: Buffer; method: number; size: number; crc: number }>()
  let pos = start,
    total = 0
  for (let i = 0; i < count; i++) {
    check(u32(pos) === 0x02014b50)
    const flags = u16(pos + 8),
      method = u16(pos + 10),
      crc = u32(pos + 16)
    const packed = u32(pos + 20),
      size = u32(pos + 24),
      nameSize = u16(pos + 28),
      local = u32(pos + 42)
    total += size
    check(
      total <= budget &&
        nameSize > 0 &&
        nameSize <= 512 &&
        (flags & ~0x80e) === 0 &&
        (method === 0 || method === 8),
    )
    check(
      u16(pos + 34) === 0 &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === nameSize,
    )
    const filename = bytes.subarray(pos + 46, pos + 46 + nameSize)
    const name = decoder.decode(filename)
    check(
      !name.startsWith('/') &&
        !/[\\:\0]/.test(name) &&
        !name.split('/').includes('..') &&
        !directory.has(name),
    )
    check(filename.equals(bytes.subarray(local + 30, local + 30 + nameSize)))
    const offset = local + 30 + nameSize + u16(local + 28)
    check(offset + packed <= start && (method === 8 || size === packed))
    directory.set(name, {
      body: bytes.subarray(offset, offset + packed),
      method,
      size,
      crc,
    })
    pos += 46 + nameSize + u16(pos + 30) + u16(pos + 32)
  }
  check(pos === end)
  return (name: string) => {
    const part = directory.get(name)
    if (!part) return
    const data =
      part.method === 0
        ? part.body
        : inflateRawSync(part.body, {
            maxOutputLength: Math.max(1, part.size),
          })
    check(data.length === part.size && crc32(data) === part.crc)
    return decoder.decode(data)
  }
}

export function zip(files: Record<string, string>) {
  const local: Buffer[] = [],
    directory: Buffer[] = []
  let offset = 0
  for (const [name, xml] of Object.entries(files)) {
    const data = Buffer.from(xml),
      packed = deflateRawSync(data)
    const head = Buffer.alloc(30 + name.length)
    head.writeUInt32LE(0x04034b50)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(8, 8)
    head.writeUInt16LE(33, 12)
    head.writeUInt32LE(crc32(data), 14)
    head.writeUInt32LE(packed.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(name.length, 26)
    head.write(name, 30)
    const entry = Buffer.alloc(46 + name.length)
    entry.writeUInt32LE(0x02014b50)
    entry.writeUInt16LE(20, 4)
    head.copy(entry, 6, 4, 30)
    entry.writeUInt32LE(offset, 42)
    entry.write(name, 46)
    local.push(head, packed)
    directory.push(entry)
    offset += head.length + packed.length
  }
  const central = Buffer.concat(directory),
    end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length, 8)
  end.writeUInt16LE(directory.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, central, end])
}
