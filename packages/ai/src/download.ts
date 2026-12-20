import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { get as secureGet } from 'node:https'
import { get } from 'node:http'
import { AiError } from './config'
import { maxImage } from './http'

const forbidden = new BlockList()
// Non-public IPv4 network prefixes, specified by octet and prefix length.
for (const [prefix, bits] of [
  [[0], 8],
  [[10], 8],
  [[100, 64], 10],
  [[127], 8],
  [[169, 254], 16],
  [[172, 16], 12],
  [[192], 24],
  [[192, 0, 2], 24],
  [[192, 88, 99], 24],
  [[192, 168], 16],
  [[198, 18], 15],
  [[198, 51, 100], 24],
  [[203, 0, 113], 24],
  [[224], 3],
] as const)
  forbidden.addSubnet([...prefix, 0, 0, 0].slice(0, 4).join('.'), bits)
const unicast = new BlockList()
unicast.addSubnet('2000::', 3, 'ipv6')
forbidden.addSubnet('2001::', 23, 'ipv6')
forbidden.addSubnet('2001:db8::', 32, 'ipv6')
forbidden.addSubnet('2002::', 16, 'ipv6')

export async function download(value: string, signal: AbortSignal, testLoopback = false) {
  const url = URL.parse(value)
  const local = testLoopback && url?.hostname === '127.0.0.1'
  if (
    !url ||
    url.username ||
    url.password ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw new AiError('ai_url')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const records = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true })
  for (const { address, family } of records) {
    if (
      !local &&
      (family === 4
        ? forbidden.check(address)
        : !unicast.check(address, 'ipv6') || forbidden.check(address, 'ipv6'))
    )
      throw new AiError('ai_url')
  }
  // Pin the checked address; keep the original hostname for TLS and never follow redirects.
  const target = records.find((r) => r.family === 4) ?? records[0]
  if (!target) throw new AiError('ai_url')
  return new Promise<Buffer>((resolve, reject) => {
    const request = url.protocol === 'https:' ? secureGet : get
    request(
      url,
      {
        signal,
        agent: false,
        family: target.family,
        lookup: (_host, _opts, callback) => callback(null, target.address, target.family),
      },
      (res) => {
        res.on('error', reject)
        if (res.statusCode !== 200) {
          reject(new AiError('ai_url'))
          res.destroy()
          return
        }
        let bytes = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length
          if (bytes > maxImage) {
            reject(new AiError('ai_size'))
            res.destroy()
          } else chunks.push(chunk)
        })
        res.on('end', () => resolve(Buffer.concat(chunks)))
      },
    ).on('error', reject)
  })
}
