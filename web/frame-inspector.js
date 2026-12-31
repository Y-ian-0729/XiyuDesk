import { aspect, squareOnly, presentation } from './frame-geometry.js'

const directions = [
  '左上',
  '顶端居中',
  '右上',
  '左侧居中',
  '居中',
  '右侧居中',
  '左下',
  '底端居中',
  '右下',
]
const ratios = [
  [0, '自由'],
  [10000, '1:1'],
  [13333, '4:3'],
  [17778, '16:9'],
  [7500, '3:4'],
  [5625, '9:16'],
]
const shapes = [
  ['auto', '原生'],
  ['square', '直角'],
  ['round', '圆角'],
  ['pill', '胶囊'],
  ['circle', '圆形'],
]
const fits = [
  ['auto', '自适应'],
  ['contain', '等比显示'],
  ['flow', '内容重排'],
]
const group = (key, rows) =>
  rows
    .map(([v, name]) => '<button type="button" data-' + key + '="' + v + '">' + name + '</button>')
    .join('')
const field = (key, label) =>
  '<label><span>' +
  key.toUpperCase() +
  '</span><input type="number" data-field="' +
  key +
  '" aria-label="' +
  label +
  '" step="1"></label>'
const slider = (key, name, min, max) =>
  '<label class="fr-track"><span>' +
  name +
  '</span><input aria-label="' +
  name +
  '" type="range" data-track="' +
  key +
  '" min="' +
  min +
  '" max="' +
  max +
  '"><output></output></label>'
const active = (element, state) => {
  if (element.getAttribute('aria-pressed') !== String(state))
    element.setAttribute('aria-pressed', String(state))
}
export function frameInspector({ icon, edit, hide }) {
  const panel = document.createElement('aside')
  panel.id = 'frame-inspector'
  panel.setAttribute('aria-label', '位置与外观')
  panel.hidden = true
  panel.innerHTML = `
  <header><div class="fr-heading"><span>${icon('sliders', 18)}</span><div><small>位置与外观</small><b></b></div></div>
    <button type="button" data-fr="close" aria-label="关闭属性面板" title="关闭 (Esc)">${icon('x', 17)}</button></header>
  <div class="fr-warning" hidden><span role="status"></span><button data-fr="avoid">就近避让</button></div>
  <div class="fr-scroll">
  <section><h3>定位与尺寸 <button data-fr="lock"></button></h3>
    <div class="fr-layout"><div class="fr-positions" role="group" aria-label="对齐到画布">${directions.map((name, i) => '<button title="对齐到画布 · ' + name + '" aria-label="对齐到画布' + name + '" data-align="' + i + '"></button>').join('')}</div>
    <div class="fr-numbers">${field('x', '水平位置') + field('y', '垂直位置') + field('w', '宽度') + field('h', '高度')}</div></div>
    <div class="fr-group fr-ratios" role="group" aria-label="宽高比">${group('aspect', ratios)}</div>
    <div class="fr-scale"><span>等比缩放</span><button data-fr="smaller" title="缩小 10%" aria-label="缩小 10%">−</button>
    <label><input type="number" data-field="scale" aria-label="缩放百分比" min="10" max="500" value="100">%</label>
    <button data-fr="larger" title="放大 10%" aria-label="放大 10%">+</button></div>
  </section>
  <section><h3>外框形状 <small data-format-name></small></h3>
    <div class="fr-group fr-shapes" role="group" aria-label="外框形状">${group('shape', shapes)}</div>
    ${slider('radius', '圆角大小', 0, 50)}
  </section>
  <section><h3>内容适配 <small data-actual></small></h3>
    <div class="fr-group" role="group" aria-label="内容适配">${group('fit', fits)}</div>
    ${slider('zoom', '内容缩放', 60, 160)}
    <p data-desc></p>
  </section>
  </div>
  <footer><button data-fr="reset">${icon('reset', 15)}还原本项</button><button data-fr="copy">复制外观</button><button data-fr="paste" disabled>粘贴</button></footer>`
  const $ = (s) => panel.querySelector(s)
  const lock = $('[data-fr=lock]')
  const link =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19"/></svg>'
  const scale = $('[data-field=scale]')
  scale.title = '按当前大小等比例缩放，回车应用'
  let lastId, copied, current, lastLock
  for (const btn of panel.querySelectorAll('[data-fit],[data-shape],[data-aspect],[data-align]')) {
    btn.onclick = () => {
      const [key, value] = Object.entries(btn.dataset)[0]
      edit(key, ['aspect', 'align'].includes(key) ? Number(value) : value)
    }
  }
  panel.onclick = (e) => {
    const action = e.target.closest('button')?.dataset.fr
    if (!action) return
    if (action === 'close') hide()
    else if (action === 'copy') {
      copied = { ...current }
      $('[data-fr=paste]').disabled = false
      $('[data-fr=paste]').title = '将外框、比例和内容适配应用到所选组件'
      $('[data-fr=copy]').textContent = '已复制'
    } else if (action === 'paste') edit('paste', copied)
    else if (action === 'smaller' || action === 'larger')
      edit('scale', action === 'smaller' ? 90 : 110)
    else edit(action)
  }
  for (const input of panel.querySelectorAll('[data-field]')) {
    input.onfocus = () => input.select()
    input.onchange = () => {
      const key = input.dataset.field,
        n = input.valueAsNumber
      if (Number.isFinite(n)) edit(key, Math.round(Math.min(+input.max, Math.max(+input.min, n))))
      input.value = key === 'scale' ? '100' : input.dataset.actual
    }
  }
  for (const track of panel.querySelectorAll('[data-track]')) {
    track.oninput = () => edit(track.dataset.track, track.valueAsNumber, 'preview')
    track.onchange = () => edit(track.dataset.track, track.valueAsNumber, 'commit')
  }
  return {
    panel,
    noSpace() {
      $('.fr-warning span').textContent = '没有足够空位，请先缩小'
    },
    update(item, box, W, form, overlap) {
      if (!item || !box || panel.hidden) return
      $('.fr-warning').hidden = !overlap
      if (overlap) $('.fr-warning span').textContent = '与其他组件重叠'
      if (item.id !== lastId) {
        $('.fr-heading b').textContent = item.name
        $('[data-fr=copy]').textContent = '复制外观'
        scale.value = '100'
        lastId = item.id
      }
      current = form
      const [x, y, w, h] = box
      for (const [key, value, min, max] of [
        ['x', x, 0, W - w],
        ['y', y, 0, 1000 - h],
        ['w', w, item.minW, W],
        ['h', h, item.minH, 1000],
      ]) {
        const el = $('[data-field=' + key + ']')
        el.min = Math.round(min)
        el.max = Math.round(max)
        el.dataset.actual = Math.round(value)
        if (el !== document.activeElement) el.value = el.dataset.actual
      }
      const fixed = squareOnly(item, form)
      const ar = aspect(item, form, W)
      const model = presentation(item, box, form)
      const label = fixed ? '固定 1:1' : ar ? '已锁比例' : '锁定比例'
      if (lastLock !== label) {
        lock.innerHTML = link + label
        lock.disabled = !!fixed
        active(lock, !!ar)
        lastLock = label
      }
      lock.title = fixed
        ? '圆形和进度仪表保持正方形'
        : ar
          ? '解除比例锁定'
          : '保持当前宽高比，也可以按住 Shift 拖动'
      for (const b of panel.querySelectorAll('[data-aspect]')) {
        const ratio = +b.dataset.aspect / 10000
        b.disabled = !!fixed || (!!ratio && (ratio < item.minW / 1000 || ratio > W / item.minH))
        b.title = b.disabled
          ? fixed
            ? lock.title
            : '当前组件的最小尺寸不支持这个比例'
          : '设置宽高比 · ' + b.textContent
        active(b, Math.abs(ratio - ar) < 0.0001)
      }
      for (const b of panel.querySelectorAll('[data-align]')) {
        const index = Number(b.dataset.align)
        active(
          b,
          Math.abs(x - ((W - w) * (index % 3)) / 2) < 0.5 &&
            Math.abs(y - ((1000 - h) * Math.floor(index / 3)) / 2) < 0.5,
        )
      }
      for (const b of panel.querySelectorAll('[data-shape]'))
        active(b, b.dataset.shape === model.shape)
      for (const b of panel.querySelectorAll('[data-fit]')) active(b, b.dataset.fit === model.fit)
      for (const el of panel.querySelectorAll('[data-track]')) {
        const isZoom = el.dataset.track === 'zoom'
        const value = isZoom
          ? (form.zoom ?? 100)
          : Math.round((model.radius / Math.min(w, h)) * 100)
        el.max = isZoom ? (model.fit === 'contain' ? 100 : 160) : 50
        el.value = value
        el.style.setProperty(
          '--progress',
          ((el.valueAsNumber - Number(el.min)) / (el.max - el.min)) * 100 + '%',
        )
        el.closest('label').querySelector('output').textContent =
          !isZoom && model.shape === 'auto' ? '自动' : el.value + '%'
      }
      $('[data-format-name]').textContent =
        { wide: '横向', tall: '纵向', balanced: '均衡' }[model.format] +
        ' · ' +
        (w / h).toFixed(2) +
        '∶1'
      $('[data-actual]').textContent = '实际 ' + Math.round(model.z * 100) + '%'
      $('[data-desc]').textContent = {
        auto: '随外框调整字号和留白，优先保留完整控件。',
        contain: '按组件原始比例居中显示，空余空间保留为留白。',
        flow: item.extra
          ? '优先利用新增空间重排内容，窄屏时可滚动查看。'
          : '沿用组件原有排版，优先增加可用内容区域。',
      }[model.fit]
    },
  }
}
