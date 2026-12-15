import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { leadUpdateDto, SHOP_CONSENT_TEXT, shopLeadDto, shopListingDto } from '@vin/shared';
import { Can, Public } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { clientIp } from '../../../common/request-context.js';
import { DB } from '../../../db.provider.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { claimLead, convertLead, listLeads, listListings, publicBranches, publicVehicles, setListing, submitLead, syncLeadAlerts, updateLead } from '../services/shop.service.js';

type Req = { user: CurrentUser; branchId: string; ip?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** T16 (bản đầu) — web bán hàng: phần công khai `/shop/*`, phần nội bộ danh sách đăng web và khách online. */
@Controller()
export class ShopController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  // ---- công khai (không đăng nhập)
  @Public()
  @Get('shop/branches')
  branches() {
    return publicBranches(this.db);
  }

  @Public()
  @Get('shop/vehicles')
  vehicles(@Query('branchId') branchId?: string) {
    if (!branchId || !UUID.test(branchId)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chọn cửa hàng' });
    return publicVehicles(this.db, branchId, new Date());
  }

  @Public()
  @Get('shop/consent')
  consent() {
    return { text: SHOP_CONSENT_TEXT };
  }

  /** POST /shop/leads — khách để lại thông tin (tư vấn / lái thử / giữ xe). */
  @Public()
  @Post('shop/leads')
  @HttpCode(201)
  lead(@Req() req: { ip?: string; socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> }, @Body() body: unknown) {
    // W40 (Gemini vòng 9): sau máy trung gian, req.ip là địa chỉ máy trung gian. Kiểm tra 13/12 (vòng 1, lỗi 1): lấy địa chỉ
    // bằng clientIp (chỉ tin header do máy trung gian của mình ghi), không đọc thẳng header người gọi tự gửi.
    return submitLead(this.db, { dto: parseBody(shopLeadDto, body), source: clientIp(req), now: new Date() });
  }

  // ---- nội bộ
  @Get('shop/listings')
  @Can('shop.view')
  listings(@Req() req: Req) {
    return listListings(this.db, req.branchId);
  }

  @Put('shop/listings')
  @Can('shop.update')
  setListing(@Req() req: Req, @Body() body: unknown) {
    return setListing(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(shopListingDto, body) });
  }

  @Get('online-leads')
  @Can('lead.view')
  async leads(@Req() req: Req, @Query('status') status?: string) {
    await this.db.transaction((tx) => syncLeadAlerts(tx, req.branchId, new Date()));
    return listLeads(this.db, req.branchId, status);
  }

  @Post('online-leads/:id/claim')
  @Can('lead.update')
  async claim(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const manager = await this.auth.can(req.user.id, req.branchId, 'approve.manager');
    return claimLead(this.db, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, manager, now: new Date() });
  }

  @Post('online-leads/:id/status')
  @Can('lead.update')
  async status(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const manager = await this.auth.can(req.user.id, req.branchId, 'approve.manager');
    return updateLead(this.db, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, manager, dto: parseBody(leadUpdateDto, body), now: new Date() });
  }

  @Post('online-leads/:id/convert')
  @Can('lead.update')
  async convert(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const canCreateCustomer = await this.auth.can(req.user.id, req.branchId, 'customer.create');
    const manager = await this.auth.can(req.user.id, req.branchId, 'approve.manager');
    return convertLead(this.db, { branchId: req.branchId, id, actor: req.user.username, userId: req.user.id, manager, canCreateCustomer });
  }
}
