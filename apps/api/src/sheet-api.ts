import {
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { Code, Responses, id } from '@ftw/contracts'
import { type Session } from '@ftw/persistence'
import type { RequestRunner } from './app'
import { fileLimit, writeSheet, type SheetFile } from './spreadsheet'
import { productTable, importProducts } from './product-sheet'
import { ledgerTable, importLedger, type Ledger } from './ledger-sheet'

const sheet = FileInterceptor('file', {
  limits: { fileSize: fileLimit + 1, files: 1, fields: 5, fieldSize: 65536 },
})
const permissions = {
  bank: 'finance',
  custody: 'fulfillment',
  supplier: 'quote',
}
const batch = (kind: Ledger, r: Request) => (kind === 'custody' ? id.parse(r.params.id) : undefined)

@Controller('v1')
export class SheetApi {
  constructor(@Inject('run') private run: RequestRunner) {}
  private async download(
    r: Request,
    res: Response,
    action: string,
    name: string,
    table: (s: Session) => Promise<string[][]>,
  ) {
    let bytes: Buffer | undefined
    const format = z.enum(['xlsx', 'csv']).default('xlsx').parse(r.query.format)
    await this.run(r, action, Responses.ok, async (s) => {
      bytes = writeSheet(format, await table(s))
      return { ok: true }
    })
    res.attachment(name + '.' + format).send(bytes)
  }
  @Get('products/import/template')
  template(@Req() r: Request, @Res() res: Response) {
    return this.download(r, res, 'catalog', 'products-template', (s) =>
      productTable(s, Code.parse(r.query.pack_code), true),
    )
  }
  @Get('products/export')
  products(@Req() r: Request, @Res() res: Response) {
    return this.download(r, res, 'read', 'products', (s) =>
      productTable(s, Code.optional().parse(r.query.pack_code), false),
    )
  }
  @Post('products/import/preview')
  @UseInterceptors(sheet)
  preview(@Req() r: Request, @UploadedFile() file: SheetFile) {
    return this.run(r, 'catalog', Responses.importPreview, (s) =>
      importProducts(s, r.body, file, false),
    )
  }
  @Post('products/import/commit')
  @UseInterceptors(sheet)
  commit(@Req() r: Request, @UploadedFile() file: SheetFile) {
    return this.run(r, 'catalog', Responses.importResult, (s) =>
      importProducts(s, r.body, file, true),
    )
  }
  private ledger(r: Request, res: Response, kind: Ledger, template: boolean) {
    return this.download(r, res, permissions[kind], kind + (template ? '-template' : ''), (s) =>
      ledgerTable(s, kind, template, batch(kind, r)),
    )
  }
  private record(r: Request, file: SheetFile, kind: Ledger) {
    return this.run(r, permissions[kind], Responses.ledgerResult, (s) =>
      importLedger(s, kind, file, batch(kind, r)),
    )
  }
  @Get('finance/bank-entries/template') bankTemplate(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'bank', true)
  }
  @Get('finance/bank-entries/export') bankExport(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'bank', false)
  }
  @Post('finance/bank-entries/import')
  @UseInterceptors(sheet)
  bankImport(@Req() r: Request, @UploadedFile() file: SheetFile) {
    return this.record(r, file, 'bank')
  }
  @Get('batches/:id/custody/template') custodyTemplate(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'custody', true)
  }
  @Get('batches/:id/custody/export') custodyExport(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'custody', false)
  }
  @Post('batches/:id/custody/import')
  @UseInterceptors(sheet)
  custodyImport(@Req() r: Request, @UploadedFile() file: SheetFile) {
    return this.record(r, file, 'custody')
  }
  @Get('supplier-quotes/template') supplierTemplate(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'supplier', true)
  }
  @Get('supplier-quotes/export') supplierExport(@Req() r: Request, @Res() res: Response) {
    return this.ledger(r, res, 'supplier', false)
  }
  @Post('supplier-quotes/import')
  @UseInterceptors(sheet)
  supplierImport(@Req() r: Request, @UploadedFile() file: SheetFile) {
    return this.record(r, file, 'supplier')
  }
}
