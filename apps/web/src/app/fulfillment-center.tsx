import { useState } from 'react'
import type { Workspace } from './use-workspace'
import { Icon } from './icons'
import { OrdersDesk } from './orders-desk'
import { WarehouseDesk } from './warehouse-desk'
import { useList } from './inquiry-data'
import './fulfillment.css'

export function FulfillmentCenter({ workspace: w }: { workspace: Workspace }) {
  const [warehouse, setWarehouse] = useState(
    w.focus ? w.focus.section === 'batch' : w.space === 'B2C' && w.access.operator,
  )
  const orders = useList(w.api, 'orders', 'orders')
  return (
    <div className="fulfill stack">
      <div className="bar">
        <div className="segments" role="group" aria-label="履约视图">
          <button disabled={w.busy} aria-pressed={!warehouse} onClick={() => setWarehouse(false)}>
            <Icon name="sheet" />
            订单与生产单证
          </button>
          {w.access.operator && (
            <button disabled={w.busy} aria-pressed={warehouse} onClick={() => setWarehouse(true)}>
              <Icon name="truck" />
              海外仓配与索赔核销
            </button>
          )}
        </div>
        <small>
          {w.space} · {w.settings.store_name} / {w.settings.default_timezone}
        </small>
      </div>
      {orders.error ? (
        <p role="alert">
          {orders.error} <button onClick={orders.refresh}>重试</button>
        </p>
      ) : orders.loading ? (
        <p>正在读取订单…</p>
      ) : warehouse ? (
        <WarehouseDesk w={w} orders={orders.rows} />
      ) : (
        <OrdersDesk w={w} orders={orders.rows} refresh={orders.refresh} />
      )}
    </div>
  )
}
