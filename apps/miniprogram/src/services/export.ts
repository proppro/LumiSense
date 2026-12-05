import { request } from './client';
import type { ExportVariant, ExportDto } from '../../../../packages/contracts/src/index';
const cancelled = (e: any) => /cancel|privacy permission is not authorized/i.test(e?.errMsg || '');
function saveFile(path: string) {
  return new Promise<void>((resolve, reject) =>
    wx.saveImageToPhotosAlbum({ filePath: path, success: () => resolve(), fail: reject }),
  );
}
export async function exportImage(workId: string, variant: ExportVariant, action: 'save' | 'share') {
  const file = await request<ExportDto>(`/api/v1/works/${workId}/export`, 'POST', { variant });
  const path = await new Promise<string>((resolve, reject) =>
    wx.downloadFile({
      url: file.url,
      success: (r) => (r.statusCode === 200 ? resolve(r.tempFilePath) : reject(new Error('图片下载未完成'))),
      fail: () => reject(new Error('图片下载未完成')),
    }),
  );
  await new Promise<void>((resolve, reject) =>
    wx.getImageInfo({
      src: path,
      success: (r) => (r.width && r.height ? resolve() : reject(new Error('图片无法读取'))),
      fail: () => reject(new Error('图片无法读取')),
    }),
  );
  if (action === 'share') {
    if (wx.canIUse('showShareImageMenu'))
      await new Promise<void>((resolve, reject) =>
        (wx.showShareImageMenu as any)({
          path,
          needShowEntrance: false,
          success: () => resolve(),
          fail: (e: any) => (cancelled(e) ? resolve() : reject(new Error('分享菜单未打开'))),
        }),
      );
    else {
      wx.previewImage({ urls: [path] });
      wx.showToast({ title: '长按图片或保存后分享', icon: 'none' });
    }
    return;
  }
  try {
    await saveFile(path);
  } catch (e) {
    if (cancelled(e)) return;
    const setting = await new Promise<WechatMiniprogram.GetSettingSuccessCallbackResult>((resolve, reject) =>
      wx.getSetting({ success: resolve, fail: () => reject(new Error('无法读取相册权限，请稍后重试')) }),
    );
    if (setting.authSetting['scope.writePhotosAlbum'] === false) {
      const choice = await new Promise<WechatMiniprogram.ShowModalSuccessCallbackResult>((resolve, reject) =>
        wx.showModal({
          title: '开启相册权限',
          content: '作品已保存在作品库。开启相册权限后，可保存到手机。',
          confirmText: '去设置',
          success: resolve,
          fail: () => reject(new Error('权限提示未打开，请重试')),
        }),
      );
      if (!choice.confirm) return;
      const updated = await new Promise<WechatMiniprogram.OpenSettingSuccessCallbackResult>(
        (resolve, reject) =>
          wx.openSetting({ success: resolve, fail: () => reject(new Error('设置未打开，请重试')) }),
      );
      if (updated.authSetting['scope.writePhotosAlbum'] !== true) return;
      try {
        await saveFile(path);
      } catch (e) {
        if (cancelled(e)) return;
        throw new Error('相册保存未完成，请检查手机存储空间和照片权限');
      }
    } else throw new Error('相册保存未完成，请检查微信的照片权限');
  }
  wx.showToast({ title: '已保存到相册', icon: 'success' });
}
