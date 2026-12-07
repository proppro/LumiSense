import { DateTime } from 'luxon';
import type { Config } from './config.js';
import type { Database, Row, Sql } from './database.js';
import { WechatPay, type WechatTransaction } from './wechat-pay.js';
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
  const user = (await q.query('SELECT credit_balance,refunded_credit_debt,created_at FROM users WHERE id=$1', [owner])).rows[0];
  if (!user) throw new AppError('SESSION_EXPIRED', '登录已过期', 401);
  const day = DateTime.now().setZone(c.creditsTimeZone).startOf('day');
  const since = day.toUTC().toISO();
  const used = (
    await q.query(
      "SELECT count(*)::integer AS count FROM credit_ledger WHERE owner_id=$1 AND kind='free' AND created_at>=$2",
      [owner, since],
    )
  ).rows[0].count;
  return {
    balance: Number(user.credit_balance),
    refundDebt: Number(user.refunded_credit_debt),
    freeRemaining: Math.max(0, c.freeDailyCredits - Number(used)),
    memberSince: iso(user.created_at),
    freeResetsAt: day.plus({ days: 1 }).toUTC().toISO()!,
  };
}

// Called inside the generation transaction after the user row is locked.
export async function assertCanGenerate(tx: Sql, c: Config, owner: string) {
  if (!c.creditsEnabled) return;
  const s = await creditState(tx, c, owner);
  if (s.freeRemaining <= 0 && s.balance <= 0)
    throw new AppError('CREDITS_REQUIRED', c.paymentProvider === 'none' ? '今日免费次数已用完，请在下次额度刷新后再来' : '今日免费次数已用完，购买次数后即可继续创作', 402, false, {
      purchaseEnabled: c.paymentProvider !== 'none',
      retryAt: s.freeResetsAt,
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
    refundedFen: o.refunded_fen,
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
      freeResetsAt: s.freeResetsAt,
      refundDebt: s.refundDebt,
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
      if (this.c.paymentProvider === 'wechat') {
        const pending = (await tx.query(
          "SELECT * FROM credit_orders WHERE owner_id=$1 AND package_id=$2 AND provider='wechat' AND status='pending' ORDER BY created_at DESC LIMIT 1",
          [owner, pkg.id],
        )).rows[0];
        if (pending) return pending;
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
    if (order.provider !== 'wechat' || order.status !== 'pending')
      return { order: orderDto(order), payment: null };
    if (!this.pay) throw new AppError('PAYMENT_UNAVAILABLE', '购买暂未开放', 503);
    const started = order.prepay_started_at || (order.provider_prepay_id ? order.created_at : null);
    if (started) order = await this.reconcileOne(order);
    if (order.status !== 'pending') return { order: orderDto(order), payment: null };
    if (started && Date.now() - new Date(started).getTime() >= 110 * 60000)
      return { order: orderDto(order), payment: null };
    if (order.provider_prepay_id)
      return { order: orderDto(order), payment: this.pay.paymentParams(order.provider_prepay_id) };
    const user = (await this.db.query('SELECT wechat_open_id FROM users WHERE id=$1', [owner])).rows[0];
    if (!user || user.wechat_open_id.startsWith('dev:'))
      throw new AppError('PAYMENT_UNAVAILABLE', '请使用微信登录后购买', 403);
    const claimed = (await this.db.query(
      "UPDATE credit_orders SET prepay_started_at=now(),next_reconcile_at=now()+interval '15 seconds' WHERE id=$1 AND status='pending' AND provider_prepay_id IS NULL AND (prepay_started_at IS NULL OR prepay_started_at<now()-interval '15 seconds') RETURNING *",
      [order.id],
    )).rows[0];
    if (!claimed) return { order: orderDto(await this.get(owner, order.id)), payment: null };
    const prepayId = await this.pay.prepay({
      outTradeNo: tradeNo(order.id),
      description: `映感 · ${pkg.name} ${order.credits} 次生成`,
      amountFen: order.amount_fen,
      openid: user.wechat_open_id,
    });
    order = (await this.db.query(
      "UPDATE credit_orders SET provider_prepay_id=$2 WHERE id=$1 RETURNING *",
      [order.id, prepayId],
    )).rows[0];
    return { order: orderDto(order), payment: order.status === 'pending' ? this.pay.paymentParams(prepayId) : null };
  }
  async orders(owner: string) {
    const rows = (await this.db.query(
      "SELECT * FROM credit_orders WHERE owner_id=$1 ORDER BY (status='pending') DESC, created_at DESC LIMIT 30",
      [owner],
    )).rows;
    return { orders: rows.map(orderDto) };
  }
  async status(owner: string, orderId: string): Promise<OrderStatusResponse> {
    let order = await this.get(owner, orderId);
    if (order.status === 'pending' && order.provider === 'wechat' && this.pay) {
      try {
        order = await this.reconcileOne(order);
      } catch {
        // A transport or verification failure leaves the order pending for later reconciliation.
      }
    }
    return { order: orderDto(order), account: await this.account(owner) };
  }
  async reconcilePending() {
    if (!this.pay) return;
    const orders = (await this.db.transaction(async tx => {
      const rows = (await tx.query(
        "SELECT * FROM credit_orders WHERE provider='wechat' AND status='pending' AND (next_reconcile_at IS NULL OR next_reconcile_at<=now()) ORDER BY next_reconcile_at NULLS FIRST,created_at LIMIT 5 FOR UPDATE SKIP LOCKED",
      )).rows;
      if (rows.length)
        await tx.query("UPDATE credit_orders SET next_reconcile_at=now()+interval '1 minute' WHERE id=ANY($1::uuid[])", [rows.map(row => row.id)]);
      return rows;
    }));
    const results = await Promise.allSettled(orders.map(order => this.reconcileOne(order)));
    for (const [i, result] of results.entries())
      if (result.status === 'rejected')
        console.warn('[payments] reconciliation deferred', { orderId: orders[i].id, code: result.reason?.code });
  }
  private assertTransaction(order: Row, transaction: WechatTransaction) {
    if (order.provider !== 'wechat' || transaction.out_trade_no !== tradeNo(order.id) ||
        transaction.mchid !== this.c.wechatPayMchId || transaction.appid !== this.c.wechatAppId)
      throw new AppError('PAYMENT_MISMATCH', '微信订单身份校验失败', 409);
    if (transaction.trade_state === 'SUCCESS' && (!transaction.transaction_id?.trim() ||
        transaction.amount?.currency !== 'CNY' || transaction.amount.total !== order.amount_fen))
      throw new AppError('PAYMENT_MISMATCH', '微信交易号、金额或币种校验失败', 409);
  }
  private async closeOrder(order: Row) {
    return (await this.db.query(
      "UPDATE credit_orders SET status='closed',next_reconcile_at=NULL WHERE id=$1 AND status='pending' RETURNING *",
      [order.id],
    )).rows[0] || await this.get(order.owner_id, order.id);
  }
  private async reconcileOne(order: Row): Promise<Row> {
    if (!this.pay) return order;
    const started = order.prepay_started_at || order.created_at;
    const stale = Date.now() - new Date(started).getTime() >= 110 * 60000;
    let transaction: WechatTransaction;
    try {
      transaction = await this.pay.query(tradeNo(order.id));
    } catch (error) {
      if (error instanceof AppError && error.details?.providerCode === 'ORDER_NOT_EXIST')
        return stale ? this.closeOrder(order) : order;
      throw error;
    }
    this.assertTransaction(order, transaction);
    if (transaction.trade_state === 'SUCCESS')
      return this.fulfill(order.id, transaction.transaction_id!, transaction.amount!.total!);
    if (['CLOSED', 'REVOKED', 'PAYERROR'].includes(transaction.trade_state || ''))
      return this.closeOrder(order);
    if (stale && transaction.trade_state === 'NOTPAY') {
      await this.pay.close(tradeNo(order.id));
      return this.closeOrder(order);
    }
    return order;
  }
  async mockPay(owner: string, orderId: string): Promise<OrderStatusResponse> {
    if (this.c.paymentProvider !== 'mock' || this.c.env === 'production')
      throw new AppError('RESOURCE_NOT_FOUND', '接口不存在', 404);
    const o = await this.get(owner, orderId);
    if (o.provider !== 'mock') throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
    const paid = await this.fulfill(o.id, null, o.amount_fen);
    return { order: orderDto(paid), account: await this.account(owner) };
  }
  async notify(raw: string, header: (name: string) => string | undefined) {
    if (!this.pay) throw new AppError('RESOURCE_NOT_FOUND', '接口不存在', 404);
    this.pay.verify(raw, header);
    const body = JSON.parse(raw);
    const sealed = this.pay.decrypt(body?.resource);
    if (body.event_type === 'REFUND.SUCCESS') {
      if (!sealed.out_refund_no || !sealed.refund_id || sealed.refund_status !== 'SUCCESS')
        throw new AppError('PAYMENT_MISMATCH', '退款通知与订单不一致', 409);
      await this.syncRefund(sealed.out_refund_no, sealed.refund_id);
      return;
    }
    const orderId = orderIdFromTradeNo(sealed.out_trade_no);
    if (body.event_type !== 'TRANSACTION.SUCCESS' || !orderId || sealed.trade_state !== 'SUCCESS')
      throw new AppError('INVALID_SIGNATURE', '支付通知无效', 400);
    const order = (await this.db.query('SELECT * FROM credit_orders WHERE id=$1', [orderId])).rows[0];
    if (!order) throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
    this.assertTransaction(order, sealed);
    const updated = order.status === 'paid' ? order : await this.reconcileOne(order);
    if (updated.status !== 'paid' || updated.provider_transaction_id !== sealed.transaction_id)
      throw new AppError('PAYMENT_PENDING', '支付结果仍待确认', 503, true);
  }
  async syncRefund(outRefundNo: string, expectedRefundId?: string) {
    if (!this.pay) throw new AppError('PAYMENT_UNAVAILABLE', '购买暂未开放', 503);
    if (!/^[a-zA-Z0-9_*-]{1,64}$/.test(outRefundNo))
      throw new AppError('INVALID_INPUT', '退款单号无效');
    const refund = await this.pay.queryRefund(outRefundNo);
    const orderId = orderIdFromTradeNo(refund.out_trade_no);
    const amount = refund.amount?.refund;
    if (refund.status !== 'SUCCESS' || refund.out_refund_no !== outRefundNo || !refund.refund_id ||
        (expectedRefundId && expectedRefundId !== refund.refund_id) || !orderId || !refund.transaction_id ||
        refund.amount?.currency !== 'CNY' || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0)
      throw new AppError('PAYMENT_MISMATCH', '退款结果校验失败', 409);
    return this.db.transaction(async tx => {
      const order = (await tx.query('SELECT * FROM credit_orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
      if (!order || order.provider !== 'wechat' || order.status !== 'paid' ||
          order.provider_transaction_id !== refund.transaction_id || order.amount_fen !== refund.amount?.total)
        throw new AppError('PAYMENT_MISMATCH', '退款与支付记录不一致', 409);
      const saved = (await tx.query(
        'INSERT INTO credit_refunds(id,order_id,amount_fen) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING RETURNING id',
        [refund.refund_id, orderId, amount],
      )).rows[0];
      if (!saved) return orderDto(order);
      const total = order.refunded_fen + amount;
      if (total > order.amount_fen) throw new AppError('PAYMENT_MISMATCH', '累计退款超出订单金额', 409);
      const credits = Math.floor(order.credits * total / order.amount_fen) -
        Math.floor(order.credits * order.refunded_fen / order.amount_fen);
      const user = (await tx.query('SELECT credit_balance FROM users WHERE id=$1 FOR UPDATE', [order.owner_id])).rows[0];
      const debit = Math.min(user.credit_balance, credits);
      const balance = user.credit_balance - debit;
      await tx.query('UPDATE users SET credit_balance=$2,refunded_credit_debt=refunded_credit_debt+$3 WHERE id=$1',
        [order.owner_id, balance, credits - debit]);
      await tx.query("INSERT INTO credit_ledger(id,owner_id,delta,kind,balance_after) VALUES($1,$2,$3,'refund',$4)",
        [id(), order.owner_id, -debit, balance]);
      const updated = (await tx.query('UPDATE credit_orders SET refunded_fen=$2 WHERE id=$1 RETURNING *', [order.id, total])).rows[0];
      return orderDto(updated);
    });
  }
  private async fulfill(orderId: string, transactionId: string | null, paidFen: number) {
    return this.db.transaction(async (tx) => {
      const o = (await tx.query('SELECT * FROM credit_orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
      if (!o) throw new AppError('RESOURCE_NOT_FOUND', '订单不存在', 404);
      if (o.status === 'paid') {
        if (o.provider_transaction_id !== transactionId || o.amount_fen !== paidFen)
          throw new AppError('PAYMENT_MISMATCH', '支付结果与已到账记录不一致', 409);
        return o;
      }
      if (o.amount_fen !== paidFen)
        throw new AppError('PAYMENT_MISMATCH', '支付金额与订单不一致', 409);
      const user = (await tx.query('SELECT refunded_credit_debt FROM users WHERE id=$1 FOR UPDATE', [o.owner_id])).rows[0];
      const debtPaid = Math.min(Number(user.refunded_credit_debt), o.credits);
      const added = o.credits - debtPaid;
      const paid = (
        await tx.query(
          "UPDATE credit_orders SET status='paid',paid_at=now(),provider_transaction_id=$2,next_reconcile_at=NULL WHERE id=$1 RETURNING *",
          [o.id, transactionId],
        )
      ).rows[0];
      const balance = (
        await tx.query(
          'UPDATE users SET credit_balance=credit_balance+$2,refunded_credit_debt=refunded_credit_debt-$3 WHERE id=$1 RETURNING credit_balance',
          [o.owner_id, added, debtPaid],
        )
      ).rows[0].credit_balance;
      await tx.query(
        "INSERT INTO credit_ledger(id,owner_id,delta,kind,order_id,balance_after) VALUES($1,$2,$3,'purchase',$4,$5)",
        [id(), o.owner_id, added, o.id, balance],
      );
      return paid;
    });
  }
}
