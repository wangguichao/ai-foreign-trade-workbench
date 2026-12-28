import { Fault, requireThat } from '@ftw/persistence'
import { csvText } from '@ftw/contracts'
import { check, decoder, workbookParts, zip } from './sheet-zip'

export const fileLimit = 5 * 1024 * 1024
export type SheetFile = { originalname: string; buffer: Buffer }
export type Sheet = {
  headers: string[]
  rows: { line: number; cells: string[] }[]
}
const limit = 500
function rowLimit(n: number) {
  requireThat(n <= limit + 1, 422, 'sheet_rows')
}
function csv(input: string) {
  const rows: string[][] = []
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i]
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          value += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else {
        check(ch !== undefined)
        value += ch
      }
    } else if (ch === ',' || ch === '\n' || ch === '\r' || ch === undefined) {
      check(row.length < 128)
      row.push(value)
      value = ''
      closed = false
      if (ch !== ',') {
        if (ch === '\r' && input[i + 1] === '\n') i++
        if (ch !== undefined || row.length > 1 || row[0]) rows.push(row)
        rowLimit(rows.length)
        row = []
      }
    } else if (ch === '"') {
      check(!value && !closed)
      quoted = true
    } else {
      check(!closed)
      value += ch
    }
    check(value.length <= 32767)
  }
  return rows
}
function unescapeXml(text: string) {
  return text.replace(/&(?:amp;|lt;|gt;|quot;|apos;|#(?:\d{1,7}|x[\da-fA-F]{1,6});)?/g, (key) => {
    const names: Record<string, string> = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&apos;': "'",
    }
    if (names[key]) return names[key]
    check(key.startsWith('&#'))
    const n = key[2] === 'x' ? parseInt(key.slice(3, -1), 16) : Number(key.slice(2, -1))
    check(n > 0 && !(n >= 0xd800 && n <= 0xdfff))
    return String.fromCodePoint(n)
  })
}

// Bounded XML subset for OOXML. No DTD, external entities, formula evaluation or DOM expansion.
type Attrs = Record<string, string>
function xml(
  input: string | undefined,
  root: string,
  visit: (tag: string, a: Attrs, parent: string, end: boolean, text: string) => void,
) {
  check(input)
  const stack: { name: string; attrs: Attrs; text: string }[] = []
  const open = /<([A-Za-z_][\w.:-]*)/y
  const attr = /\s+([\w.:-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y
  const close = /<\/([\w.:-]+)\s*>/y
  const tail = /\s*(\/?)>/y
  const local = (name = '') => name.slice(name.lastIndexOf(':') + 1)
  let seen = false,
    i = 0,
    nodes = 0
  while (i < input.length) {
    const top = stack.at(-1)
    if (input[i] !== '<') {
      const next = input.indexOf('<', i)
      const raw = input.slice(i, next < 0 ? input.length : next)
      if (top) top.text += raw
      else check(!raw.trim())
      i += raw.length
      continue
    }
    if ((input.startsWith('<?xml ', i) && !seen) || input.startsWith('<!--', i)) {
      const marker = input[i + 1] === '?' ? '?>' : '-->'
      const next = input.indexOf(marker, i + 2)
      check(next >= 0)
      i = next + marker.length
      continue
    }
    if (input.startsWith('</', i)) {
      close.lastIndex = i
      const match = close.exec(input)
      check(top && match && match[1] === top.name)
      stack.pop()
      visit(local(top.name), top.attrs, local(stack.at(-1)?.name), true, unescapeXml(top.text))
      i = close.lastIndex
      continue
    }
    open.lastIndex = i
    const node = open.exec(input)
    check(node && ++nodes <= 400000 && stack.length < 48)
    const name = node[1],
      attrs: Attrs = Object.create(null)
    if (!top) {
      check(!seen && local(name) === root)
      seen = true
    }
    i = open.lastIndex
    let count = 0
    for (;;) {
      attr.lastIndex = i
      const m = attr.exec(input)
      if (!m) break
      check(++count <= 128 && !(m[1] in attrs))
      attrs[m[1]] = unescapeXml(m[2] ?? m[3])
      i = attr.lastIndex
    }
    tail.lastIndex = i
    const stop = tail.exec(input)
    check(stop)
    i = tail.lastIndex
    visit(local(name), attrs, local(top?.name), false, '')
    if (stop[1]) visit(local(name), attrs, local(top?.name), true, '')
    else stack.push({ name, attrs, text: '' })
  }
  check(seen && !stack.length)
}

function xlsx(bytes: Buffer) {
  const part = workbookParts(bytes)
  let first = ''
  xml(part('xl/workbook.xml'), 'workbook', (tag, a, parent, end) => {
    if (!end && parent === 'sheets' && tag === 'sheet' && !first) {
      check(a['r:id'])
      first = a['r:id']
    }
  })
  check(first)
  const rels = part('xl/_rels/workbook.xml.rels')
  if (rels) {
    let valid = false
    xml(rels, 'Relationships', (tag, a) => {
      if (tag === 'Relationship' && a.Id === first)
        valid =
          (!a.TargetMode || a.TargetMode === 'Internal') &&
          /^(?:\/xl\/)?worksheets\/sheet1\.xml$/.test(a.Target)
    })
    check(valid)
  }
  const shared: string[] = []
  const sst = part('xl/sharedStrings.xml')
  let str = ''
  if (sst)
    xml(sst, 'sst', (tag, a, parent, end, text) => {
      if (tag === 'si') {
        check(parent === 'sst' && shared.length < 100000)
        if (end) shared.push(str)
        else str = ''
      } else if (end && tag === 't' && ['si', 'r'].includes(parent)) {
        str += text
        check(str.length <= 32767)
      }
    })
  const rows: string[][] = []
  let row: string[] | undefined,
    kind: string | undefined,
    raw: string | undefined,
    data = false,
    chars = 0
  xml(part('xl/worksheets/sheet1.xml'), 'worksheet', (tag, a, parent, end, text) => {
    check(tag !== 'f')
    if (tag === 'sheetData' && !end) {
      check(!data && parent === 'worksheet')
      data = true
    }
    if (tag === 'row') {
      check(parent === 'sheetData')
      if (!end) {
        check(a.r === undefined || /^\d+$/.test(a.r))
        const line = a.r === undefined ? rows.length + 1 : Number(a.r)
        check(Number.isInteger(line) && line > rows.length)
        rowLimit(line)
        while (rows.length < line - 1) rows.push([])
        row = []
        rows.push(row)
      } else row = undefined
    } else if (tag === 'c') {
      check(row && parent === 'row')
      if (!end) {
        if (a.r) {
          const ref = /^([A-Z]{1,3})(\d+)$/.exec(a.r)
          check(ref && Number(ref[2]) === rows.length)
          const column = [...ref[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
          check(column > row.length && column <= 128)
          while (row.length < column - 1) row.push('')
        }
        check(row.length < 128)
        kind = a.t ?? 'n'
        check(['inlineStr', 's', 'n', 'str', 'd'].includes(kind))
        raw = undefined
      } else {
        let value = raw ?? ''
        check(value.length <= 32767)
        if (kind === 's') {
          check(/^\d+$/.test(value) && Number(value) < shared.length)
          value = shared[Number(value)]
        } else if (kind === 'n' && value)
          check(
            /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value) &&
              Number.isFinite(Number(value)),
          )
        chars += value.length
        check(chars <= 10 * 1024 * 1024)
        row.push(value)
        kind = undefined
      }
    } else if (end && tag === 'v') {
      check(parent === 'c' && kind !== 'inlineStr' && raw === undefined)
      check(text.length <= 32767)
      raw = text.trim()
    } else if (end && tag === 't' && kind === 'inlineStr' && (parent === 'is' || parent === 'r')) {
      raw = (raw ?? '') + text
      check(raw.length <= 32767)
    }
  })
  return rows
}

export function readSheet(file?: SheetFile): Sheet {
  requireThat(file?.buffer.length && /\.(xlsx|csv)$/i.test(file.originalname), 422, 'invalid_sheet')
  requireThat(file.buffer.length <= fileLimit, 413, 'sheet_size')
  try {
    const table = /\.csv$/i.test(file.originalname)
      ? csv(decoder.decode(file.buffer))
      : xlsx(file.buffer)
    check(table.length > 1)
    const headers = table[0].map((h) => h.trim())
    check(
      headers.some(Boolean) &&
        headers.every((h) => h.length <= 240) &&
        new Set(headers.filter(Boolean)).size === headers.filter(Boolean).length,
    )
    const rows = table
      .slice(1)
      .map((cells, i) => ({ cells: cells.map((v) => v.trim()), line: i + 2 }))
      .filter((r) => r.cells.some(Boolean))
    check(rows.length && table.every((row) => row.every((cell) => !cell.includes('\0'))))
    return { headers, rows }
  } catch (error) {
    if (error instanceof Fault) throw error
    throw new Fault(422, 'invalid_sheet')
  }
}
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const relationships = (list: string[][]) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list
    .map(
      ([type, path], i) =>
        '<Relationship Id="rId' +
        (i + 1) +
        '" Type="' +
        office +
        '/' +
        type +
        '" Target="' +
        path +
        '"/>',
    )
    .join('') +
  '</Relationships>'
const styles =
  '<styleSheet xmlns="' +
  main +
  '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  [0, 1]
    .map(
      (n) =>
        '<xf numFmtId="49" fontId="' +
        n +
        '" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    )
    .join('') +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
function column(n: number): string {
  return (n >= 26 ? column(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26))
}
function escapeXml(v: string) {
  return v
    .replace(/\p{Cc}/gu, (ch) => ('\t\n\r'.includes(ch) ? ch : ''))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;')
}
export function writeSheet(format: 'csv' | 'xlsx', table: string[][]) {
  if (format === 'csv') return Buffer.from(csvText(table))
  const cols = table[0]
    .map((_, i) => {
      const width = Math.min(
        56,
        Math.max(
          18,
          ...table
            .slice(0, 30)
            .map((row) => [...row[i]].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 2)),
        ),
      )
      return (
        '<col min="' +
        (i + 1) +
        '" max="' +
        (i + 1) +
        '" width="' +
        width +
        '" customWidth="1" style="1"/>'
      )
    })
    .join('')
  const rows = table
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map(
            (cell, j) =>
              '<c r="' +
              column(j) +
              (i + 1) +
              '" t="inlineStr" s="' +
              (i ? 1 : 2) +
              '"><is><t xml:space="preserve">' +
              escapeXml(cell) +
              '</t></is></c>',
          )
          .join('') +
        '</row>',
    )
    .join('')
  return zip({
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      [
        ['workbook', 'sheet.main'],
        ['styles', 'styles'],
        ['worksheets/sheet1', 'worksheet'],
      ]
        .map(
          ([file, type]) =>
            '<Override PartName="/xl/' + file + '.xml" ContentType="' + mime + type + '+xml"/>',
        )
        .join('') +
      '</Types>',
    '_rels/.rels': relationships([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml':
      '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      office +
      '"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': relationships([
      ['worksheet', 'worksheets/sheet1.xml'],
      ['styles', 'styles.xml'],
    ]),
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="' +
      main +
      '"><cols>' +
      cols +
      '</cols><sheetData>' +
      rows +
      '</sheetData></worksheet>',
  })
}
