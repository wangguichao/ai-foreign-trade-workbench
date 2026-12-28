import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { glyphWidth, subset } from './pdf-font'

// Standard 14 Helvetica / Helvetica-Bold advances for printable ASCII, in 1/1000 em.
const widths = [
  [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
    611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
    222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
  ],
  [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
    611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
    278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
  ],
]
const advance = (c: string, bold: boolean) =>
  widths[Number(bold)][c.charCodeAt(0) - 32] ?? glyphWidth(c)
const clean = (value: string) =>
  value
    .normalize('NFC')
    .replace(/[\s\p{C}]+/gu, ' ')
    .trim()
    .replace(/[^\x20-\x7e]/gu, (c) =>
      glyphWidth(c) ? c : '[U+' + c.codePointAt(0)!.toString(16).toUpperCase() + ']',
    )
const hex = (n: number) => n.toString(16).padStart(4, '0')
const num = (n: number) => Number(n.toFixed(3))
const green = '0.07451 0.32941 0.29412',
  ink = '0.088 0.18 0.18',
  gray = '0.31 0.42 0.41'
const mint = '0.913 0.954 0.937',
  white = '1 1 1',
  line = '0.801 0.864 0.84'
const pageWidth = 595,
  pageHeight = 842,
  margin = 40,
  content = 515
export type Photo = { bytes: Buffer; width: number; height: number }
type Cell = { value: string; width: number; right?: boolean }

function wrap(value: string, width: number, size: number, bold: boolean) {
  const lines: string[] = []
  let text = '',
    used = 0
  for (const word of clean(value).split(/( +)/)) {
    const chars = Array.from(word)
    if (
      text &&
      used + (chars.reduce((sum, c) => sum + advance(c, bold), 0) * size) / 1000 > width
    ) {
      lines.push(text.trimEnd())
      text = ''
      used = 0
    }
    for (const c of chars) {
      if (!text && c === ' ') continue
      const w = (advance(c, bold) * size) / 1000
      if (used + w > width) {
        lines.push(text)
        text = ''
        used = 0
      }
      used += w
      text += c
    }
  }
  if (text || !lines.length) lines.push(text)
  return lines
}

class Objects {
  // Objects 1 and 2 are the catalog and page tree.
  parts = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'), Buffer.alloc(0)]
  add(body: string | Buffer) {
    return this.parts.push(Buffer.from(body)) + ' 0 R'
  }
  stream(data: Buffer, extra = '') {
    return this.add(
      Buffer.concat([
        Buffer.from(`<< /Length ${data.length} ${extra} >>\nstream\n`),
        data,
        Buffer.from('\nendstream'),
      ]),
    )
  }
  chinese(chars: string[]) {
    const ttf = subset(chars)
    const program = this.stream(deflateSync(ttf), '/Filter /FlateDecode /Length1 ' + ttf.length)
    const name = 'FTWSCX+FTWTradeSC'
    const descriptor = this.add(
      `<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [-1002 -549 2413 1323] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 733 /StemV 80 /FontFile2 ${program} >>`,
    )
    const cid = this.add(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} /CIDToGIDMap /Identity /W [1 [${chars.map(glyphWidth).join(' ')}]] >>`,
    )
    let map =
      '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /FTW-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
    for (let i = 0; i < chars.length; i += 100) {
      const group = chars.slice(i, i + 100)
      map +=
        group.length +
        ' beginbfchar\n' +
        group.map((c, j) => `<${hex(i + j + 1)}> <${hex(c.charCodeAt(0))}>`).join('\n') +
        '\nendbfchar\n'
    }
    const unicode = this.stream(
      Buffer.from(map + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'),
    )
    return this.add(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid}] /ToUnicode ${unicode} >>`,
    )
  }
  finish(pages: string[]) {
    this.parts[1] = Buffer.from(
      `<< /Type /Pages /Kids [${pages.join(' ')}] /Count ${pages.length} >>`,
    )
    const pieces = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
    let offset = pieces[0].length
    let xref = `xref\n0 ${this.parts.length + 1}\n0000000000 65535 f \n`
    this.parts.forEach((b, i) => {
      const head = Buffer.from(i + 1 + ' 0 obj\n'),
        tail = Buffer.from('\nendobj\n')
      pieces.push(head, b, tail)
      xref += String(offset).padStart(10, '0') + ' 00000 n \n'
      offset += head.length + b.length + tail.length
    })
    pieces.push(
      Buffer.from(
        xref +
          `trailer\n<< /Size ${this.parts.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
      ),
    )
    return Buffer.concat(pieces)
  }
}

export class TradePdf {
  private pages: string[][] = []
  private ops: string[] = []
  private objects = new Objects()
  private chars = new Map<string, number>()
  private images = new Map<Photo, string>()
  private y = 0
  constructor(
    private brand: string,
    private reference: string,
  ) {}
  private box(x: number, y: number, w: number, h: number, color: string) {
    this.ops.push(`${color} rg ${x} ${num(pageHeight - y - h)} ${w} ${h} re f`)
  }
  private text(
    value: string,
    x: number,
    y: number,
    size: number,
    bold = false,
    color = ink,
    right = false,
  ) {
    const text = clean(value)
    if (right) x -= (Array.from(text).reduce((a, c) => a + advance(c, bold), 0) * size) / 1000
    const runs = text.match(/[\x20-\x7e]+|[^\x20-\x7e]+/gu) ?? []
    this.ops.push(`BT ${color} rg ${num(x)} ${num(pageHeight - y)} Td`)
    for (const run of runs) {
      if (run.charCodeAt(0) < 127) {
        this.ops.push(`/${bold ? 'B' : 'R'} ${size} Tf (${run.replace(/[()\\]/g, '\\$&')}) Tj`)
      } else {
        const codes = Array.from(run, (c) => {
          if (!this.chars.has(c)) this.chars.set(c, this.chars.size + 1)
          return hex(this.chars.get(c)!)
        })
        this.ops.push(`/C ${size} Tf <${codes.join('')}> Tj`)
      }
    }
    this.ops.push('ET')
  }
  page() {
    this.ops = []
    this.pages.push(this.ops)
    this.box(0, 0, pageWidth, 61, green)
    this.box(margin, 21, 4, 20, '0.79 0.88 0.57')
    const brand = wrap(this.brand, 305, 14, true)
    this.text(brand[0] + (brand.length > 1 ? '...' : ''), 55, 36, 14, true, white)
    this.text(this.reference, 555, 35, 9, true, white, true)
    this.y = 81
  }
  private ensure(height: number) {
    if (this.y + height > 777) this.page()
  }
  paragraph(value: string, size = 11, bold = false, color = ink) {
    const step = Math.ceil(size * 1.32)
    for (const row of wrap(value, content, size, bold)) {
      this.ensure(step)
      this.text(row, margin, this.y + size, size, bold, color)
      this.y += step
    }
    this.y += 4
  }
  title(value: string) {
    this.paragraph(value, 25, true, green)
  }
  subtitle(value: string) {
    this.paragraph(value, 10, false, gray)
  }
  section(value: string) {
    this.ensure(66)
    this.y += 12
    this.paragraph(value, 10, true, green)
    this.y += 4
  }
  row(cells: Cell[], style: 'header' | 'field' | 'normal' | 'total' = 'normal', compact = false) {
    const header = style === 'header',
      total = style === 'total'
    const size = header || compact ? 9 : total ? 12 : 10
    const step = compact ? 12 : 15,
      padding = compact ? 6 : 13
    const columns = cells.map(({ value, width }, i) =>
      wrap(value, width - 20, size, header || total || (style === 'field' && i === 0)),
    )
    const max = Math.max(...columns.map((c) => c.length))
    for (let start = 0; start < max;) {
      this.ensure(header ? 58 : step + padding)
      const n = Math.min(max - start, Math.floor((777 - this.y - padding) / step))
      const height = n * step + padding
      let x = margin
      cells.forEach(({ width, right }, i) => {
        const label = style === 'field' && i === 0
        this.box(x, this.y, width, height, header ? green : label || total ? mint : white)
        if (i && !header) this.box(x, this.y, 0.6, height, line)
        columns[i].slice(start, start + n).forEach((v, k) => {
          this.text(
            v,
            right ? x + width - 10 : x + 10,
            this.y + (compact ? 12 : 18) + k * step,
            size,
            header || total || label,
            header ? white : label || total ? green : ink,
            right,
          )
        })
        x += width
      })
      this.y += height
      this.box(margin, this.y, content, 0.6, line)
      start += n
    }
  }
  field(label: string, value: string, compact = false) {
    this.row(
      [
        { value: label, width: 153 },
        { value, width: 362 },
      ],
      'field',
      compact,
    )
  }
  image(photo: Photo | undefined, height: number) {
    this.ensure(height + 10)
    this.box(margin, this.y, content, height, '0.968 0.977 0.97')
    if (photo) {
      let ref = this.images.get(photo)
      if (!ref) {
        ref = this.objects.stream(
          photo.bytes,
          `/Type /XObject /Subtype /Image /Width ${photo.width} /Height ${photo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
        )
        this.images.set(photo, ref)
      }
      const factor = Math.min((content - 24) / photo.width, (height - 24) / photo.height)
      const w = photo.width * factor,
        h = photo.height * factor
      this.ops.push(
        `q ${num(w)} 0 0 ${num(h)} ${num((pageWidth - w) / 2)} ${num(pageHeight - this.y - (height + h) / 2)} cm /I${parseInt(ref)} Do Q`,
      )
    } else {
      this.text('IMAGE ON REQUEST', 243, this.y + height / 2, 10, true, gray)
    }
    this.y += height + 10
  }
  signatures(left: string, right: string) {
    this.ensure(83)
    for (const [x, label] of [
      [margin, left],
      [315, right],
    ] as const) {
      this.box(x, this.y + 53, 240, 0.8, green)
      this.text(label, x, this.y + 69, 9, true, green)
    }
    this.y += 82
  }
  finish() {
    const objects = this.objects
    const regular = objects.add(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    )
    const bold = objects.add(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    )
    const chars = [...this.chars.keys()]
    const extra = chars.length ? '/C ' + objects.chinese(chars) : ''
    const images = [...this.images.values()].map((r) => '/I' + parseInt(r) + ' ' + r).join(' ')
    const resources = objects.add(
      `<< /Font << /R ${regular} /B ${bold} ${extra} >> /XObject << ${images} >> >>`,
    )
    // The footer identifies the rendered content before stamping. The response
    // and audit log separately hash the complete file, including the footer.
    const hash = createHash('sha256').update(JSON.stringify(this.pages))
    for (const part of objects.parts) hash.update(part)
    const digest = hash.digest('hex')
    const pages = this.pages.map((ops, i) => {
      this.ops = ops
      this.box(margin, 794, content, 0.8, line)
      this.text('Content SHA-256   ' + digest, margin, 812, 7, false, gray)
      this.text(`${i + 1}  /  ${this.pages.length}`, 555, 813, 9, true, green, true)
      const stream = objects.stream(Buffer.from(ops.join('\n'), 'ascii'))
      return objects.add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${stream} /Resources ${resources} >>`,
      )
    })
    return objects.finish(pages)
  }
}
