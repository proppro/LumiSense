import type { Database, Row } from '../../../packages/runtime/src/database.js';
import { AssetService } from '../../../packages/runtime/src/assets.js';
import { chargeGeneration, CreditService } from '../../../packages/runtime/src/credits.js';
import {
  ProviderError,
  encryptLocator,
  decryptLocator,
  type ImageProvider,
} from '../../../packages/providers/src/core.js';
import { RoutingProvider, followsPhoto, styleVersion, isCurrentGenerationConfig, isSeedreamConfig, refreshGenerationConfig, createGenerationConfig } from '../../../packages/providers/src/index.js';
import {
  normalizePhoto,
  validateGenerated,
  finishPainting,
  prepareProviderReference,
} from '../../../packages/image-pipeline/src/index.js';
import { AppError, id } from '../../../packages/domain/src/index.js';
import { STYLE_COPY, type StyleId } from '../../../packages/contracts/src/index.js';

const CLEANABLE_ASSET = `a.deleted_at IS NULL
  AND a.created_at<now()-interval '24 hours'
  AND a.state IN ('ready','rejected','expired','deleting')
  AND (a.cleanup_lease_until IS NULL OR a.cleanup_lease_until<now())
  AND NOT EXISTS(SELECT 1 FROM works w WHERE w.deleted_at IS NULL AND a.id IN(w.source_asset_id,w.painting_asset_id,w.composite_asset_id,w.thumbnail_asset_id))
  AND NOT EXISTS(SELECT 1 FROM generation_jobs j WHERE
    (j.status IN ('queued','preparing','generating','persisting','composing','outcome_unknown')
      OR (j.status='succeeded' AND EXISTS(SELECT 1 FROM works w WHERE w.generation_job_id=j.id AND w.deleted_at IS NULL))
      OR j.requested_at>now()-interval '7 days')
    AND a.id IN(j.source_asset_id,j.normalized_source_asset_id,j.reference_asset_id,j.reused_result_asset_id))
  AND NOT EXISTS(SELECT 1 FROM generation_attempts t JOIN generation_jobs j ON j.id=t.job_id WHERE t.result_asset_id=a.id AND
    (j.requested_at>now()-interval '7 days' OR j.status IN ('queued','preparing','generating','persisting','composing','outcome_unknown')))
  AND NOT EXISTS(SELECT 1 FROM assets child WHERE child.derived_from_asset_id=a.id AND child.deleted_at IS NULL)`;

export class Worker {
  private busy = false;
  private validating = false;
  private cleaning = false;
  private timer?: ReturnType<typeof setInterval>;
  private uploadsTimer?: ReturnType<typeof setInterval>;
  private maintenanceTimer?: ReturnType<typeof setInterval>;
  private tasks = new Set<Promise<unknown>>();
  private lastError?: string;
  private credits: CreditService;
  readonly name = 'worker-' + id();
  constructor(
    public db: Database,
    public assets: AssetService,
    public provider: ImageProvider = new RoutingProvider(assets.c),
  ) {
    this.credits = new CreditService(db, assets.c);
  }
  start() {
    this.timer = setInterval(() => this.launch(this.tick()), 1000);
    this.uploadsTimer = setInterval(() => this.launch(this.validateUploads()), 500);
    this.maintenanceTimer = setInterval(() => this.launch(this.maintenance()), 15000);
    this.launch(this.maintenance());
  }
  private launch(p: Promise<unknown>) {
    this.tasks.add(p);
    p.catch((e) => {
      this.lastError = e instanceof AppError ? e.code : 'WORKER_ERROR';
      console.error('Worker operation failed:', this.lastError);
    }).finally(() => this.tasks.delete(p));
  }
  async stop() {
    clearInterval(this.timer);
    clearInterval(this.uploadsTimer);
    clearInterval(this.maintenanceTimer);
    await Promise.allSettled([...this.tasks]);
  }
  async validateUploads() {
    if (this.validating) return;
    this.validating = true;
    try {
      const u = await this.db.transaction(async (tx) => {
        const r = (
          await tx.query(
            "SELECT * FROM uploads WHERE state='validating' AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED",
          )
        ).rows[0];
        if (!r) return;
        return (
          await tx.query(
            "UPDATE uploads SET lease_owner=$2,lease_until=now()+interval '60 seconds',lease_version=lease_version+1 WHERE id=$1 RETURNING *",
            [r.id, this.name],
          )
        ).rows[0];
      });
      if (!u) return;
      const heartbeat = setInterval(
        () =>
          this.launch(
            this.db.query(
              "UPDATE uploads SET lease_until=now()+interval '60 seconds' WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND state='validating'",
              [u.id, this.name, u.lease_version],
            ),
          ),
        10000,
      );
      try {
        const data = await this.assets.read(u.asset_id);
        let photo;
        try {
          photo = await normalizePhoto(data);
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw new AppError('UNSUPPORTED_IMAGE', '这张照片无法解码，请更换照片', 422);
        }
        await this.assets.save(u.owner_id, 'source_normalized', photo.normalized, u.asset_id);
        await this.db.transaction(async (tx) => {
          const changed = await tx.query(
            "UPDATE uploads SET state='ready',lease_until=NULL WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND state='validating' RETURNING id",
            [u.id, this.name, u.lease_version],
          );
          if (changed.rows.length)
            await tx.query("UPDATE assets SET state='ready' WHERE id=$1", [u.asset_id]);
        });
      } catch (e) {
        const invalid = e instanceof AppError && [413, 422].includes(e.status);
        if (!invalid && u.validation_retries < 3) {
          await this.db.query(
            "UPDATE uploads SET validation_retries=validation_retries+1,lease_owner=NULL,lease_until=now()+interval '5 seconds' WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND state='validating'",
            [u.id, this.name, u.lease_version],
          );
          return;
        }
        const code = invalid ? e.code : 'UPLOAD_STORAGE_UNAVAILABLE';
        await this.db.transaction(async (tx) => {
          const changed = await tx.query(
            "UPDATE uploads SET state='rejected',error_code=$2,lease_until=NULL WHERE id=$1 AND lease_owner=$3 AND lease_version=$4 AND state='validating' RETURNING id",
            [u.id, code, this.name, u.lease_version],
          );
          if (changed.rows.length)
            await tx.query("UPDATE assets SET state='rejected' WHERE id=$1", [u.asset_id]);
        });
      } finally {
        clearInterval(heartbeat);
      }
    } finally {
      this.validating = false;
    }
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const job = await this.db.transaction(async (tx) => {
        const j = (
          await tx.query(
            "SELECT * FROM generation_jobs WHERE status='queued' AND available_at<=now() ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED",
          )
        ).rows[0];
        if (!j) return;
        return (
          await tx.query(
            "UPDATE generation_jobs SET status=resume_stage,lease_owner=$2,lease_until=now()+interval '60 seconds',heartbeat_at=now(),lease_version=lease_version+1 WHERE id=$1 RETURNING *",
            [j.id, this.name],
          )
        ).rows[0];
      });
      if (!job) return;
      const heartbeat = setInterval(
        () =>
          this.launch(
            this.db.query(
              "UPDATE generation_jobs SET lease_until=now()+interval '60 seconds',heartbeat_at=now() WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND status IN ('preparing','generating','persisting','composing')",
              [job.id, this.name, job.lease_version],
            ),
          ),
        10000,
      );
      try {
        await this.process(job);
      } catch (e) {
        await this.fail(job, e);
      } finally {
        clearInterval(heartbeat);
      }
    } finally {
      this.busy = false;
    }
  }
  private async fence(job: Row) {
    const r = (
      await this.db.query(
        "SELECT * FROM generation_jobs WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND superseded_by_job_id IS NULL AND status NOT IN ('succeeded','superseded')",
        [job.id, this.name, job.lease_version],
      )
    ).rows[0];
    if (!r) throw new AppError('LEASE_LOST', '任务已由其他流程接管', 409);
    return r;
  }
  private async stage(job: Row, status: string) {
    const r = await this.db.query(
      'UPDATE generation_jobs SET status=$4,resume_stage=$4 WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 AND superseded_by_job_id IS NULL RETURNING id',
      [job.id, this.name, job.lease_version, status],
    );
    if (!r.rows.length) throw new AppError('LEASE_LOST', '任务已由其他流程接管', 409);
  }
  private async process(job: Row) {
    let resultId = job.reused_result_asset_id;
    let attempt = job.current_attempt_id
      ? (await this.db.query('SELECT * FROM generation_attempts WHERE id=$1', [job.current_attempt_id]))
          .rows[0]
      : undefined;
    resultId = resultId || attempt?.result_asset_id;
    if (!resultId && !attempt?.result_locator_encrypted) {
      if (job.resume_stage !== 'preparing')
        throw new AppError('RECOVERY_DATA_MISSING', '创作中间结果已不可用，请重新创作', 502);
      if (attempt && ['sending', 'unknown'].includes(attempt.state))
        throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '创作结果尚未确认', true);
      await this.fence(job);
      const normalized = await this.assets.read(job.normalized_source_asset_id, job.owner_id);
      const style = job.style_id as StyleId;
      if (!isSeedreamConfig(job.generation_config) || !isCurrentGenerationConfig(job.generation_config) ||
          job.style_version !== styleVersion(style) || job.generation_config.model !== this.assets.c.seedreamModel) {
        const { width, height } = await this.assets.get(job.normalized_source_asset_id, job.owner_id);
        const config = isSeedreamConfig(job.generation_config)
          ? refreshGenerationConfig(job.generation_config, job.seed, { width, height }, this.assets.c.seedreamModel)
          : createGenerationConfig(style, this.assets.c, job.seed, { width, height });
        const version = styleVersion(style);
        const promptVersion = config.promptVersion || style + '-v1';
        const changed = await this.db.query(
          'UPDATE generation_jobs SET generation_config=$4,style_version=$5,prompt_version=$6,model=$7,reference_asset_id=NULL WHERE id=$1 AND lease_owner=$2 AND lease_version=$3 RETURNING id',
          [job.id, this.name, job.lease_version, JSON.stringify(config), version, promptVersion, config.model],
        );
        if (!changed.rows.length) throw new AppError('LEASE_LOST', '任务已接管', 409);
        job.generation_config = config;
        job.reference_asset_id = null;
      }
      let referenceId = job.reference_asset_id;
      if (!referenceId) {
        const reference = await prepareProviderReference(normalized, job.generation_config?.reference);
        referenceId = await this.assets.save(
          job.owner_id,
          'source_reference',
          reference,
          job.normalized_source_asset_id,
        );
        await this.db.query(
          'UPDATE generation_jobs SET reference_asset_id=$2 WHERE id=$1 AND lease_version=$3',
          [job.id, referenceId, job.lease_version],
        );
      }
      const url = await this.assets.providerUrl(await this.assets.get(referenceId, job.owner_id), 600);
      await this.stage(job, 'generating');
      attempt = await this.db.transaction(async (tx) => {
        const current = (await tx.query('SELECT * FROM generation_jobs WHERE id=$1 FOR UPDATE', [job.id]))
          .rows[0];
        if (current.lease_version !== job.lease_version || current.superseded_by_job_id)
          throw new AppError('LEASE_LOST', '任务已接管', 409);
        await tx.query('SELECT id FROM quota_lock WHERE id=1 FOR UPDATE');
        const count = (
          await tx.query(
            "SELECT count(*)::integer AS count,min(request_started_at)+interval '24 hours' AS retry_at FROM generation_attempts WHERE generation_requested AND request_started_at>now()-interval '24 hours'",
          )
        ).rows[0];
        if (count.count >= this.assets.c.globalDailyLimit)
          throw new AppError('PROVIDER_CREATION_LIMIT', '创作服务达到过去 24 小时的上游调用上限，请在 ' + new Date(count.retry_at).toLocaleString('zh-CN', { timeZone: this.assets.c.creditsTimeZone }) + '（' + this.assets.c.creditsTimeZone + '）后重试', 429);
        const sequence = (
          await tx.query(
            'SELECT COALESCE(max(sequence),0)+1 AS next FROM generation_attempts WHERE job_id=$1',
            [job.id],
          )
        ).rows[0].next;
        const a = (
          await tx.query(
            "INSERT INTO generation_attempts(id,job_id,sequence,state,provider) VALUES($1,$2,$3,'sending','seedream') RETURNING *",
            [id(), job.id, sequence],
          )
        ).rows[0];
        await tx.query('UPDATE generation_jobs SET current_attempt_id=$2 WHERE id=$1', [job.id, a.id]);
        return a;
      });
      const t = Date.now();
      const response = await this.provider.generate(url, job.generation_config);
      await this.fence(job);
      await this.db.query(
        "UPDATE generation_attempts SET state='received',response_received_at=now(),duration_ms=$2,provider_request_id=$3,trace_id=$4,result_locator_encrypted=$5,result_expires_at=now()+interval '23 hours' WHERE id=$1",
        [
          attempt.id,
          Date.now() - t,
          response.providerRequestId || null,
          response.traceId || null,
          encryptLocator(response.imageUrl, this.assets.c.encryptionSecret),
        ],
      );
      attempt = (await this.db.query('SELECT * FROM generation_attempts WHERE id=$1', [attempt.id])).rows[0];
    }
    let freshResult: Buffer | undefined;
    if (!resultId) {
      await this.stage(job, 'persisting');
      if (!attempt?.result_locator_encrypted || new Date(attempt.result_expires_at).getTime() < Date.now())
        throw new AppError('PROVIDER_RESULT_EXPIRED', '画作暂存地址已过期，请重新创作', 502);
      const image = await this.provider.download({
        imageUrl: decryptLocator(attempt.result_locator_encrypted, this.assets.c.encryptionSecret),
      });
      freshResult = await validateGenerated(image);
      await this.fence(job);
      resultId = await this.assets.save(job.owner_id, 'provider_raw', freshResult);
      await this.db.query(
        "UPDATE generation_attempts SET result_asset_id=$2,state='persisted',result_locator_encrypted=NULL WHERE id=$1",
        [attempt.id, resultId],
      );
    }
    await this.stage(job, 'composing');
    const [source, generated] = await Promise.all([
      this.assets.read(job.normalized_source_asset_id, job.owner_id),
      // Recovery still reads the persisted image. A new result is already in memory.
      freshResult ?? this.assets.read(resultId, job.owner_id),
    ]);
    // Works are painting-only now; the composite column simply points at the painting.
    const output = await finishPainting(
      source, generated, followsPhoto(job.generation_config), job.generation_config?.promptVersion, job.generation_config?.outputTreatment,
    );
    await this.fence(job);
    const [paintingId, thumbnailId] = await Promise.all([
      this.assets.save(job.owner_id, 'painting', output.painting, resultId),
      this.assets.save(job.owner_id, 'thumbnail', output.thumbnail),
    ]);
    const compositeId = paintingId;
    await this.db.transaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [job.owner_id]);
      const current = (await tx.query('SELECT * FROM generation_jobs WHERE id=$1 FOR UPDATE', [job.id]))
        .rows[0];
      if (current.status === 'succeeded') return;
      if (current.lease_version !== job.lease_version || current.superseded_by_job_id)
        throw new AppError('LEASE_LOST', '任务已接管', 409);
      const copy = STYLE_COPY[job.style_id as keyof typeof STYLE_COPY],
        workId = id();
      await tx.query(
        'INSERT INTO works(id,owner_id,generation_job_id,source_asset_id,painting_asset_id,composite_asset_id,thumbnail_asset_id,style_id,style_name_snapshot,style_subtitle_snapshot,template_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [
          workId,
          job.owner_id,
          job.id,
          job.source_asset_id,
          paintingId,
          compositeId,
          thumbnailId,
          job.style_id,
          copy.name,
          copy.subtitle,
          job.template_version,
        ],
      );
      await tx.query(
        "UPDATE generation_jobs SET status='succeeded',work_id=$2,completed_at=now(),lease_owner=NULL,lease_until=NULL,last_error_code=NULL,last_error_message=NULL WHERE id=$1",
        [job.id, workId],
      );
      await tx.query('UPDATE users SET library_revision=library_revision+1 WHERE id=$1', [job.owner_id]);
      await chargeGeneration(tx, this.assets.c, job.owner_id, job.id);
    });
  }
  private async fail(job: Row, e: unknown) {
    if (e instanceof AppError && e.code === 'LEASE_LOST') return;
    const p = e instanceof ProviderError ? e : undefined,
      code = e instanceof AppError ? e.code : 'PROCESSING_FAILED',
      message = e instanceof AppError ? e.message : '作品整理未完成，请重试';
    console.warn('[worker] generation attempt failed', {
      job: job.id,
      code,
      message,
      detail: (e as { detail?: string })?.detail || (e instanceof AppError ? undefined : String(e)),
      trace: p?.traceId,
    });
    const current = await this.fence(job).catch(() => null);
    if (!current) return;
    const attempt = current.current_attempt_id
      ? (await this.db.query('SELECT * FROM generation_attempts WHERE id=$1', [current.current_attempt_id]))
          .rows[0]
      : null;
    const unknown =
      p?.unknownOutcome || (current.status === 'generating' && attempt?.state === 'sending' && !p);
    if (attempt && !attempt.result_locator_encrypted && !attempt.result_asset_id)
      await this.db.query('UPDATE generation_attempts SET state=$2,status_code=$3,trace_id=$4 WHERE id=$1', [
        attempt.id,
        unknown ? 'unknown' : 'failed',
        code,
        p?.traceId || null,
      ]);
    const discardResult = ['PROVIDER_RESULT_EXPIRED', 'PROVIDER_INVALID_IMAGE', 'PROVIDER_INVALID_URL'].includes(code);
    if (discardResult && attempt?.result_locator_encrypted)
      await this.db.query(
        "UPDATE generation_attempts SET result_locator_encrypted=NULL,result_expires_at=NULL,state='failed',status_code=$2 WHERE id=$1",
        [attempt.id, code],
      );
    const canRetry =
      !discardResult && !unknown &&
      (p?.retryable || current.status === 'persisting' || current.status === 'composing') &&
      code !== 'PROVIDER_RESULT_EXPIRED' &&
      current.retry_count < this.assets.c.maxRetries;
    const resume = attempt?.result_asset_id
      ? 'composing'
      : !discardResult && attempt?.result_locator_encrypted
        ? 'persisting'
        : 'preparing';
    await this.db.query(
      "UPDATE generation_jobs SET status=$4,last_error_code=$5,last_error_message=$6,retry_count=retry_count+$7,resume_stage=$8,available_at=now()+interval '5 seconds',lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2 AND lease_version=$3",
      [
        job.id,
        this.name,
        job.lease_version,
        canRetry ? 'queued' : unknown ? 'outcome_unknown' : 'failed',
        code,
        message,
        canRetry ? 1 : 0,
        resume,
      ],
    );
  }
  async maintenance() {
    await this.db.query(
      'INSERT INTO worker_heartbeats(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET updated_at=now()',
      [this.name],
    );
    await this.db.transaction(async (tx) => {
      const expired = await tx.query(
        "UPDATE uploads SET state='expired' WHERE state IN ('pending','receiving') AND expires_at<now() RETURNING asset_id",
      );
      if (expired.rows.length)
        await tx.query("UPDATE assets SET state='expired' WHERE id=ANY($1::uuid[]) AND state='uploading'", [
          expired.rows.map((u) => u.asset_id),
        ]);
    });
    await this.recoverExpiredJobs();
    await Promise.all([this.cleanup(), this.credits.reconcilePending()]);
  }

  private async recoverExpiredJobs() {
    await this.db.transaction(async (tx) => {
      const expired = (
        await tx.query(
          "SELECT * FROM generation_jobs WHERE status IN ('preparing','generating','persisting','composing') AND lease_until<now() ORDER BY lease_until LIMIT 100 FOR UPDATE SKIP LOCKED",
        )
      ).rows;
      for (const job of expired) {
        const attempt = job.current_attempt_id
          ? (
              await tx.query('SELECT * FROM generation_attempts WHERE id=$1 AND job_id=$2', [
                job.current_attempt_id,
                job.id,
              ])
            ).rows[0]
          : undefined;
        let status = 'queued',
          resume = 'preparing',
          code: string | null = null,
          message: string | null = null;
        if (job.reused_result_asset_id || attempt?.result_asset_id) {
          resume = 'composing';
        } else if (attempt?.result_locator_encrypted) {
          resume = 'persisting';
          if (new Date(attempt.result_expires_at).getTime() <= Date.now()) {
            status = 'failed';
            code = 'PROVIDER_RESULT_EXPIRED';
            message = '画作暂存地址已过期，请重新创作';
          }
        } else if (
          (attempt && ['sending', 'unknown'].includes(attempt.state)) ||
          (job.status === 'generating' && !attempt)
        ) {
          status = 'outcome_unknown';
          resume = 'generating';
          code = 'PROVIDER_OUTCOME_UNKNOWN';
          message = '创作结果尚未确认';
        } else if (
          attempt?.state === 'failed' &&
          ['PROVIDER_AUTH', 'PROVIDER_BALANCE', 'CONTENT_REJECTED', 'PROVIDER_TEXT_REJECTED', 'PROVIDER_PARAMETERS'].includes(
            attempt.status_code,
          )
        ) {
          status = 'failed';
          code = attempt.status_code;
          message = job.last_error_message || '创作未完成，请稍后再试';
        } else if (['persisting', 'composing'].includes(job.status)) {
          status = 'failed';
          resume = job.status;
          code = 'RECOVERY_DATA_MISSING';
          message = '创作中间结果已不可用，请重新创作';
        }
        await tx.query(
          'UPDATE generation_jobs SET status=$2,resume_stage=$3,last_error_code=$4,last_error_message=$5,available_at=now(),lease_version=lease_version+1,lease_owner=NULL,lease_until=NULL WHERE id=$1',
          [job.id, status, resume, code, message],
        );
      }
    });
  }

  async cleanup() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const candidates = (
        await this.db.query(
          `SELECT a.* FROM assets a WHERE ${CLEANABLE_ASSET} ORDER BY a.created_at LIMIT 20`,
        )
      ).rows;
      for (const candidate of candidates) {
        const asset = await this.db.transaction(async (tx) => {
          // The same lock order is used by JobService, publication and asset derivation.
          await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [candidate.owner_id]);
          const current = (
            await tx.query(`SELECT a.* FROM assets a WHERE a.id=$1 AND ${CLEANABLE_ASSET} FOR UPDATE`, [
              candidate.id,
            ])
          ).rows[0];
          if (!current) return;
          return (
            await tx.query(
              "UPDATE assets SET state='deleting',cleanup_lease_owner=$2,cleanup_lease_until=now()+interval '60 seconds' WHERE id=$1 RETURNING *",
              [current.id, this.name],
            )
          ).rows[0];
        });
        if (!asset) continue;
        try {
          await this.assets.store.delete(asset.object_key);
          await this.db.query(
            "UPDATE assets SET state='deleted',deleted_at=now(),cleanup_lease_owner=NULL,cleanup_lease_until=NULL WHERE id=$1 AND state='deleting' AND cleanup_lease_owner=$2",
            [asset.id, this.name],
          );
        } catch (e) {
          // Keep it unavailable to new references, but permit a later cleanup retry.
          await this.db.query(
            "UPDATE assets SET cleanup_lease_until=now()+interval '5 minutes' WHERE id=$1 AND cleanup_lease_owner=$2",
            [asset.id, this.name],
          );
          console.warn('[worker] asset cleanup deferred', { assetId: asset.id });
        }
      }
    } finally {
      this.cleaning = false;
    }
  }
}
