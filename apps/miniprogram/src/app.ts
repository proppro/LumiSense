import { preferences } from './stores/state';
App({
  onLaunch() {
    if (wx.onNeedPrivacyAuthorization)
      (wx.onNeedPrivacyAuthorization as any)((resolve: any) => {
        const page = getCurrentPages().slice(-1)[0] as any;
        if (page && typeof page.agreePrivacy === 'function') {
          page._privacyResolvers = [...(page._privacyResolvers || []), resolve];
          page.setData({ privacyRequested: true });
        } else resolve({ event: 'disagree' });
      });
  },
  globalData: { preferences: preferences() },
});
