import { DateTime } from 'luxon';
import type { Config } from './config.js';
import type { Database, Row, Sql } from './database.js';
import { WechatPay } from './wechat-pay.js';
import { AppError, id } from '../../domain/src/index.js';
import {
  CREDIT_PACKAGES,
  type AccountDto,
  type CreateOrderResponse,
  type CreditCatalogDto,
  type CreditOrderDto,
  type LedgerEntryDto,
  type OrderStatusResponse,
} from '../../contracts/src/index.js';

const iso = (v: any) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
export const tradeNo = (orderId: string) => orderId.replace(/-/g, '');
const orderIdFromTradeNo = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
    ? `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
    : '';

export async function creditState(q: Sql, c: Config, owner: string) {
  const user = (await q.query('SELECT credit_balance,created_at FROM users WHERE id=$1', [owner])).rows[0];
  if (!user) throw new AppError('SESSION_EXPIRED', '登录已过期', 401);
  const since = DateTime.now().setZone(c.creditsTimeZone).startOf('day').toUTC().toISO();
  const used = (
    await q.query(
      "SELECT count(*)::integer AS count FROM credit_ledger WHERE owner_id=$1 AND kind='free' AND created_at>=$2",
      [owner, since],
    )
  ).rows[0].count;
  return {
    balance: Number(user.credit_balance),
    freeRemaining: Math.max(0, c.freeDailyCredits - Number(used)),
    memberSince: iso(user.created_at),
  };
}

// Called inside the generation transaction after the user row is locked.
export async function assertCanGenerate(tx: Sql, c: Config, owner: string) {
  if (!c.creditsEnabled) return;
  const s = await creditState(tx, c, owner);
  if (s.freeRemaining <= 0 && s.balance <= 0)
    throw new AppError('CREDITS_REQUIRED', '今日免费次数已用完，购买次数后即可继续创作', 402, false, {
      freeRemaining: 0,
      balance: 0,
    });
}

// Charged once per successful job, inside the worker's success transaction.
// Daily free uses are consumed first; failed generations are never charged.
export async function chargeGeneration(tx: Sql, c: Config, owner: string, jobId: string) {
  if (!c.creditsEnabled) return;
  if ((await tx.query('SELECT id FROM credit_ledger WHERE job_id=$1', [jobId])).rows.length) return;
  const s = await creditState(tx, c, owner);
  if (s.freeRemaining > 0 || s.balance <= 0) {
    await tx.query(
      "INSERT INTO credit_ledger(id,owner_id,delta,kind,job_id,balance_after) VALUES($1,$2,0,'free',$3,$4)",
      [id(), owner, jobId, s.balance],
    );
    return;
  }
  const balance = (
    await tx.query(
      'UPDATE users SET credit_balance=credit_balance-1 WHERE id=$1 AND credit_balance>0 RETURNING credit_balance',
      [owner],
    )
  ).rows[0].credit_balance;
  await tx.query(
    "INSERT INTO credit_ledger(id,owner_id,delta,kind,job_id,balance_after) VALUES($1,$2,-1,'generation',$3,$4)",
    [id(), owner, jobId, balance],
  );
}

function orderDto(o: Row): CreditOrderDto {
  return {
    id: o.id,
    packageId: o.package_id,
    credits: o.credits,
    amountFen: o.amount_fen,
    status: o.status,
    provider: o.provider,
    createdAt: iso(o.created_at),
    paidAt: o.paid_at ? iso(o.paid_at) : null,
  };
}
const LEDGER_LABELS: Record<string, string> = {
  generation: '生成作品',
  free: '每日免费创作',
  grant: '系统赠送',
  refund: '退款扣回',
};

export class CreditService {
  pay: WechatPay | null;
  constructor(
    public db: Database,
    public c: Config,
    request?: typeof fetch,
  ) {
    this.pay = c.paymentProvider === 'wechat' ? new WechatPay(c, request) : null;
  }
  purchaseEnabled() {
    return this.c.creditsEnabled && this.c.paymentProvider !== 'none';
  }
  catalog(): CreditCatalogDto {
    return {
      packages: CREDIT_PACKAGES,
      paymentProvider: this.c.paymentProvider,
      purchaseEnabled: this.purchaseEnabled(),
      creditsEnabled: this.c.creditsEnabled,
      freeDaily: this.c.freeDailyCredits,
    };
  }
  async account(owner: string): Promise<AccountDto> {
    const s = await creditState(this.db, this.c, owner);
    const stats = (
      await this.db.query(
        "SELECT (SELECT count(*)::integer FROM generation_jobs WHERE owner_id=$1 AND status='succeeded') AS generated,(SELECT count(*)::integer FROM works WHERE owner_id=$1 AND deleted_at IS NULL) AS works",
        [owner],
      )
    ).rows[0];
    return {
      creditsEnabled: this.c.creditsEnabled,
      freeDaily: this.c.freeDailyCredits,
      freeRemaining: s.freeRemaining,
      balance: s.balance,
      totalGenerated: Number(stats.generated),
      worksCount: Number(stats.works),
      memberSince: s.memberSince,
      paymentProvider: this.c.paymentProvider,
      purchaseEnabled: this.purchaseEnabled(),
    };
  }
  async ledger(owner: string, limit = 30): Promise<{ entries: LedgerEntryDto[] }> {
    const rows = (
      await this.db.query(
        'SELECT l.*,o.package_id FROM credit_ledger l LEFT JOIN credit_orders o ON o.id=l.order_id WHERE l.owner_id=$1 ORDER BY l.created_at DESC,l.id DESC LIMIT $2',
        [owner, limit],
      )
    ).rows;
    return {
      entries: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        delta: r.delta,
        balanceAfter: r.balance_after,
        label:
          r.kind === 'purchase'
            ? `购买${CREDIT_PACKAGES.find((p) => p.id === r.package_id)?.name || '次数'}套餐`
            : LEDGER_LABELS[r.kind] || '次数变动',
        createdAt: iso(r.created_at),
      })),
    };
  }
  private async get(owner: string, orderId: string) {
    const o = (
      await this.db.query('SELECT * FROM credit_orders WHERE id=$1 AND owner_id=$2', [orderId, owner])
    ).rows[0];
    if (!o) throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
    return o;
  }
  async createOrder(owner: string, key: string, packageId: string): Promise<CreateOrderResponse> {
    if (!this.purchaseEnabled()) throw new AppError('PAYMENT_UNAVAILABLE', '购买暂未开放', 503);
    if (!/^[a-zA-Z0-9_-]{12,128}$/.test(key)) throw new AppError('INVALID_INPUT', '提交标识无效');
    const pkg = CREDIT_PACKAGES.find((p) => p.id === packageId);
    if (!pkg) throw new AppError('INVALID_INPUT', '请选择有效的套餐');
    let order = await this.db.transaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const old = (
        await tx.query('SELECT * FROM credit_orders WHERE owner_id=$1 AND idempotency_key=$2', [owner, key])
      ).rows[0];
      if (old) {
        if (old.package_id !== pkg.id)
          throw new AppError('IDEMPOTENCY_CONFLICT', '提交标识与套餐不一致', 409);
        return old;
      }
      const recent = (
        await tx.query(
          "SELECT count(*)::integer AS count FROM credit_orders WHERE owner_id=$1 AND created_at>now()-interval '1 hour'",
          [owner],
        )
      ).rows[0].count;
      if (recent >= 30) throw new AppError('RATE_LIMITED', '下单次数太多，请稍后再试', 429);
      return (
        await tx.query(
          'INSERT INTO credit_orders(id,owner_id,package_id,credits,amount_fen,provider,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
          [id(), owner, pkg.id, pkg.credits + pkg.bonus, pkg.priceFen, this.c.paymentProvider, key],
        )
      ).rows[0];
    });
    let payment = null;
    if (order.provider === 'wechat' && order.status === 'pending') {
      if (!this.pay) throw new AppError('PAYMENT_UNAVAILABLE', '购买暂未开放', 503);
      let prepayId = order.provider_prepay_id as string | null;
      if (!prepayId) {
        const user = (await this.db.query('SELECT wechat_open_id FROM users WHERE id=$1', [owner])).rows[0];
        if (!user || user.wechat_open_id.startsWith('dev:'))
          throw new AppError('PAYMENT_UNAVAILABLE', '请使用微信登录后购买', 403);
        prepayId = await this.pay.prepay({
          outTradeNo: tradeNo(order.id),
          description: `映感 · ${pkg.name} ${pkg.credits + pkg.bonus} 次生成`,
          amountFen: order.amount_fen,
          openid: user.wechat_open_id,
        });
        order = (
          await this.db.query('UPDATE credit_orders SET provider_prepay_id=$2 WHERE id=$1 RETURNING *', [
            order.id,
            prepayId,
          ])
        ).rows[0];
      }
      payment = this.pay.paymentParams(prepayId!);
    }
    return { order: orderDto(order), payment };
  }
  async status(owner: string, orderId: string): Promise<OrderStatusResponse> {
    let o = await this.get(owner, orderId);
    if (o.status === 'pending' && o.provider === 'wechat' && this.pay) {
      const t = await this.pay.query(tradeNo(o.id)).catch(() => null);
      if (t?.trade_state === 'SUCCESS')
        o = await this.fulfill(o.id, t.transaction_id || null, t.amount?.total);
    }
    return { order: orderDto(o), account: await this.account(owner) };
  }
  async mockPay(owner: string, orderId: string): Promise<OrderStatusResponse> {
    if (this.c.paymentProvider !== 'mock' || this.c.env === 'production')
      throw new AppError('RESOURCE_NOT_FOUND', '接口不存在', 404);
    const o = await this.get(owner, orderId);
    if (o.provider !== 'mock') throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
    const paid = await this.fulfill(o.id, null, o.amount_fen);
    return { order: orderDto(paid), account: await this.account(owner) };
  }
  // A notification is only trusted after it decrypts with the APIv3 key and an
  // active query confirms the same merchant order is paid.
  async notify(body: any) {
    if (!this.pay) throw new AppError('RESOURCE_NOT_FOUND', '接口不存在', 404);
    const sealed = this.pay.decrypt(body?.resource);
    const orderId = orderIdFromTradeNo(sealed.out_trade_no);
    if (!orderId || sealed.mchid !== this.c.wechatPayMchId)
      throw new AppError('INVALID_SIGNATURE', '支付通知无效', 400);
    const t = await this.pay.query(sealed.out_trade_no!);
    if (t.trade_state === 'SUCCESS') await this.fulfill(orderId, t.transaction_id || null, t.amount?.total);
  }
  async fulfill(orderId: string, transactionId: string | null, paidFen?: number) {
    return this.db.transaction(async (tx) => {
      const o = (await tx.query('SELECT * FROM credit_orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
      if (!o) throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
      if (o.status === 'paid') return o;
      if (paidFen !== undefined && paidFen !== null && Number(paidFen) !== Number(o.amount_fen))
        throw new AppError('PAYMENT_MISMATCH', '支付金额与订单不一致', 409);
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [o.owner_id]);
      const paid = (
        await tx.query(
          "UPDATE credit_orders SET status='paid',paid_at=now(),provider_transaction_id=$2 WHERE id=$1 RETURNING *",
          [o.id, transactionId],
        )
      ).rows[0];
      const balance = (
        await tx.query(
          'UPDATE users SET credit_balance=credit_balance+$2 WHERE id=$1 RETURNING credit_balance',
          [o.owner_id, o.credits],
        )
      ).rows[0].credit_balance;
      await tx.query(
        "INSERT INTO credit_ledger(id,owner_id,delta,kind,order_id,balance_after) VALUES($1,$2,$3,'purchase',$4,$5)",
        [id(), o.owner_id, o.credits, o.id, balance],
      );
      return paid;
    });
  }
}
