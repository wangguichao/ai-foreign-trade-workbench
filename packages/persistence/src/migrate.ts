import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { database, type Database } from './db'
export async function migrate(db: Database) {
  const sql = readFileSync(join(__dirname, '../migrations/001_phase1_core.sql'), 'utf8')
  await db.transaction(async (c) => {
    await c.query(sql)
  })
}
if (require.main === module) {
  const db = database()
  migrate(db).finally(() => db.close())
}
