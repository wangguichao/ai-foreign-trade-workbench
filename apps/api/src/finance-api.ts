import { Controller, Get, Post, Inject, Req } from '@nestjs/common'
import type { Request } from 'express'
import {
  id,
  Responses,
  ProfitGroup,
  BankInput,
  AllocationInput,
  RateInput,
  FeeInput,
  AccountInput,
  Verification,
  AccountDecision,
  RuleInput,
  TaskInput,
  ReviewInput,
  TariffInput,
  PackageInput,
} from '@ftw/contracts'
import {
  bankEntries,
  recordEntry,
  allocate,
  supplyRate,
  fees,
  addFee,
  profitSummary,
  accountChanges,
  requestChange,
  verifyChange,
  decideChange,
  rules,
  addRule,
  complianceTasks,
  openTask,
  reviewTask,
  estimate,
  evidencePackages,
  createPackage,
  today,
} from '@ftw/persistence'
import type { RequestRunner } from './app'
@Controller('v1')
export class FinanceApi {
  constructor(@Inject('run') private run: RequestRunner) {}
  @Get('finance/bank-entries') bankEntries(@Req() r: Request) {
    return this.run(r, 'finance', Responses.bankEntries, bankEntries)
  }
  @Post('finance/bank-entries') recordEntry(@Req() r: Request) {
    return this.run(r, 'finance', Responses.bankEntry, (s) =>
      recordEntry(s, BankInput.parse(r.body)),
    )
  }
  @Post('finance/bank-entries/:id/allocate') allocate(@Req() r: Request) {
    return this.run(r, 'finance', Responses.bankEntry, (s) =>
      allocate(s, id.parse(r.params.id), AllocationInput.parse(r.body)),
    )
  }
  @Post('finance/bank-entries/:id/rate') supplyRate(@Req() r: Request) {
    return this.run(r, 'finance', Responses.bankEntry, (s) =>
      supplyRate(s, id.parse(r.params.id), RateInput.parse(r.body)),
    )
  }
  @Get('finance/fees') fees(@Req() r: Request) {
    return this.run(r, 'finance', Responses.fees, fees)
  }
  @Post('finance/fees') addFee(@Req() r: Request) {
    return this.run(r, 'finance', Responses.fee, (s) => addFee(s, FeeInput.parse(r.body)))
  }
  @Get('finance/profit-summary') profitSummary(@Req() r: Request) {
    return this.run(r, 'finance', Responses.profitSummary, (s) =>
      profitSummary(s, ProfitGroup.parse(r.query.group_by ?? 'order')),
    )
  }
  @Get('finance/account-changes') accountChanges(@Req() r: Request) {
    return this.run(r, 'finance', Responses.accountChanges, accountChanges)
  }
  @Post('finance/account-changes') requestChange(@Req() r: Request) {
    return this.run(r, 'finance', Responses.accountChange, (s) =>
      requestChange(s, AccountInput.parse(r.body)),
    )
  }
  @Post('finance/account-changes/:id/verify') verifyChange(@Req() r: Request) {
    return this.run(r, 'finance', Responses.accountChange, (s) =>
      verifyChange(s, id.parse(r.params.id), Verification.parse(r.body)),
    )
  }
  @Post('finance/account-changes/:id/decide') decideChange(@Req() r: Request) {
    return this.run(r, 'finance.decide', Responses.accountChange, (s) =>
      decideChange(s, id.parse(r.params.id), AccountDecision.parse(r.body)),
    )
  }
  @Get('compliance/rules') rules(@Req() r: Request) {
    return this.run(r, 'compliance.read', Responses.rules, rules)
  }
  @Post('compliance/rules') addRule(@Req() r: Request) {
    return this.run(r, 'compliance.manage', Responses.rule, (s) =>
      addRule(s, RuleInput.parse(r.body)),
    )
  }
  @Get('compliance/tasks') complianceTasks(@Req() r: Request) {
    return this.run(r, 'compliance.read', Responses.complianceTasks, complianceTasks)
  }
  @Post('compliance/tasks') openTask(@Req() r: Request) {
    return this.run(r, 'compliance.read', Responses.complianceTask, (s) =>
      openTask(s, TaskInput.parse(r.body)),
    )
  }
  @Post('compliance/tasks/:id/resolve') reviewTask(@Req() r: Request) {
    return this.run(r, 'compliance.read', Responses.complianceTask, (s) =>
      reviewTask(s, id.parse(r.params.id), ReviewInput.parse(r.body)),
    )
  }
  @Post('compliance/eu-tariff-estimate') estimate(@Req() r: Request) {
    return this.run(r, 'compliance.read', Responses.tariff, (s) =>
      estimate(s, TariffInput.parse(r.body)),
    )
  }
  @Get('compliance/evidence-packages') evidencePackages(@Req() r: Request) {
    return this.run(r, 'compliance.export', Responses.evidencePackages, (s) =>
      evidencePackages(s, id.optional().parse(r.query.package_id)),
    )
  }
  @Post('compliance/evidence-packages') createPackage(@Req() r: Request) {
    return this.run(r, 'compliance.export', Responses.evidencePackage, (s) =>
      createPackage(s, PackageInput.parse(r.body)),
    )
  }
  @Get('dashboard/today') today(@Req() r: Request) {
    return this.run(r, 'dashboard.read', Responses.today, today)
  }
}
