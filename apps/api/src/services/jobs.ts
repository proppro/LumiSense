import { randomInt } from 'node:crypto';
import type { Config } from '../../../../packages/runtime/src/config.js';
import type { Database, Row } from '../../../../packages/runtime/src/database.js';
import { AssetService } from '../../../../packages/runtime/src/assets.js';
import { assertCanGenerate } from '../../../../packages/runtime/src/credits.js';
import {
  ACTIVE_STATUSES,
  STYLE_COPY,
  STYLE_IDS,
  type JobDto,
  type StyleId,
  type ExportVariant,
} from '../../../../packages/contracts/src/index.js';
import { AppError, id, requestHash } from '../../../../packages/domain/src/index.js';
import {
  createGenerationConfig,
  isSeedreamConfig,
  isCurrentGenerationConfig,
  styleVersion,
  isSeedreamStyle,
  refreshGenerationConfig,
  validGenerationConfig,
} from '../../../../packages/providers/src/index.js';
export const iso = (v: any) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
export class JobService {
  constructor(
    public db: Database,
    public assets: AssetService,
    public c: Config,
  ) {}
  /** True when at least one style can generate. */
  enabled() {
    return STYLE_IDS.some((style) => this.styleEnabled(style));
  }
  /** Every style generates through Seedream and needs the Ark key. */
  styleEnabled(style: StyleId) {
    return this.c.generationEnabled && !!this.c.arkKey && isSeedreamStyle(style);
  }
  async dto(j: Row, includeSource = true): Promise<JobDto> {
    let sourceUrl: string | undefined;
    if (includeSource) {
      try {
        sourceUrl = await this.assets.url(await this.assets.get(j.normalized_source_asset_id || j.source_asset_id, j.owner_id));
      } catch (error) {
        if (!(error instanceof AppError) || !['RESOURCE_NOT_FOUND', 'ASSET_NOT_READY'].includes(error.code)) throw error;
      }
    }
    const workRemoved = j.work_id && !(await this.db.query(
      'SELECT id FROM works WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL',
      [j.work_id, j.owner_id],
    )).rows.length;
    return {
      id: j.id,
      status: j.status,
      styleId: j.style_id,
      sourceAssetId: j.source_asset_id,
      sourceUrl,
      workId: workRemoved ? null : j.work_id,
      ...(workRemoved ? { workRemoved: true } : {}),
      preferredExportVariant: j.preferred_export_variant,
      supersededByJobId: j.superseded_by_job_id,
      error: j.last_error_code
        ? {
            code: j.last_error_code,
            message: j.last_error_message || '创作未完成',
            retryable: ![
              'PROVIDER_AUTH',
              'PROVIDER_BALANCE',
              'CONTENT_REJECTED',
              'PROVIDER_TEXT_REJECTED',
              'PROVIDER_PARAMETERS',
              'JOB_ABANDONED',
            ].includes(j.last_error_code),
          }
        : null,
      retryAfterMs: 2000,
      requestedAt: iso(j.requested_at),
    };
  }
  async get(owner: string, jobId: string) {
    const j = (
      await this.db.query('SELECT * FROM generation_jobs WHERE id=$1 AND owner_id=$2', [jobId, owner])
    ).rows[0];
    if (!j) throw new AppError('RESOURCE_NOT_FOUND', '创作记录不存在', 404);
    return j;
  }
  async active(owner: string) {
    return (
      await this.db.query(
        'SELECT * FROM generation_jobs WHERE owner_id=$1 AND status=ANY($2::text[]) ORDER BY requested_at DESC LIMIT 1',
        [owner, ACTIVE_STATUSES],
      )
    ).rows[0];
  }
  async recentFailure(owner: string) {
    return (await this.db.query(
      "SELECT * FROM generation_jobs WHERE owner_id=$1 AND status='failed' AND last_error_code IS DISTINCT FROM 'JOB_ABANDONED' AND requested_at>now()-interval '7 days' AND NOT EXISTS(SELECT 1 FROM generation_jobs newer WHERE newer.owner_id=$1 AND newer.requested_at>generation_jobs.requested_at) ORDER BY requested_at DESC LIMIT 1",
      [owner],
    )).rows[0];
  }
  async abandon(owner: string, jobId: string) {
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const row = (await tx.query('SELECT * FROM generation_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE', [jobId, owner])).rows[0];
      if (!row) throw new AppError('RESOURCE_NOT_FOUND', '创作记录不存在', 404);
      if (row.last_error_code === 'JOB_ABANDONED') return { abandoned: true };
      if (!['outcome_unknown', 'failed'].includes(row.status))
        throw new AppError('CANNOT_ABANDON', '这次创作无法关闭', 409);
      await tx.query(
        "UPDATE generation_jobs SET status='failed',last_error_code='JOB_ABANDONED',last_error_message='这次创作已关闭',closed_at=now(),lease_owner=NULL,lease_until=NULL,lease_version=lease_version+1 WHERE id=$1",
        [jobId],
      );
      return { abandoned: true };
    });
  }
  async create(
    owner: string,
    key: string,
    input: {
      sourceAssetId?: string;
      styleId?: StyleId;
      compositionRatio?: string;
      preferredExportVariant?: ExportVariant;
    },
    mode: { parentId?: string; workId?: string; ack?: boolean } = {},
  ) {
    if (!/^[a-zA-Z0-9_-]{12,128}$/.test(key)) throw new AppError('INVALID_INPUT', '提交标识无效');
    const digest = requestHash({ input, mode });
    return this.db.transaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const old = (
        await tx.query('SELECT * FROM generation_jobs WHERE owner_id=$1 AND idempotency_key=$2', [owner, key])
      ).rows[0];
      if (old) {
        if (old.request_hash !== digest)
          throw new AppError('IDEMPOTENCY_CONFLICT', '提交标识与创作参数不一致', 409);
        return old;
      }
      let parent: Row | undefined, original: Row | undefined;
      if (mode.parentId) {
        parent = (
          await tx.query('SELECT * FROM generation_jobs WHERE id=$1 AND owner_id=$2 FOR UPDATE', [
            mode.parentId,
            owner,
          ])
        ).rows[0];
        if (!parent) throw new AppError('RESOURCE_NOT_FOUND', '创作记录不存在', 404);
        if (parent.status === 'superseded')
          return (await tx.query('SELECT * FROM generation_jobs WHERE id=$1', [parent.superseded_by_job_id]))
            .rows[0];
        if (parent.status === 'succeeded') return parent;
        if (parent.last_error_code === 'JOB_ABANDONED') throw new AppError('JOB_ABANDONED', '这次创作已关闭，请开始新的创作', 409);
        if (!['failed', 'outcome_unknown'].includes(parent.status))
          throw new AppError('ACTIVE_JOB_EXISTS', '这件作品仍在创作', 409, false, { jobId: parent.id });
        if (parent.status === 'outcome_unknown' && !mode.ack)
          throw new AppError('UNKNOWN_ACK_REQUIRED', '重新创作可能再次消耗额度，请先确认', 409);
        original = parent;
      }
      if (mode.workId) {
        original = (
          await tx.query(
            'SELECT j.* FROM works w JOIN generation_jobs j ON j.id=w.generation_job_id WHERE w.id=$1 AND w.owner_id=$2 AND w.deleted_at IS NULL',
            [mode.workId, owner],
          )
        ).rows[0];
        if (!original) throw new AppError('RESOURCE_NOT_FOUND', '作品不存在', 404);
      }
      const active = (
        await tx.query(
          'SELECT id FROM generation_jobs WHERE owner_id=$1 AND status=ANY($2::text[]) AND id<>$3',
          [owner, ACTIVE_STATUSES, parent?.id || '00000000-0000-0000-0000-000000000000'],
        )
      ).rows[0];
      if (active)
        throw new AppError('ACTIVE_JOB_EXISTS', '已有作品正在创作', 409, false, { jobId: active.id });
      const previousAttempt = parent?.current_attempt_id
        ? (
            await tx.query('SELECT * FROM generation_attempts WHERE id=$1 AND job_id=$2', [
              parent.current_attempt_id,
              parent.id,
            ])
          ).rows[0]
        : undefined;
      const reusable = parent?.reused_result_asset_id || previousAttempt?.result_asset_id;
      const reusableLocator =
        !reusable &&
        previousAttempt?.result_locator_encrypted &&
        new Date(previousAttempt.result_expires_at).getTime() > Date.now();
      const sourceId = original?.source_asset_id || input.sourceAssetId,
        style = original?.style_id || input.styleId;
      const known = !!style && Object.prototype.hasOwnProperty.call(STYLE_COPY, style);
      if (!reusable && !reusableLocator && !(known ? this.styleEnabled(style!) : this.enabled()))
        throw new AppError('GENERATION_UNAVAILABLE', '创作服务尚未启用，请稍后再试', 503);
      if (!sourceId || !style || !(style in STYLE_COPY))
        throw new AppError('INVALID_INPUT', '请选择照片与样式');
      const source = (
        await tx.query(
          'SELECT * FROM assets WHERE id=$1 AND owner_id=$2 AND state=$3 AND deleted_at IS NULL',
          [sourceId, owner, 'ready'],
        )
      ).rows[0];
      if (!source || source.role !== 'source_raw')
        throw new AppError('RESOURCE_NOT_FOUND', '可用的照片不存在', 404);
      if (input.compositionRatio === '2:3' && style !== 'red-masthead')
        throw new AppError('INVALID_INPUT', '此样式不支持该比例');
      await assertCanGenerate(tx, this.c, owner);
      if (!reusable && !reusableLocator) {
        const limits = (await tx.query(
          "SELECT count(*)::integer AS personal,min(requested_at)+interval '24 hours' AS retry_at FROM generation_jobs WHERE owner_id=$1 AND requested_at>now()-interval '24 hours' AND reused_result_asset_id IS NULL AND NOT EXISTS(SELECT 1 FROM generation_attempts a WHERE a.job_id=generation_jobs.id AND NOT a.generation_requested)",
          [owner],
        )).rows[0];
        if (limits.personal >= this.c.userDailyLimit)
          throw new AppError('USER_CREATION_LIMIT', '过去 24 小时的创作提交次数已用完', 429, false, { retryAt: iso(limits.retry_at) });
      }
      const normalized =
        original?.normalized_source_asset_id ||
        (
          await tx.query(
            "SELECT id FROM assets WHERE derived_from_asset_id=$1 AND role='source_normalized' AND state='ready' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
            [sourceId],
          )
        ).rows[0]?.id;
      if (!normalized) throw new AppError('ASSET_NOT_READY', '照片仍在检查中', 409);
      const neededAssets = [normalized, reusable].filter(Boolean);
      const availableAssets = (
        await tx.query(
          "SELECT id FROM assets WHERE id=ANY($1::uuid[]) AND owner_id=$2 AND state='ready' AND deleted_at IS NULL",
          [neededAssets, owner],
        )
      ).rows;
      if (availableAssets.length !== new Set(neededAssets).size)
        throw new AppError('ASSET_NOT_READY', '照片或画作已不可用，请重新上传照片', 409);
      const referenceId = original?.reference_asset_id
        ? (
            await tx.query(
              "SELECT id FROM assets WHERE id=$1 AND owner_id=$2 AND state='ready' AND deleted_at IS NULL",
              [original.reference_asset_id, owner],
            )
          ).rows[0]?.id
        : null;
      const seed = mode.parentId ? original!.seed : randomInt(1, 2147483647);
      // Keep a recoverable paid result; only a fresh request can adopt a new style.
      const size = (await tx.query('SELECT width,height FROM assets WHERE id=$1', [normalized])).rows[0];
      const upgradeLegacy = parent && !reusable && !reusableLocator &&
        validGenerationConfig(original!.generation_config) && (!isCurrentGenerationConfig(original!.generation_config) || original!.model !== this.c.seedreamModel);
      const gen = parent && !upgradeLegacy
        ? { ...original!.generation_config, seed }
        : original && isSeedreamConfig(original.generation_config)
          ? refreshGenerationConfig(original.generation_config, seed, size, this.c.seedreamModel)
          : createGenerationConfig(style, this.c, seed, size);
      if (
        !validGenerationConfig(gen) ||
        (original && original.template_version !== 'photo-art-v1')
      )
        throw new AppError('GENERATION_CONFIG_UNAVAILABLE', '原来的创作配置已不可用，请重新选择样式', 409);
      const jobId = id();
      if (parent)
        await tx.query(
          "UPDATE generation_jobs SET status='superseded',closed_at=now(),lease_version=lease_version+1,lease_owner=NULL,lease_until=NULL WHERE id=$1",
          [parent.id],
        );
      const row = (
        await tx.query(
          `INSERT INTO generation_jobs(id,owner_id,source_asset_id,normalized_source_asset_id,reference_asset_id,reused_result_asset_id,parent_job_id,based_on_work_id,style_id,style_version,template_version,prompt_version,model,seed,generation_config,preferred_export_variant,idempotency_key,request_hash,status,resume_stage) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'queued',$19) RETURNING *`,
          [
            jobId,
            owner,
            sourceId,
            normalized,
            !upgradeLegacy && original?.generation_config?.reference === gen.reference ? referenceId || null : null,
            reusable || null,
            parent?.id || null,
            mode.workId || null,
            style,
            parent && !upgradeLegacy ? original!.style_version : styleVersion(style),
            original?.template_version || 'photo-art-v1',
            parent && !upgradeLegacy
              ? original!.prompt_version
              : gen.promptVersion || (!upgradeLegacy && original?.prompt_version) || `${style}-v1`,
            gen.model,
            seed,
            JSON.stringify(gen),
            'painting',
            key,
            digest,
            reusable ? 'composing' : reusableLocator ? 'persisting' : 'preparing',
          ],
        )
      ).rows[0];
      if (reusableLocator) {
        // Give the child its own recovery record. It must not mutate the parent's
        // attempt or count a download recovery as another supplier request.
        const attemptId = id();
        await tx.query(
          `INSERT INTO generation_attempts(id,job_id,sequence,state,provider,response_received_at,provider_request_id,trace_id,result_locator_encrypted,result_expires_at,recovered_from_attempt_id,generation_requested) VALUES($1,$2,1,'received',$3,$4,$5,$6,$7,$8,$9,false)`,
          [
            attemptId,
            jobId,
            previousAttempt!.provider,
            previousAttempt!.response_received_at,
            previousAttempt!.provider_request_id,
            previousAttempt!.trace_id,
            previousAttempt!.result_locator_encrypted,
            previousAttempt!.result_expires_at,
            previousAttempt!.id,
          ],
        );
        await tx.query('UPDATE generation_jobs SET current_attempt_id=$2 WHERE id=$1', [jobId, attemptId]);
        row.current_attempt_id = attemptId;
      }
      if (parent)
        await tx.query('UPDATE generation_jobs SET superseded_by_job_id=$2 WHERE id=$1', [parent.id, jobId]);
      return row;
    });
  }
}
