import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { CurrentUser } from '../auth/tenant.decorator';
import { JwtPayload } from '../auth/jwt.strategy';
import { CashService } from './cash.service';

@ApiTags('cash')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('v1/cash')
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get('day-book')
  @RequirePermissions('cash.read', 'cash.write', '*')
  dayBook(@CurrentUser() user: JwtPayload, @Query('date') date?: string) {
    return this.cash.getDayBook(user, date);
  }

  @Post('day-book/expenses')
  @RequirePermissions('cash.write', '*')
  dayExpense(
    @CurrentUser() user: JwtPayload,
    @Body() body: { date?: string; amount: number; reason?: string; chartAccountId?: string },
  ) {
    return this.cash.addDayExpense(user, body.date, body);
  }

  @Get('expenses')
  @RequirePermissions('cash.read', 'cash.write', '*')
  expenses(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('chartAccountId') chartAccountId?: string,
  ) {
    return this.cash.listExpenses(user, { from, to, chartAccountId });
  }

  @Get('sessions/open/me')
  @RequirePermissions('cash.read', 'cash.write', '*')
  myOpen(@CurrentUser() user: JwtPayload) {
    return this.cash.myOpenSession(user);
  }

  @Get('sessions/open/list')
  @RequirePermissions('cash.read', 'cash.write', '*')
  openList(@CurrentUser() user: JwtPayload) {
    return this.cash.listOpenSessions(user);
  }

  @Get('sessions/pending-reconciliation')
  @RequirePermissions('cash.reconcile', 'cash.read', '*')
  pending(@CurrentUser() user: JwtPayload) {
    return this.cash.listPendingReconciliation(user);
  }

  @Get('sessions')
  @RequirePermissions('cash.read', 'cash.write', '*')
  sessions(@CurrentUser() user: JwtPayload) {
    return this.cash.listSessions(user);
  }

  @Get('sessions/summary')
  @RequirePermissions('cash.read', 'cash.write', 'cash.reconcile', '*')
  sessionsSummary(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    return this.cash.listSessionsSummary(user, {
      status,
      from,
      to,
      take: take ? Number(take) : undefined,
      skip: skip ? Number(skip) : undefined,
    });
  }

  @Get('sessions/:id/management')
  @RequirePermissions('cash.read', 'cash.write', 'cash.reconcile', '*')
  sessionManagement(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cash.getSessionManagement(user, id);
  }

  @Get('sessions/:id/reconciliation')
  @RequirePermissions('cash.reconcile', 'cash.read', '*')
  sessionReconciliation(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cash.getSessionReconciliation(user, id);
  }

  @Get('sessions/:id')
  @RequirePermissions('cash.read', 'cash.write', '*')
  sessionById(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cash.getSession(user, id);
  }

  @Post('sessions/open')
  @RequirePermissions('cash.write', '*')
  open(@CurrentUser() user: JwtPayload, @Body() body: { openingBalance: number }) {
    return this.cash.openSession(user, body.openingBalance);
  }

  @Post('sessions/:id/movements')
  @RequirePermissions('cash.write', 'cash.reconcile', '*')
  movement(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body()
    body: {
      type: 'IN' | 'OUT';
      amount: number;
      reason?: string;
      paymentMethod?: string;
      chartAccountId?: string;
      isExpense?: boolean;
    },
  ) {
    return this.cash.addMovement(user, id, body);
  }

  @Patch('sessions/:id/movements/:movementId')
  @RequirePermissions('cash.reconcile', 'cash.write', '*')
  updateMovement(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('movementId') movementId: string,
    @Body()
    body: {
      type?: 'IN' | 'OUT';
      amount?: number;
      reason?: string;
      paymentMethod?: string;
      chartAccountId?: string | null;
      isExpense?: boolean;
      date?: string;
    },
  ) {
    return this.cash.updateMovement(user, id, movementId, body);
  }

  @Delete('sessions/:id/movements/:movementId')
  @RequirePermissions('cash.reconcile', 'cash.write', '*')
  deleteMovement(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('movementId') movementId: string,
  ) {
    return this.cash.deleteMovement(user, id, movementId);
  }

  @Post('sessions/:id/close')
  @RequirePermissions('cash.write', '*')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body()
    body: {
      closingBalance: number;
      closingNotes?: string;
      closingByMethod?: Record<string, number>;
    },
  ) {
    return this.cash.requestClose(user, id, body.closingBalance, body.closingNotes, body.closingByMethod);
  }

  @Patch('sessions/:id/reconcile')
  @RequirePermissions('cash.reconcile', '*')
  reconcile(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() body: { notes?: string }) {
    return this.cash.reconcile(user, id, body.notes);
  }

  @Patch('sessions/:id/draft')
  @RequirePermissions('cash.read', 'cash.write', 'cash.reconcile', '*')
  saveDraft(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: { reconciliationNotes?: string; closingNotes?: string },
  ) {
    return this.cash.saveSessionDraft(user, id, body);
  }
}
