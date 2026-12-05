Component({
  properties: {
    title: String,
    message: String,
    action: String,
    loading: Boolean,
    icon: { type: String, value: 'photo' },
  },
  methods: {
    activate() {
      this.triggerEvent('action');
    },
  },
});
