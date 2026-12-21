import { editableCopy, hasAftermarketStatement, packId, type ContentRevision } from '@ftw/contracts'
import type { Workspace } from './use-workspace'

type Risk = { message: string; action?: string; fix?: ContentRevision }

export function inspectCopy({ content, edit, preview, product, assets, packs }: Workspace) {
  const risks: Risk[] = []
  if (!content || !product) return risks
  const pack = packs.find((item) => packId(item) === content.pack_version_id)
  if (!pack) risks.push({ message: '行业模板不可用，请重新载入商品' })
  const copy = edit ?? editableCopy(content.payload)
  const text = copy.title + '\n' + copy.body
  const terms = new Set([...(pack?.banned_terms ?? []), ...product.shared_banned_terms])
  function removable(value: string, reason: string) {
    const pattern = new RegExp(value.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'gi')
    const remove = (s: string) => s.replace(pattern, '').replace(/ {2,}/g, ' ').trim()
    risks.push({
      message: reason + '“' + value + '”',
      action: '移除',
      fix: { title: remove(copy.title), body: remove(copy.body) },
    })
  }
  for (const term of terms) {
    if (text.toLowerCase().includes(term.toLowerCase())) removable(term, '包含禁用词')
  }
  for (const word of new Set(text.match(/100%|guaranteed|certified|绝对保证|认证通过/gi))) {
    removable(word, '无依据的承诺或认证')
  }
  if (product.pack_code === 'auto' && product.flags.aftermarket) {
    const declaration = content.evidence_map.find(
      (item) => item.key === 'aftermarket_statement',
    )?.translation
    const statement = /\b(Compatible|Replacement)\b/i
    if (!declaration || !statement.test(declaration))
      risks.push({ message: '请产品经理补齐可引用的替换件声明' })
    else if (!hasAftermarketStatement(preview))
      risks.push({
        message: '缺少 Compatible 或 Replacement 声明',
        action: '插入已核实声明',
        fix: { ...copy, body: (copy.body.trim() + '\n' + declaration).trim() },
      })
  }
  if (product.tasks.length)
    risks.push({ message: '商品缺少 ' + product.tasks.length + ' 项必填依据' })
  if (preview.channel === 'x' && preview.weighted_length > 280)
    risks.push({ message: 'X 加权字数超出 ' + (preview.weighted_length - 280) + '，请精简正文' })
  for (const id of preview.images) {
    const item = assets.find((asset) => asset.version_id === id)
    if (
      item?.rights_status !== 'approved' ||
      !item.channels?.includes(content.channel) ||
      !item.regions?.includes(content.market)
    )
      risks.push({ message: '请复核素材及来源图的市场与渠道授权' })
  }
  return risks
}
