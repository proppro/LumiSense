import type { Database, Row, Sql } from '../../../../packages/runtime/src/database.js';
import { AssetService } from '../../../../packages/runtime/src/assets.js';
import { AppError, dateLabels, interval, sign, verify } from '../../../../packages/domain/src/index.js';
import type { WorkDto, ExportVariant } from '../../../../packages/contracts/src/index.js';
import { iso } from './jobs.js';
export class WorkService {
  constructor(
    public db: Database,
    public assets: AssetService,
  ) {}
  // Resolve metadata in the same snapshot as the page. Sign only after releasing the connection.
  private async pageAssets(tx: Sql, owner: string, works: Row[], detail = false) {
    const ids = new Set<string>();
    for (const w of works) {
      ids.add(w.thumbnail_asset_id);
      ids.add(w.composite_asset_id);
      if (detail) ids.add(w.painting_asset_id);
    }
    const assets = new Map<string, Row>();
    if (!ids.size) return assets;
    const { rows } = await tx.query(
      `SELECT id,object_key,state FROM assets
       WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND state<>'deleting'`,
      [owner, [...ids]],
    );
    for (const row of rows) assets.set(row.id, row);
    if (assets.size !== ids.size) throw new AppError('RESOURCE_NOT_FOUND', '作品资源不存在', 404);
    return assets;
  }
  async dto(w: Row, detail = false): Promise<WorkDto> {
    return this.formatWork(w, await this.pageAssets(this.db, w.owner_id, [w], detail), detail);
  }
  private async formatWork(w: Row, assets: Map<string, Row>, detail = false): Promise<WorkDto> {
    const compositeUrl = await this.assets.url(assets.get(w.composite_asset_id)!);

    return {
      id: w.id,
      styleId: w.style_id,
      styleName: w.style_name_snapshot,
      styleSubtitle: w.style_subtitle_snapshot,
      createdAt: iso(w.created_at),
      sourceAssetId: w.source_asset_id,
      preferredExportVariant: 'painting',
      thumbnailUrl: await this.assets.url(assets.get(w.thumbnail_asset_id)!),
      compositeUrl,
      ...(detail
        ? {
            paintingUrl:
              w.painting_asset_id === w.composite_asset_id
                ? compositeUrl
                : await this.assets.url(assets.get(w.painting_asset_id)!),
          }
        : {}),
    };
  }
  async get(owner: string, workId: string, includeDeleted = false) {
    const w = (
      await this.db.query(
        `SELECT w.*,j.preferred_export_variant FROM works w JOIN generation_jobs j ON j.id=w.generation_job_id WHERE w.id=$1 AND w.owner_id=$2 ${includeDeleted ? '' : 'AND w.deleted_at IS NULL'}`,
        [workId, owner],
      )
    ).rows[0];
    if (!w) throw new AppError('RESOURCE_NOT_FOUND', '作品不存在', 404);
    return w;
  }
  async groups(owner: string, month: string, tz: string) {
    const bounds = interval(month, tz, 'month');
    const snapshot = await this.db.transaction(async (tx) => {
      const revision = (await tx.query('SELECT library_revision FROM users WHERE id=$1', [owner])).rows[0]
        .library_revision;
      const rows = (
        await tx.query(
          `SELECT DISTINCT ON ((created_at AT TIME ZONE $4)::date) w.*,((created_at AT TIME ZONE $4)::date)::text AS date_key,count(*) OVER(PARTITION BY (created_at AT TIME ZONE $4)::date)::integer AS count FROM works w WHERE owner_id=$1 AND deleted_at IS NULL AND created_at >= $2::timestamptz AND created_at < $3::timestamptz ORDER BY (created_at AT TIME ZONE $4)::date DESC,created_at DESC,id DESC`,
          [owner, bounds.start, bounds.end, tz],
        )
      ).rows;
      return { revision, rows, assets: await this.pageAssets(tx, owner, rows) };
    }, true);
    return {
      month,
      timeZone: tz,
      serverNow: new Date().toISOString(),
      libraryRevision: snapshot.revision,
      groups: await Promise.all(
        snapshot.rows.map(async (w) => ({
          dateKey: w.date_key,
          ...dateLabels(w.date_key, tz),
          count: w.count,
          coverWork: await this.formatWork(w, snapshot.assets),
        })),
      ),
    };
  }
  async months(owner: string, tz: string) {
    return (
      await this.db.query(
        "SELECT DISTINCT to_char(created_at AT TIME ZONE $2,'YYYY-MM') AS month FROM works WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY month DESC",
        [owner, tz],
      )
    ).rows.map((r) => r.month);
  }
  async album(owner: string, date: string, tz: string, limit: number, cursor?: string) {
    const bounds = interval(date, tz, 'day');
    let after: any;
    if (cursor) {
      after = verify<any>(cursor, this.assets.c.signingSecret);
      if (after.owner !== owner || after.date !== date || after.tz !== tz)
        throw new AppError('INVALID_INPUT', '分页信息无效');
    }
    const result = await this.db.transaction(async (tx) => {
      const revision = (await tx.query('SELECT library_revision FROM users WHERE id=$1', [owner])).rows[0]
        .library_revision;
      if (after && after.revision !== revision) throw new AppError('LIBRARY_CHANGED', '作品库已更新', 409);
      const p: unknown[] = [owner, bounds.start, bounds.end];
      const where =
        'owner_id=$1 AND deleted_at IS NULL AND created_at >= $2::timestamptz AND created_at < $3::timestamptz';
      const total = (await tx.query(`SELECT count(*)::integer AS count FROM works WHERE ${where}`, p)).rows[0]
        .count;
      let extra = '';
      if (after) {
        p.push(after.createdAt, after.id);
        extra = ' AND (created_at,id)<($4::timestamptz,$5::uuid)';
      }
      p.push(limit + 1);
      const rows = (
        await tx.query(
          `SELECT *, created_at::text AS cursor_created_at FROM works WHERE ${where}${extra} ORDER BY created_at DESC,id DESC LIMIT $${p.length}`,
          p,
        )
      ).rows;
      const page = rows.slice(0, limit);
      return {
        revision,
        total,
        rows: page,
        more: rows.length > limit,
        assets: await this.pageAssets(tx, owner, page),
      };
    }, true);
    const { more, rows } = result;
    const last = rows.at(-1);
    return {
      date,
      timeZone: tz,
      total: result.total,
      libraryRevision: result.revision,
      snapshotAt: new Date().toISOString(),
      nextCursor:
        more && last
          ? sign(
              { owner, date, tz, revision: result.revision, createdAt: last.cursor_created_at, id: last.id },
              this.assets.c.signingSecret,
            )
          : null,
      works: await Promise.all(rows.map((w) => this.formatWork(w, result.assets))),
      ...dateLabels(date, tz),
    };
  }
  async export(owner: string, workId: string, variant: ExportVariant) {
    const w = await this.get(owner, workId);
    const a = await this.assets.get(
      variant === 'painting' ? w.painting_asset_id : w.composite_asset_id,
      owner,
    );
    return {
      url: await this.assets.url(a),
      mimeType: a.mime_type,
      width: a.width,
      height: a.height,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      filename: `yinggan_${iso(w.created_at).slice(0, 10).replaceAll('-', '')}_${w.id.slice(0, 8)}_${variant}.jpg`,
    };
  }
  async remove(owner: string, workId: string) {
    await this.db.transaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const w = (
        await tx.query('SELECT id,deleted_at FROM works WHERE id=$1 AND owner_id=$2', [workId, owner])
      ).rows[0];
      if (!w) throw new AppError('RESOURCE_NOT_FOUND', '作品不存在', 404);
      if (w.deleted_at) return;
      await tx.query('UPDATE works SET deleted_at=now() WHERE id=$1', [workId]);
      await tx.query('UPDATE users SET library_revision=library_revision+1 WHERE id=$1', [owner]);
    });
  }
}
