import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { CreateInvoiceDto, InvoiceQueryDto, UnbilledQueryDto, UpdateInvoiceDto } from './invoices.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: InvoiceQueryDto) {
    return this.invoices.list(user, query);
  }

  /** Receivables: outstanding/overdue totals, who owes what, paid per month, unbilled time. */
  @Get('summary')
  summary(@CurrentUser() user: User) {
    return this.invoices.summary(user);
  }

  /** Billable time that has not been invoiced yet, grouped by project. */
  @Get('unbilled')
  unbilled(@CurrentUser() user: User, @Query() query: UnbilledQueryDto) {
    return this.invoices.unbilled(user, query);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateInvoiceDto) {
    return this.invoices.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.invoices.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateInvoiceDto) {
    return this.invoices.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.invoices.remove(user, id);
  }
}
