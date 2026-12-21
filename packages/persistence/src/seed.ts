import { randomBytes } from 'node:crypto'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addMember, authMode } from './auth'
import { templates, packId, Channel, type Facts, type Role } from '@ftw/contracts'
import { actions, user, Session, database, demo, uid, type Database } from './db'
import { archive, saveProduct } from './catalog'
export async function seed(db: Database) {
  const testing = authMode() === 'demo'
  await db.transaction(async (sql) => {
    const s = new Session(sql, { scope: demo, role: '负责人', request: uid(), userId: 'bootstrap' })
    await s.insert('tenants', { tenant_id: demo.tenant_id, name: '我的企业' }, 'root', true)
    await s.insert('entities', { name: '我的企业' }, 'entity', true)
    for (const workspace of ['B2B', 'B2C']) {
      const w = new Session(sql, { ...s.actor, scope: { ...demo, workspace } })
      await w.insert('stores', { name: '我的店铺' }, 'store', true)
      if (testing)
        for (const role of Object.keys(actions) as Role[])
          for (const action of actions[role])
            await w.insert(
              'role_grants',
              { user_id: user(role), role_id: role, action },
              'store',
              true,
            )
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
    await s.lock()
    await s.rows(
      `INSERT INTO workspace_settings(tenant_id,entity_id,store_id,brand_name,store_name,social_handle,landing_url,cta_text,default_timezone,updated_by)
      VALUES (?,?,?,'','我的店铺','',?,'DM us for quote & spec sheet','Asia/Shanghai','bootstrap') ON CONFLICT DO NOTHING`,
      demo.tenant_id,
      demo.entity_id,
      demo.store_id,
      null,
    )
    if (!testing) {
      if (!(await s.rows('SELECT 1 FROM users WHERE @e LIMIT 1')).length) {
        // Hide only unchanged fixtures on the first transition from the old seed.
        // Re-running seed after a manual restore must leave the merchant's decision intact.
        const fixtures = await s.rows<{
          product_id: string
        }>(`SELECT p.product_id FROM products p JOIN product_versions v ON @e.v AND v.version_id=p.current_version_id
          WHERE @e.p AND p.sku IN ('AUTO-07','FM-04') AND v.version_no=1 AND v.change_reason='脱敏初始化'
          AND p.created_by IN ('demo-资料员','bootstrap')
          AND NOT EXISTS (SELECT 1 FROM archive_events WHERE @e AND object_type='product' AND object_id=p.product_id)`)
        for (const fixture of fixtures) await archive(s, 'product', fixture.product_id, true)
        const email = process.env.ADMIN_EMAIL?.trim()
        const password = process.env.ADMIN_PASSWORD
        if (
          (email || password) &&
          (!email || !password || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        )
          throw Error('invalid_admin_config')
        const initial = password || randomBytes(24).toString('base64url')
        await addMember(
          s,
          {
            email: email || 'owner@yuanfan-trade.local',
            password: initial,
            display_name: '店主',
            role: '负责人',
          },
          !password,
        )
        if (!password) {
          const path = join(mkdtempSync(join(tmpdir(), 'ftw-owner-')), 'initial')
          writeFileSync(path, initial, { flag: 'wx', mode: 0o600 })
          console.info('请从本机读取临时密码，修改密码后删除文件', path)
        }
      }
      return
    }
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
