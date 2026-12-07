import { createDecipheriv, createSign, createVerify, createPublicKey, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Config } from './config.js';
import { AppError } from '../../domain/src/index.js';
import type { WechatPaymentParams } from '../../contracts/src/index.js';

const HOST = 'https://api.mch.weixin.qq.com';
export interface WechatTransaction {
  trade_state?: string;
  transaction_id?: string;
  out_trade_no?: string;
  mchid?: string;
  appid?: string;
  amount?: { total?: number; payer_total?: number; currency?: string };
}

export interface WechatRefund {
  refund_id?: string;
  out_refund_no?: string;
  out_trade_no?: string;
  transaction_id?: string;
  status?: string;
  refund_status?: string;
  amount?: { total?: number; refund?: number; currency?: string };
}

// WeChat Pay API v3 client for mini-program JSAPI payments.
export class WechatPay {
  private key: string;
  private platformKey: ReturnType<typeof createPublicKey>;
  constructor(
    private c: Config,
    private request: typeof fetch = fetch,
  ) {
    const pem = c.wechatPayPrivateKey;
    this.key = pem.includes('BEGIN') ? pem.replace(/\\n/g, '\n') : readFileSync(pem, 'utf8');
    const platform = c.wechatPayPlatformKey;
    this.platformKey = createPublicKey(platform.includes('BEGIN') ? platform.replace(/\\n/g, '\n') : readFileSync(platform, 'utf8'));
  }
  sign(message: string) {
    return createSign('RSA-SHA256').update(message).sign(this.key, 'base64');
  }
  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
    const nonce = randomBytes(16).toString('hex'),
      timestamp = Math.floor(Date.now() / 1000).toString(),
      payload = body === undefined ? '' : JSON.stringify(body);
    const signature = this.sign(`${method}\n${path}\n${timestamp}\n${nonce}\n${payload}\n`);
    let response: Response;
    try {
      response = await this.request(HOST + path, {
        method,
        headers: {
          Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${this.c.wechatPayMchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.c.wechatPaySerial}"`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'lumisense-api',
          'Wechatpay-Serial': this.c.wechatPayPlatformSerial,
        },
        body: payload || undefined,
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new AppError('PAYMENT_UNAVAILABLE', '支付服务连接未完成，请重试', 503, true);
    }
    const raw = await response.text();
    this.verify(raw, (name) => response.headers.get(name) || undefined);
    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new AppError('PAYMENT_FAILED', '微信支付返回无法读取', 502, true);
    }
    if (!response.ok)
      throw new AppError('PAYMENT_FAILED', '支付暂未完成，请稍后重试', 502, true, {
        providerCode: (data as any)?.code,
      });
    return data;
  }
  verify(raw: string, header: (name: string) => string | undefined) {
    const timestamp = header('wechatpay-timestamp'),
      nonce = header('wechatpay-nonce'),
      signature = header('wechatpay-signature'),
      serial = header('wechatpay-serial');
    if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
        !nonce || !signature || serial !== this.c.wechatPayPlatformSerial ||
        !createVerify('RSA-SHA256').update(timestamp + '\n' + nonce + '\n' + raw + '\n')
          .verify(this.platformKey, signature, 'base64'))
      throw new AppError('INVALID_SIGNATURE', '微信支付签名校验失败', 400);
  }
  async prepay(input: { outTradeNo: string; description: string; amountFen: number; openid: string }) {
    const data = await this.call('POST', '/v3/pay/transactions/jsapi', {
      appid: this.c.wechatAppId,
      mchid: this.c.wechatPayMchId,
      description: input.description,
      out_trade_no: input.outTradeNo,
      notify_url: this.c.wechatPayNotifyUrl,
      amount: { total: input.amountFen, currency: 'CNY' },
      payer: { openid: input.openid },
    });
    if (typeof data.prepay_id !== 'string')
      throw new AppError('PAYMENT_FAILED', '支付下单未完成，请重试', 502, true);
    return data.prepay_id as string;
  }
  paymentParams(prepayId: string): WechatPaymentParams {
    const timeStamp = Math.floor(Date.now() / 1000).toString(),
      nonceStr = randomBytes(16).toString('hex'),
      pkg = 'prepay_id=' + prepayId;
    return {
      timeStamp,
      nonceStr,
      package: pkg,
      signType: 'RSA',
      paySign: this.sign(`${this.c.wechatAppId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`),
    };
  }
  query(outTradeNo: string): Promise<WechatTransaction> {
    return this.call(
      'GET',
      `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(this.c.wechatPayMchId)}`,
    );
  }
  async close(outTradeNo: string) {
    await this.call('POST', `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}/close`, {
      mchid: this.c.wechatPayMchId,
    });
  }
  queryRefund(outRefundNo: string): Promise<WechatRefund> {
    return this.call('GET', `/v3/refund/domestic/refunds/${encodeURIComponent(outRefundNo)}`);
  }
  // Notification resources are AES-256-GCM sealed with the merchant APIv3 key.
  decrypt(resource: any): WechatTransaction & WechatRefund {
    if (typeof resource?.ciphertext !== 'string' || typeof resource?.nonce !== 'string')
      throw new AppError('INVALID_SIGNATURE', '支付通知无效', 400);
    try {
      const data = Buffer.from(resource.ciphertext, 'base64'),
        decipher = createDecipheriv(
          'aes-256-gcm',
          Buffer.from(this.c.wechatPayApiV3Key),
          Buffer.from(resource.nonce),
        );
      decipher.setAuthTag(data.subarray(data.length - 16));
      if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data));
      return JSON.parse(
        Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString(
          'utf8',
        ),
      );
    } catch {
      throw new AppError('INVALID_SIGNATURE', '支付通知无效', 400);
    }
  }
}
