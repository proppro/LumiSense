/* Engineering harness only: the production client remains the native mini program. */
const preview = window.__preview,
  pageDefs = {},
  componentDefs = {},
  stack = [];
let pIndex = 0,
  cIndex = 0,
  current,
  scheduled = false;
window.App = (definition) => definition.onLaunch?.();
window.Page = (definition) => {
  pageDefs[preview.pages[pIndex++]] = definition;
};
window.Component = (definition) => {
  componentDefs[preview.components[cIndex++]] = definition;
};
window.getCurrentPages = () => stack;
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 2600);
}
function callback(o, res) {
  o.success?.(res);
  o.complete?.(res);
}
function failed(o, message) {
  const res = { errMsg: message };
  o.fail?.(res);
  o.complete?.(res);
}
const files = new Map();
const deviceResizeListeners = new Set();
function componentPageLifecycle(page, name) {
  if (!page) return;
  const components = Object.values(page._components);
  if (page._tabbar) components.push(page._tabbar);
  components.forEach((component) => component.pageLifetimes?.[name]?.call(component));
}
window.__lumiDevice = preview.devices?.find((d) => d.id === 'iphone') || {
  width: 393,
  height: 852,
  status: 24,
  bottom: 24,
};
function deviceWindow() {
  const d = window.__lumiDevice;
  return {
    windowWidth: d.width,
    windowHeight: d.height,
    screenWidth: d.width,
    screenHeight: d.height,
    screenTop: 0,
    statusBarHeight: d.status,
    pixelRatio: 2,
    safeArea: {
      top: d.status,
      bottom: d.height - d.bottom,
      left: 0,
      right: d.width,
      width: d.width,
      height: d.height - d.status - d.bottom,
    },
  };
}
window.lumiSetDevice = (id) => {
  const d = preview.devices?.find((d) => d.id === id);
  if (!d) return;
  window.__lumiDevice = d;
  const phone = document.querySelector('.phone-content');
  phone.style.setProperty('--phone-width', d.width + 'px');
  phone.style.setProperty('--phone-height', d.height + 'px');
  phone.style.setProperty('--status-height', d.status + 'px');
  phone.style.setProperty('--safe-bottom', d.bottom + 'px');
  phone.style.setProperty('--rpx', d.width / 750 + 'px');
  document.querySelector('.phone').style.width = d.width + 'px';
  const indicator = document.querySelector('#home-indicator');
  if (indicator) indicator.hidden = !d.bottom;
  deviceResizeListeners.forEach((fn) => fn({ size: { windowWidth: d.width, windowHeight: d.height } }));
  componentPageLifecycle(current, 'resize');
  schedule();
};
window.wx = {
  getStorageSync: (key) => {
    try {
      return JSON.parse(localStorage.getItem('lumi:' + key)) || '';
    } catch {
      return '';
    }
  },
  setStorageSync: (key, value) => localStorage.setItem('lumi:' + key, JSON.stringify(value)),
  removeStorageSync: (key) => localStorage.removeItem('lumi:' + key),
  getWindowInfo: deviceWindow,
  getSystemInfoSync: deviceWindow,
  getMenuButtonBoundingClientRect: () => ({
    left: window.__lumiDevice.width - 98,
    top: window.__lumiDevice.status + 6,
    height: 32,
  }),
  onWindowResize: (fn) => deviceResizeListeners.add(fn),
  offWindowResize: (fn) => deviceResizeListeners.delete(fn),
  request: (o) => {
    fetch(o.url, {
      method: o.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...o.header },
      body: o.method !== 'GET' && o.data !== undefined ? JSON.stringify(o.data) : undefined,
    })
      .then(async (r) => callback(o, { statusCode: r.status, data: await r.json() }))
      .catch(() => failed(o, 'request:fail'));
  },
  navigateTo: (o) => lumiNavigate(o.url.replace(/^\//, ''), 'push'),
  redirectTo: (o) => lumiNavigate(o.url.replace(/^\//, ''), 'replace'),
  switchTab: (o) => lumiNavigate(o.url.replace(/^\//, ''), 'tab'),
  navigateBack: () => {
    current?.onHide?.();
    componentPageLifecycle(current, 'hide');
    current?.onUnload?.();
    stack.pop();
    current = stack.at(-1);
    if (!current) {
      lumiNavigate('pages/inspiration/index');
      return;
    }
    current.onShow?.();
    render();
    componentPageLifecycle(current, 'show');
  },
  showToast: (o) => toast(o.title),
  showModal: (o) => {
    const confirm = window.confirm(o.title + '\n\n' + o.content);
    callback(o, { confirm, cancel: !confirm });
  },
  showActionSheet: (o) => {
    const r = prompt(o.itemList.map((s, i) => `${i + 1}. ${s}`).join('\n'));
    if (r) callback(o, { tapIndex: Number(r) - 1 });
    else failed(o, 'cancel');
  },
  chooseMedia: (o) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png';
    input.oncancel = () => failed(o, 'chooseMedia:cancel');
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) {
        failed(o, 'chooseMedia:cancel');
        return;
      }
      const url = URL.createObjectURL(f);
      files.set(url, f);
      callback(o, { tempFiles: [{ tempFilePath: url, size: f.size, fileType: 'image' }] });
    };
    input.click();
  },
  getImageInfo: (o) => {
    const image = new Image();
    image.onload = () =>
      callback(o, {
        width: image.naturalWidth,
        height: image.naturalHeight,
        type: files.get(o.src)?.type === 'image/png' ? 'png' : 'jpeg',
        path: o.src,
      });
    image.onerror = () => failed(o, 'getImageInfo:fail');
    image.src = o.src;
  },
  uploadFile: (o) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', o.url);
    for (const [k, v] of Object.entries(o.header || {})) xhr.setRequestHeader(k, v);
    xhr.onload = () => callback(o, { statusCode: xhr.status, data: xhr.responseText });
    xhr.onerror = () => failed(o, 'uploadFile:fail');
    const data = new FormData();
    data.append(o.name, files.get(o.filePath), 'photo.jpg');
    xhr.send(data);
    return {
      onProgressUpdate: (fn) => {
        xhr.upload.onprogress = (e) => fn({ progress: Math.round((e.loaded / e.total) * 100) });
      },
    };
  },
  downloadFile: (o) => {
    fetch(o.url)
      .then(async (r) => {
        const blob = await r.blob();
        callback(o, { statusCode: r.status, tempFilePath: URL.createObjectURL(blob) });
      })
      .catch(() => failed(o, 'download:fail'));
  },
  saveImageToPhotosAlbum: (o) => {
    const a = document.createElement('a');
    a.href = o.filePath;
    a.download = 'yinggan.jpg';
    a.click();
    callback(o, {});
  },
  canIUse: (name) => name !== 'showShareImageMenu',
  previewImage: (o) => window.open(o.urls[0], '_blank'),
  getSetting: (o) => callback(o, { authSetting: { 'scope.writePhotosAlbum': true } }),
  openSetting: () => toast('此功能需在微信真机验证'),
  pageScrollTo: (o) => window.scrollTo({ top: o.scrollTop || 0, behavior: 'instant' }),
  stopPullDownRefresh: () => {},
  requirePrivacyAuthorize: (o) => callback(o, {}),
  onNeedPrivacyAuthorization: () => {},
  openPrivacyContract: () => toast('正式版本需在微信后台配置隐私指引'),
  requestPayment: (o) => {
    toast('微信支付需在真机验证');
    o.fail?.({ errMsg: 'requestPayment:fail preview' });
  },
};
function instance(definition, props = {}) {
  const obj = {
    ...definition,
    data: structuredClone(definition.data || {}),
    properties: props,
    _components: {},
  };
  for (const [k, v] of Object.entries(definition.methods || {})) obj[k] = v;
  obj.setData = (patch, done) => {
    // Native views persist across updates; this harness recreates the DOM.
    // Re-rendering an unchanged error flag would recreate a failed image and
    // make its error event repeat indefinitely. Keep object patches observable
    // even when callers update their contents in place.
    const changed = Object.entries(patch).some(
      ([key, value]) =>
        (value !== null && (typeof value === 'object' || typeof value === 'function')) ||
        !Object.is(obj.data[key], value),
    );
    Object.assign(obj.data, patch);
    if (changed) schedule();
    done?.();
  };
  obj.getTabBar = () => ({
    setData: (patch) => {
      current._selectedTab = patch.selected;
      schedule();
    },
  });
  obj.triggerEvent = () => {};
  return obj;
}
window.lumiNavigate = (path, mode = 'tab') => {
  const [route, query] = path.split('?');
  if (!pageDefs[route]) return;
  current?.onHide?.();
  componentPageLifecycle(current, 'hide');
  if (mode === 'tab') {
    stack.forEach((p) => p.onUnload?.());
    stack.length = 0;
  } else if (mode === 'replace') {
    stack.pop()?.onUnload?.();
  }
  const page = instance(pageDefs[route]);
  page.route = route;
  page._selectedTab = route.includes('/works/') ? 1 : route.includes('/profile/') ? 2 : 0;
  const root = document.querySelector('#page-root');
  if (root) root._lumiAnimated = null;
  stack.push(page);
  current = page;
  page.onLoad?.(Object.fromEntries(new URLSearchParams(query)));
  page.onShow?.();
  render();
  componentPageLifecycle(page, 'show');
  window.scrollTo(0, 0);
};
function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    if (current) render();
  });
}
function evaluate(expression, scope) {
  try {
    return Function('scope', 'with(scope){return (' + expression + ')}')(scope);
  } catch {
    return undefined;
  }
}
function value(input, scope) {
  // Preserve typed values only for a single binding. Mixed text such as
  // "{{index+1}} / {{total}}" must evaluate each binding separately.
  const m = /^{{((?:(?!{{|}})[\s\S])*)}}$/.exec(input);
  if (m) return evaluate(m[1], scope);
  return input.replace(/{{([\s\S]*?)}}/g, (_, expr) => evaluate(expr, scope) ?? '');
}
// The data-* attributes WeChat hands to event handlers as currentTarget.dataset.
function datasetOf(el, scope) {
  const dataset = {};
  for (const a of el.attributes)
    if (a.name.startsWith('data-')) dataset[a.name.slice(5)] = value(a.value, scope);
  return dataset;
}
function renderTemplate(text, scope, host) {
  const template = document.createElement('template');
  template.innerHTML = text.replace(/<([a-z][\w-]*)([^>]*?)\/>/g, '<$1$2></$1>');
  return renderNodes([...template.content.childNodes], scope, host);
}
function renderNodes(nodes, scope, host) {
  const fragment = document.createDocumentFragment();
  let previous = false;
  for (const node of nodes) {
    if (node.nodeType === 3) {
      fragment.append(document.createTextNode(String(value(node.textContent, scope))));
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node,
      forAttr = el.getAttribute('wx:for');
    if (forAttr) {
      const items = value(forAttr, scope) || [];
      items.forEach((item, index) => {
        const clone = el.cloneNode(true);
        clone.removeAttribute('wx:for');
        fragment.append(
          renderNodes(
            [clone],
            {
              ...scope,
              [el.getAttribute('wx:for-item') || 'item']: item,
              [el.getAttribute('wx:for-index') || 'index']: index,
            },
            host,
          ),
        );
      });
      continue;
    }
    if (el.hasAttribute('wx:if')) {
      previous = !!value(el.getAttribute('wx:if'), scope);
      if (!previous) continue;
    } else if (el.hasAttribute('wx:else')) {
      if (previous) continue;
    } else if (el.hasAttribute('wx:elif')) {
      if (previous || !value(el.getAttribute('wx:elif'), scope)) continue;
      previous = true;
    }
    const tag = el.tagName.toLowerCase(),
      componentPath =
        tag === 'app-nav'
          ? 'components/app-nav/index'
          : tag === 'state-panel'
            ? 'components/state-panel/index'
            : tag === 'privacy-dialog'
              ? 'components/privacy-dialog/index'
              : null;
    if (componentPath) {
      const definition = componentDefs[componentPath];
      const props = {};
      for (const [k, p] of Object.entries(definition.properties || {}))
        props[k] = p === Boolean ? false : p === String ? '' : (p.value ?? (p.type === Boolean ? false : ''));
      for (const a of el.attributes)
        if (!a.name.startsWith('bind'))
          props[a.name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = a.value
            ? value(a.value, scope)
            : true;
      let comp = host._components[componentPath];
      if (!comp) {
        comp = instance(definition, props);
        host._components[componentPath] = comp;
        definition.lifetimes?.attached?.call(comp);
      }
      comp.properties = props;
      comp.triggerEvent = (name) => {
        const event = el.getAttribute('bind' + name);
        host[event]?.({ detail: {} });
      };
      fragment.append(renderTemplate(preview.templates[componentPath], { ...comp.data, ...props }, comp));
      continue;
    }
    if (tag === 'block') {
      fragment.append(renderNodes([...el.childNodes], scope, host));
      continue;
    }
    if (tag === 'switch') {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!value(el.getAttribute('checked') || '', scope);
      input.onchange = () => host[el.getAttribute('bindchange')]?.({ detail: { value: input.checked } });
      fragment.append(input);
      continue;
    }
    const htmlTag =
        {
          view: 'div',
          text: 'span',
          image: 'img',
          'scroll-view': 'div',
          picker: 'div',
          swiper: 'div',
          'swiper-item': 'div',
        }[tag] || tag,
      output = document.createElement(htmlTag);
    for (const a of el.attributes) {
      if (
        a.name.startsWith('wx:') ||
        a.name.startsWith('bind') ||
        a.name.startsWith('catch') ||
        ['mode', 'open-type', 'range', 'fields', 'value'].includes(a.name)
      )
        continue;
      const v = value(a.value, scope);
      if (a.name === 'disabled') {
        if (v) output.disabled = true;
      } else if (v !== undefined) output.setAttribute(a.name, a.name === 'src' ? (preview.localImages?.[v] || String(v)) : String(v));
    }
    if (tag === 'scroll-view') {
      if (el.hasAttribute('scroll-y') && value(el.getAttribute('scroll-y') || 'true', scope) !== false)
        output.style.overflowY = 'auto';
      if (el.hasAttribute('scroll-x') && value(el.getAttribute('scroll-x') || 'true', scope) !== false)
        output.style.overflowX = 'auto';
    }
    // Browser HTML parsers normalize <image> to <img>; linkedom keeps <image>.
    if (tag === 'image' || tag === 'img') {
      const src = value(el.getAttribute('src') || '', scope);
      if (!src) output.removeAttribute('src');
      if (el.getAttribute('mode') === 'widthFix') output.style.height = 'auto';
      if (el.getAttribute('mode') === 'aspectFill') output.style.objectFit = 'cover';
      if (el.getAttribute('mode') === 'aspectFit') output.style.objectFit = 'contain';
      const errorHandler = el.getAttribute('binderror');
      if (errorHandler)
        output.onerror = () =>
          host[errorHandler]?.({
            currentTarget: { dataset: datasetOf(el, scope) },
            detail: { errMsg: 'image load failed' },
          });
      const loadHandler = el.getAttribute('bindload');
      if (loadHandler)
        output.onload = () =>
          host[loadHandler]?.({ detail: { width: output.naturalWidth, height: output.naturalHeight } });
    }
    // Native swiper: its items sit side by side on a strip that shows the `current` one. Finger
    // swipes are not simulated; the page's buttons and tests drive its bindchange handler instead.
    if (tag === 'swiper-item')
      output.setAttribute(
        'style',
        'flex:0 0 100%;width:100%;height:100%;position:relative;' + (output.getAttribute('style') || ''),
      );
    if (tag === 'swiper') {
      const strip = document.createElement('div'),
        at = Number(value(el.getAttribute('current') || '0', scope)) || 0;
      strip.setAttribute('style', `display:flex;height:100%;transform:translateX(${-100 * at}%)`);
      strip.append(renderNodes([...el.childNodes], scope, host));
      output.setAttribute(
        'style',
        'position:relative;overflow:hidden;' + (output.getAttribute('style') || ''),
      );
      output.append(strip);
      fragment.append(output);
      continue;
    }
    if (tag === 'picker') {
      output.onclick = () => {
        const mode = el.getAttribute('mode'),
          items = value(el.getAttribute('range') || '', scope);
        let chosen;
        if (mode === 'date')
          chosen = prompt('输入月份 YYYY-MM', value(el.getAttribute('value') || '', scope));
        else {
          const r = prompt((items || []).map((s, i) => `${i + 1}. ${s}`).join('\n'));
          if (r) chosen = String(Number(r) - 1);
        }
        if (chosen !== null && chosen !== undefined)
          host[el.getAttribute('bindchange')]?.({ detail: { value: chosen } });
      };
    }
    const handler = el.getAttribute('bindtap') || el.getAttribute('catchtap');
    if (handler) {
      output.onclick = (e) => {
        if (el.hasAttribute('catchtap')) e.stopPropagation();
        if (output.disabled) return;
        host[handler]?.({ currentTarget: { dataset: datasetOf(el, scope) }, detail: {} });
      };
    }
    output.append(renderNodes([...el.childNodes], scope, host));
    fragment.append(output);
  }
  return fragment;
}
// WeChat patches the existing tree, while this preview re-creates it on every
// setData. Finish entrance animations that already played for the same element
// so re-renders do not replay them; newly shown elements still animate.
const studioAnimation = /^spring-(flight|feed|rows|columns|chem|develop)(-|$)/;
function settleReplayedAnimations(root, studioTimes) {
  if (!root || typeof document.getAnimations !== 'function') return;
  const seen = root._lumiAnimated || new Set(),
    next = new Set();
  for (const a of document.getAnimations()) {
    const target = a.effect?.target;
    if (!target || !root.contains(target)) continue;
    const key = target.tagName + '.' + target.className + '|' + (a.animationName || '');
    next.add(key);
    if (studioAnimation.test(a.animationName)) {
      if (studioTimes.has(a.animationName)) a.currentTime = studioTimes.get(a.animationName);
    } else if (seen.has(key) && a.effect.getComputedTiming().endTime !== Infinity) a.finish();
  }
  root._lumiAnimated = next;
}
function render() {
  const root = document.querySelector('#page-root');
  const studioTimes = new Map();
  // Keep the native view's running CSS timeline across this harness's DOM rebuild on a poll.
  if (root._studioOwner === current && current.route === 'pages/generating/index') {
    for (const a of root.getAnimations?.({subtree: true}) ?? []) {
      if (studioAnimation.test(a.animationName) && a.currentTime !== null) studioTimes.set(a.animationName, a.currentTime);
    }
  }
  root._studioOwner = current;
  document.querySelector('#route-style').textContent =
    preview.styles[current.route] + preview.components.map((p) => preview.styles[p]).join('\n');
  document
    .querySelector('#page-root')
    .replaceChildren(renderTemplate(preview.templates[current.route], current.data, current));
  settleReplayedAnimations(root, studioTimes);
  const tab = document.querySelector('#tab-root');
  tab.replaceChildren();
  if (['/inspiration/', '/works/', '/profile/'].some((s) => current.route.includes(s))) {
    const definition = componentDefs['custom-tab-bar/index'];
    let obj = current._tabbar;
    if (!obj) {
      obj = instance(definition);
      current._tabbar = obj;
      definition.lifetimes?.attached?.call(obj);
    }
    obj.data.selected = current._selectedTab;
    tab.append(renderTemplate(preview.templates['custom-tab-bar/index'], obj.data, obj));
  }
}
