import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { database, type Database } from './db'
export async function migrate(db: Database) {
  await db.transaction(async (c) => {
    for (const file of [
      '001_phase1_core.sql',
      '002_oauth_tokens.sql',
      '003_product_media.sql',
      '004_commercial_p0.sql',
      '005_scheduled_publish.sql',
    ]) {
      await c.query(readFileSync(join(__dirname, '../migrations', file), 'utf8'))
    }
  })
}
if (require.main === module) {
  const db = database()
  migrate(db).finally(() => db.close())
}
