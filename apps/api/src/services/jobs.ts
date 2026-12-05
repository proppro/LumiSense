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
  async dto(j: Row): Promise<JobDto> {
    return {
      id: j.id,
      status: j.status,
      styleId: j.style_id,
      sourceAssetId: j.source_asset_id,
      sourceUrl: await this.assets.url(
        await this.assets.get(j.normalized_source_asset_id || j.source_asset_id),
      ),
      workId: j.work_id,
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
      await assertCanGenerate(tx, this.c, owner);
      await tx.query('SELECT id FROM quota_lock WHERE id=1 FOR UPDATE');
      const limits = (
        await tx.query(
          "SELECT count(*)::integer AS total,count(*) FILTER(WHERE owner_id=$1)::integer AS personal FROM generation_jobs WHERE requested_at>now()-interval '24 hours'",
          [owner],
        )
      ).rows[0];
      if (limits.personal >= this.c.userDailyLimit || limits.total >= this.c.globalDailyLimit)
        throw new AppError('RATE_LIMITED', '今天的创作额度已用完，请稍后再试', 429);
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
      // A plain retry keeps its original request, including the output frame.
      const size = (await tx.query('SELECT width,height FROM assets WHERE id=$1', [normalized])).rows[0];
      const gen = parent
        ? { ...original!.generation_config, seed }
        : original && isSeedreamConfig(original.generation_config)
          ? refreshGenerationConfig(original.generation_config, seed, size)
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
            original?.generation_config?.reference === gen.reference ? referenceId || null : null,
            reusable || null,
            parent?.id || null,
            mode.workId || null,
            style,
            parent ? original!.style_version : style === 'blackboard' ? '21' : style === 'crayon' ? '7' : style === 'oilpaint' ? '9' : style === 'tag' ? '6' : style === 'tile' ? '6' : style === 'newspaper' ? '3' : style === 'gentle-sign' ? '13' : style === 'comic-angel' ? '16.5' : style === 'red-masthead' ? '2.1' : style === 'sugar-rush' ? '5' : style === 'sketch-diary' ? '6.13' : style === 'geometric-storybook' ? '7' : original?.style_version || '1',
            original?.template_version || 'photo-art-v1',
            parent ? original!.prompt_version : gen.promptVersion || original?.prompt_version || `${style}-v1`,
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
