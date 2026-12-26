import { Controller, Get, Inject, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import {
  Responses,
  id,
  SourceInput,
  LeadInput,
  VerifyParties,
  MergeLead,
  MessageInput,
  ApproveReply,
  SupplierInput,
  QuoteInput,
  QuoteRevision,
  ExpectedVersion,
  CustomerConfirm,
} from '@ftw/contracts'
import {
  paginate,
  sourceEvents,
  recordSource,
  leads,
  createLead,
  verifyParties,
  mergeLead,
  messages,
  addMessage,
  prepareAnalysis,
  approveReply,
  releaseReply,
  supplierQuotes,
  addSupplier,
  quotes,
  versions,
  saveQuote,
  decideQuote,
} from '@ftw/persistence'
import type { RequestRunner } from './app'

const key = (r: Request) => id.parse(r.params.id)
const msg = (r: Request) => id.parse(r.params.msgId)
const cursor = (r: Request) => id.optional().parse(r.query.cursor)

@Controller('v1')
export class InquiryApi {
  constructor(@Inject('run') private readonly run: RequestRunner) {}
  @Get('source-events') events(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.sourceEvents, async (s) =>
      paginate(await sourceEvents(s), cursor(r), 'event_id'),
    )
  }
  @Post('source-events') event(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.sourceEvent, (s) =>
      recordSource(s, SourceInput.parse(r.body)),
    )
  }
  @Get('leads') leads(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.leads, async (s) =>
      paginate(await leads(s), cursor(r), 'lead_id'),
    )
  }
  @Post('leads') create(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.lead, (s) => createLead(s, LeadInput.parse(r.body)))
  }
  @Post('leads/:id/verify-parties') verify(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.lead, (s) =>
      verifyParties(s, key(r), VerifyParties.parse(r.body).party_review_note),
    )
  }
  @Post('leads/:id/merge') merge(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.lead, (s) => {
      const input = MergeLead.parse(r.body)
      return mergeLead(s, key(r), input.duplicate_lead_id, input.reason)
    })
  }
  @Get('leads/:id/messages') messages(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.messages, async (s) =>
      paginate(await messages(s, key(r)), cursor(r), 'message_id'),
    )
  }
  @Post('leads/:id/messages') record(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.message, (s) =>
      addMessage(s, key(r), MessageInput.parse(r.body)),
    )
  }
  @Post('leads/:id/messages/:msgId/analyze') analyze(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.message, {
      prepare: (s) =>
        prepareAnalysis(
          s,
          key(r),
          msg(r),
          z.strictObject({ authorized: z.boolean().default(false) }).parse(r.body ?? {}).authorized,
        ),
    })
  }
  @Post('leads/:id/messages/:msgId/approve') approve(@Req() r: Request) {
    return this.run(r, 'message.approve', Responses.message, (s) =>
      approveReply(s, key(r), msg(r), ApproveReply.parse(r.body)),
    )
  }
  @Post('leads/:id/messages/:msgId/export') export(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.replyExport, (s) =>
      releaseReply(s, key(r), msg(r), ExpectedVersion.parse(r.body).expected_version_id, false),
    )
  }
  @Post('leads/:id/messages/:msgId/sent') sent(@Req() r: Request) {
    return this.run(r, 'inquiry', Responses.message, (s) =>
      releaseReply(s, key(r), msg(r), ExpectedVersion.parse(r.body).expected_version_id, true),
    )
  }
  @Get('supplier-quotes') suppliers(@Req() r: Request) {
    return this.run(r, 'quote', Responses.supplierQuotes, async (s) =>
      paginate(
        await supplierQuotes(s, id.optional().parse(r.query.product_id)),
        cursor(r),
        'supplier_quote_id',
      ),
    )
  }
  @Post('supplier-quotes') supplier(@Req() r: Request) {
    return this.run(r, 'quote', Responses.supplierQuote, (s) =>
      addSupplier(s, SupplierInput.parse(r.body)),
    )
  }
  @Get('quotes') quotes(@Req() r: Request) {
    return this.run(r, 'quote', Responses.quotes, async (s) =>
      paginate(await quotes(s, id.optional().parse(r.query.lead_id)), cursor(r), 'quote_id'),
    )
  }
  @Get('quotes/:id/versions') history(@Req() r: Request) {
    return this.run(r, 'quote', Responses.quotes, async (s) =>
      paginate(await versions(s, key(r)), cursor(r), 'version_id'),
    )
  }
  @Post('quotes') quote(@Req() r: Request) {
    return this.run(r, 'quote', Responses.quote, (s) => saveQuote(s, QuoteInput.parse(r.body)))
  }
  @Post('quotes/:id/versions') revise(@Req() r: Request) {
    return this.run(r, 'quote', Responses.quote, (s) => {
      const { expected_version_id, ...input } = QuoteRevision.parse(r.body)
      return saveQuote(s, input, key(r), expected_version_id)
    })
  }
  @Post('quotes/:id/approve') approveQuote(@Req() r: Request) {
    return this.run(r, 'quote.approve', Responses.quote, (s) =>
      decideQuote(s, key(r), ExpectedVersion.parse(r.body).expected_version_id),
    )
  }
  @Post('quotes/:id/customer-confirm') confirm(@Req() r: Request) {
    return this.run(r, 'quote.confirm', Responses.quote, (s) => {
      const input = CustomerConfirm.parse(r.body)
      return decideQuote(s, key(r), input.expected_version_id, input.confirmation_ref)
    })
  }
}
