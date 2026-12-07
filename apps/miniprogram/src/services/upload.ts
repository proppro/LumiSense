import type { AssetDto, UploadTicket, UploadDto } from '../../../../packages/contracts/src/index';
import { request, session, wait, ApiClientError } from './client';

const STORAGE_KEY = 'pendingPhotoUpload';

export function pendingUpload(): string | undefined {
  const id = wx.getStorageSync(STORAGE_KEY);
  return typeof id === 'string' && id ? id : undefined;
}
export function clearPendingUpload(id: string) {
  if (pendingUpload() === id) wx.removeStorageSync(STORAGE_KEY);
}
export async function resumeUpload(id: string, attempts = 90) {
  let transientFailures = 0;
  for (let n = 0; n < attempts; n++) {
    try {
      const upload = await request<UploadDto>('/api/v1/uploads/' + id);
      if (upload.state === 'ready') {
        const asset = await request<AssetDto>('/api/v1/assets/' + upload.assetId);
        clearPendingUpload(id);
        return asset;
      }
      if (['pending', 'rejected', 'expired'].includes(upload.state)) {
        clearPendingUpload(id);
        throw new ApiClientError(
          upload.error?.code || 'UPLOAD_FAILED',
          upload.error?.message || '照片未上传完成，请重新选择照片',
        );
      }
      transientFailures = 0;
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.code !== 'NETWORK_ERROR') {
        if (error instanceof ApiClientError && error.code === 'RESOURCE_NOT_FOUND') clearPendingUpload(id);
        throw error;
      }
      if (++transientFailures >= 3) break;
    }
    await wait(transientFailures ? transientFailures * 1000 : 1000);
  }
  throw new ApiClientError('UPLOAD_WAITING', '照片状态待确认，可以继续检查');
}
export async function uploadPhoto(path: string, size: number, mime: string, onProgress: (n: number) => void) {
  const ticket = await request<UploadTicket>('/api/v1/uploads', 'POST', {
    filename: 'photo.' + (mime === 'image/png' ? 'png' : 'jpg'),
    mimeType: mime,
    byteSize: size,
  });
  const token = await session();
  wx.setStorageSync(STORAGE_KEY, ticket.id);
  try {
    await new Promise<void>((resolve, reject) => {
      const task = wx.uploadFile({
        url: ticket.uploadUrl,
        filePath: path,
        name: 'file',
        header: { Authorization: 'Bearer ' + token, 'X-Upload-Ticket': ticket.ticket },
        success: (r) => {
          if (r.statusCode >= 200 && r.statusCode < 300) resolve();
          else {
            let body: any;
            try {
              body = JSON.parse(r.data);
            } catch {}
            reject(new ApiClientError(body?.error?.code || 'UPLOAD_FAILED', body?.error?.message || '上传未完成'));
          }
        },
        fail: () => reject(new ApiClientError('NETWORK_ERROR', '上传连接中断')),
      });
      task.onProgressUpdate((r) => onProgress(r.progress));
    });
  } catch (error) {
    if (error instanceof ApiClientError && !['NETWORK_ERROR','UPLOAD_NOT_PENDING'].includes(error.code)) {
      clearPendingUpload(ticket.id);
      throw error;
    }
  }
  return resumeUpload(ticket.id);
}
