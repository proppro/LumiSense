import { backTo } from '../../stores/state';
import { viewport } from '../../services/viewport';
function updateMetrics(component: any) {
  const v = viewport();
  component.setData({ top: v.navTop, height: v.navHeight, right: v.navRight });
}
Component({
  properties: {
    title: { type: String, value: '' },
    brand: { type: Boolean, value: false },
    plain: { type: Boolean, value: false },
    back: { type: Boolean, value: false },
    backTab: { type: String, value: 'inspiration' },
  },
  data: { top: 24, height: 48, right: 100 },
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
  methods: {
    goBack() {
      backTo(this.properties.backTab);
    },
  },
});
