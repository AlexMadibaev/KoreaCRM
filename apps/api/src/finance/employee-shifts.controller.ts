import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AccessGuard, RequirePermission, StoreScopeGuard } from '../auth/guards';
import type { AccessContext } from '../auth/policy';
import { EmployeeShiftsService } from './employee-shifts.service';
import { openShiftSchema, pageSchema, parseInput } from './finance.schemas';

type AuthorizedRequest = Request & { access: AccessContext };
const close = z.object({ rewardPayoutMinor: z.string().regex(/^\d{1,18}$/), comment: z.string().trim().max(1000).optional() });

@UseGuards(AccessGuard, StoreScopeGuard)
@Controller('stores/:storeId/employee-shifts')
export class EmployeeShiftsController {
  constructor(private readonly service: EmployeeShiftsService) {}
  @Get('current') @RequirePermission('finance.cash_view') current(@Param('storeId', ParseUUIDPipe) storeId: string, @Req() req: AuthorizedRequest) { return this.service.context(storeId, req.access.userId); }
  @Get() @RequirePermission('finance.cash_view') list(@Param('storeId', ParseUUIDPipe) storeId: string, @Query() query: unknown, @Req() req: AuthorizedRequest) { const input = parseInput(pageSchema, query); return this.service.list(storeId, req.access, input.page, input.limit); }
  @Get(':id/report') @RequirePermission('finance.cash_view') report(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', ParseUUIDPipe) id: string, @Req() req: AuthorizedRequest) { return this.service.report(storeId, id, req.access); }
  @Post() @RequirePermission('finance.cash') open(@Param('storeId', ParseUUIDPipe) storeId: string, @Body() body: unknown, @Req() req: AuthorizedRequest) { const input = parseInput(openShiftSchema, body); if (req.access.posDeviceId && req.access.posDeviceId !== input.deviceId) throw new ForbiddenException(); return this.service.open(storeId, input, req.access.userId); }
  @Post(':id/close') @RequirePermission('finance.cash') close(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthorizedRequest) { return this.service.close(storeId, id, parseInput(close, body), req.access); }
}
