import { Controller, Get, Inject, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import {
  Responses,
  id,
  OrderInput,
  DocumentInput,
  MilestoneInput,
  Acceptance,
  ReleaseInput,
  BatchInput,
  CustodyInput,
  StockMove,
  ClaimInput,
  ClaimEventInput,
  DecisionInput,
} from '@ftw/contracts'
import {
  paginate,
  orders,
  createOrder,
  documents,
  generateDocument,
  addMilestone,
  acceptMilestone,
  releaseShipment,
  batches,
  createBatch,
  custody,
  recordCustody,
  stock,
  moveStock,
  claims,
  createClaim,
  addClaimEvent,
  retrospective,
  decideFulfillment,
} from '@ftw/persistence'
import type { RequestRunner } from './app'

const key = (r: Request) => id.parse(r.params.id)
const cursor = (r: Request) => id.optional().parse(r.query.cursor)
@Controller('v1')
export class FulfillmentApi {
  constructor(@Inject('run') private run: RequestRunner) {}

  @Get('orders') orders(@Req() r: Request) {
    return this.run(r, 'document', Responses.orders, async (s) =>
      paginate(await orders(s), cursor(r), 'order_id'),
    )
  }
  @Post('orders') createOrder(@Req() r: Request) {
    return this.run(r, 'order.create', Responses.order, (s) =>
      createOrder(s, OrderInput.parse(r.body)),
    )
  }
  @Get('orders/:id/documents') documents(@Req() r: Request) {
    return this.run(r, 'document', Responses.documents, async (s) =>
      paginate(await documents(s, key(r)), cursor(r), 'version_id'),
    )
  }
  @Post('orders/:id/documents') document(@Req() r: Request) {
    return this.run(r, 'document', Responses.document, (s) =>
      generateDocument(s, key(r), DocumentInput.parse(r.body)),
    )
  }
  @Post('orders/:id/milestones') milestone(@Req() r: Request) {
    return this.run(r, 'order.create', Responses.milestone, (s) =>
      addMilestone(s, key(r), MilestoneInput.parse(r.body)),
    )
  }
  @Post('orders/:id/milestones/:milestoneId/accept') accept(@Req() r: Request) {
    return this.run(r, 'milestone.accept', Responses.milestone, (s) =>
      acceptMilestone(
        s,
        key(r),
        id.parse(r.params.milestoneId),
        Acceptance.parse(r.body).evidence_ref,
      ),
    )
  }
  @Post('orders/:id/release-shipment') release(@Req() r: Request) {
    return this.run(r, 'shipment.release', Responses.order, (s) =>
      releaseShipment(s, key(r), ReleaseInput.parse(r.body).shipment_release_note),
    )
  }
  @Get('batches') batches(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.batches, async (s) =>
      paginate(await batches(s), cursor(r), 'batch_id'),
    )
  }
  @Post('batches') createBatch(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.batch, (s) =>
      createBatch(s, BatchInput.parse(r.body)),
    )
  }
  @Get('batches/:id/custody') receipts(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.custodyEvents, async (s) =>
      paginate(await custody(s, key(r)), cursor(r), 'event_id'),
    )
  }
  @Post('batches/:id/custody') receipt(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.custody, (s) =>
      recordCustody(s, key(r), CustodyInput.parse(r.body)),
    )
  }
  @Get('batches/:id/stock') stock(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.stock, (s) => stock(s, key(r)))
  }
  @Post('batches/:id/stock-moves') move(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.entry, (s) =>
      moveStock(s, key(r), StockMove.parse(r.body)),
    )
  }
  @Get('claims') claims(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.claims, async (s) =>
      paginate(await claims(s), cursor(r), 'claim_id'),
    )
  }
  @Post('claims') createClaim(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.claim, (s) =>
      createClaim(s, ClaimInput.parse(r.body)),
    )
  }
  @Post('claims/:id/events') event(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.claim, (s) =>
      addClaimEvent(s, key(r), ClaimEventInput.parse(r.body)),
    )
  }
  @Get('fulfillment/retrospective') history(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.retrospective, retrospective)
  }
  @Post('fulfillment/retrospective') decide(@Req() r: Request) {
    return this.run(r, 'fulfillment', Responses.decision, (s) =>
      decideFulfillment(s, DecisionInput.parse(r.body)),
    )
  }
}
