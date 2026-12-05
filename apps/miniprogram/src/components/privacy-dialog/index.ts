import { viewport } from '../../services/viewport';
function updateMetrics(component: any) {
  component.setData(viewport());
}
Component({
  data: { ...viewport() },
  lifetimes: {
    attached() {
      updateMetrics(this);
    },
  },
  pageLifetimes: {
    show() {
      updateMetrics(this);
    },
    resize() {
      updateMetrics(this);
    },
  },
  properties: { visible: Boolean },
  methods: {
    agree() {
      this.triggerEvent('agree');
    },
    decline() {
      this.triggerEvent('decline');
    },
    open() {
      wx.openPrivacyContract?.({});
    },
  },
});
