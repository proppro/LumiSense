import sharp from 'sharp';
import type { Database, Row } from './database.js';
import type { Config } from './config.js';
import type { ObjectStorage } from '../../storage/src/index.js';
import { AppError, hash, id, sign } from '../../domain/src/index.js';
export class AssetService {
  constructor(
    public db: Database,
    public store: ObjectStorage,
    public c: Config,
  ) {}
  async get(assetId: string, owner?: string) {
    const r = (
      await this.db.query(
        "SELECT * FROM assets WHERE id=$1 AND deleted_at IS NULL AND state<>'deleting'" +
          (owner ? ' AND owner_id=$2' : ''),
        owner ? [assetId, owner] : [assetId],
      )
    ).rows[0];
    if (!r) throw new AppError('RESOURCE_NOT_FOUND', '作品资源不存在', 404);
    return r;
  }
  async save(owner: string, role: string, data: Buffer, derivedFrom?: string) {
    const meta = await sharp(data).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format || ''))
      throw new AppError('UNSUPPORTED_IMAGE', '图片格式无法保存', 422);
    const mime = `image/${meta.format}`,
      assetId = id(),
      objectKey = `${owner}/${assetId}.${meta.format === 'jpeg' ? 'jpg' : meta.format}`;
    await this.store.put(objectKey, data, mime);
    try {
      await this.db.transaction(async (tx) => {
        // Reference creation and cleanup both take the owner lock first.
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
        if (derivedFrom) {
          const parent = (
            await tx.query(
              "SELECT id FROM assets WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL AND state NOT IN ('deleting','deleted')",
              [derivedFrom, owner],
            )
          ).rows[0];
          if (!parent) throw new AppError('RESOURCE_NOT_FOUND', '原资源已不可用', 404);
        }
        await tx.query(
          'INSERT INTO assets(id,owner_id,role,derived_from_asset_id,object_key,mime_type,width,height,byte_size,sha256,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
          [
            assetId,
            owner,
            role,
            derivedFrom || null,
            objectKey,
            mime,
            meta.width,
            meta.height,
            data.length,
            hash(data),
            'ready',
          ],
        );
      });
    } catch (e) {
      await this.store.delete(objectKey);
      throw e;
    }
    return assetId;
  }
  async read(assetId: string, owner?: string) {
    const a = await this.get(assetId, owner);
    return this.store.get(a.object_key);
  }
  async url(asset: Row, ttl = 600) {
    if (asset.state !== 'ready') throw new AppError('ASSET_NOT_READY', '照片尚未准备好', 409);
    if (this.store.signedUrl) return this.store.signedUrl(asset.object_key, ttl);
    const token = sign({ assetId: asset.id, expires: Date.now() + ttl * 1000 }, this.c.signingSecret);
    return `${this.c.baseUrl}/api/v1/files/${token}`;
  }
  /**
   * URL handed to the image provider. Local storage behind a loopback/LAN base URL is unreachable
   * from Seedream, so the reference is inlined as a Data URL (supported by the official API).
   */
  async providerUrl(asset: Row, ttl = 600) {
    if (this.store.signedUrl || !privateBaseUrl(this.c.baseUrl)) return this.url(asset, ttl);
    if (asset.state !== 'ready') throw new AppError('ASSET_NOT_READY', '照片尚未准备好', 409);
    const data = await this.store.get(asset.object_key);
    return `data:${asset.mime_type};base64,` + data.toString('base64');
  }
  async dto(assetId: string, owner: string) {
    const a = await this.get(assetId, owner);
    const preview =
      a.role === 'source_raw' && a.state === 'ready'
        ? (
            await this.db.query(
              "SELECT * FROM assets WHERE derived_from_asset_id=$1 AND role='source_normalized' AND state='ready' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
              [a.id],
            )
          ).rows[0] || a
        : a;
    return {
      id: a.id,
      state: a.state,
      width: preview.width,
      height: preview.height,
      ...(a.state === 'ready' ? { previewUrl: await this.url(preview) } : {}),
    };
  }
}
export function privateBaseUrl(baseUrl: string) {
  let host = '';
  try {
    host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return true;
  }
  if (host === 'localhost' || host.endsWith('.local') || host === '::1' || host === '0.0.0.0') return true;
  const n = host.split('.').map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isInteger(x))) return false;
  return n[0] === 127 || n[0] === 10 || (n[0] === 192 && n[1] === 168) || (n[0] === 172 && n[1] >= 16 && n[1] <= 31) || (n[0] === 169 && n[1] === 254);
}
