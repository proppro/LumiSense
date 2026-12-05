import type { AssetDto, UploadTicket, UploadDto } from '../../../../packages/contracts/src/index';
import { request, session, wait, ApiClientError } from './client';
export async function uploadPhoto(path: string, size: number, mime: string, onProgress: (n: number) => void) {
  const ticket = await request<UploadTicket>('/api/v1/uploads', 'POST', {
    filename: 'photo.' + (mime === 'image/png' ? 'png' : 'jpg'),
    mimeType: mime,
    byteSize: size,
  });
  const token = await session();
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
            reject(
              new ApiClientError(body?.error?.code || 'UPLOAD_FAILED', body?.error?.message || '上传未完成'),
            );
          }
        },
        fail: () => reject(new ApiClientError('UPLOAD_FAILED', '上传未完成')),
      });
      task.onProgressUpdate((r) => onProgress(r.progress));
    });
  } catch (e) {
    const status = await request<UploadDto>('/api/v1/uploads/' + ticket.id).catch(() => null);
    if (!status || !['validating', 'ready'].includes(status.state)) throw e;
  }
  for (let n = 0; n < 90; n++) {
    const u = await request<UploadDto>('/api/v1/uploads/' + ticket.id);
    if (u.state === 'ready') return request<AssetDto>('/api/v1/assets/' + u.assetId);
    if (['rejected', 'expired'].includes(u.state))
      throw new ApiClientError(
        u.error?.code || 'IMAGE_REJECTED',
        u.error?.message || '照片无法使用，请更换照片',
      );
    await wait(1000);
  }
  throw new ApiClientError('UPLOAD_WAITING', '照片检查仍未完成，请稍后重新查看');
}
