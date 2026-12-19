import { templates, packId, Channel, type Facts, type Role } from '@ftw/contracts'
import { actions, user, Session, database, demo, uid, type Database } from './db'
import { saveProduct } from './catalog'
export async function seed(db: Database) {
  await db.transaction(async (sql) => {
    const s = new Session(sql, { scope: demo, role: '资料员', request: uid() })
    await s.insert('tenants', { tenant_id: demo.tenant_id, name: '远帆工贸' }, 'root', true)
    await s.insert('entities', { name: '远帆工贸' }, 'entity', true)
    for (const workspace of ['B2B', 'B2C']) {
      const w = new Session(sql, { ...s.actor, scope: { ...demo, workspace } })
      await w.insert('stores', { name: '示例出口店' }, 'store', true)
      for (const role of Object.keys(actions) as Role[])
        for (const action of actions[role])
          await w.insert('role_grants', { user_id: user(role), role_id: role, action }, 'store', true)
      for (const channel of Channel.options)
        await w.insert(
          'connector_accounts',
          {
            account_id: channel + '_' + workspace.toLowerCase(),
            external_account_id: '0001',
            channel,
            status: 'active',
            permissions: ['lookup', 'publish'],
          },
          'store',
          true,
        )
    }
    for (const p of templates())
      await s.insert(
        'industry_pack_versions',
        {
          pack_version_id: packId(p),
          pack_code: p.pack_code,
          version_no: p.version_no,
          effective_from: p.effective_from,
          definition: p,
        },
        'entity',
        true,
      )
    for (const auto of [false, true]) {
      const sku = auto ? 'AUTO-07' : 'FM-04'
      if ((await s.rows('SELECT 1 FROM products WHERE @e AND sku=?', sku)).length) continue
      const values: Record<string, Facts[string]['value']> = auto
        ? {
            oe_no: '001207',
            fitments: [{ model: 'Demo A', from: 2019, to: 2022 }],
            aftermarket_statement: '替换件 for Demo A',
            brand_review: '示例授权单 07',
          }
        : { material: '不锈钢', units_per_pack: 20 }
      const facts: Facts = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          {
            value,
            verification: 'verified',
            source_ref: '模拟规格表 ' + sku,
            allowed: key !== 'brand_review',
          },
        ]),
      )
      const pack_code = auto ? 'auto' : 'general'
      await saveProduct(s, {
        sku,
        name_zh: auto ? '售后滤芯' : '不锈钢法兰',
        name_en: auto ? 'Replacement filter' : 'Steel flange',
        pack_code,
        pack_version_id: pack_code + '_1_0',
        flags: { fitment: auto, aftermarket: auto, dimensions: false, installation: false },
        facts,
        shared_banned_terms: ['全球第一'],
        change_reason: '脱敏初始化',
      })
    }
  })
}
if (require.main === module) {
  const db = database()
  seed(db).finally(() => db.close())
}
