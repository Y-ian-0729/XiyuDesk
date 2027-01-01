import * as activity from './modules.js'
activity.registerCalls?.('designer')
import { visibilityEditor } from './conditions.js'
import { aspect, squareOnly, presentation, finishDefaults } from './frame-geometry.js'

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
const materials = [
  ['auto', '原生', '沿用组件或外框的默认底色'],
  ['glass', '玻璃', '半透明玻璃，轻微模糊背后内容'],
  ['solid', '实色', '纯色背景，隔开壁纸和文字'],
  ['mist', '柔雾', '柔和的渐变光晕'],
  ['ink', '墨色', '低反光的深色背景'],
  ['clear', '透明', '移除背景、边框和投影，保留内部控件'],
]
const fits = [
  ['auto', '自适应'],
  ['contain', '等比显示'],
  ['flow', '内容重排'],
]
const group = (key, rows) =>
  rows
    .map(
      ([v, name, hint]) =>
        '<button type="button" data-' +
        key +
        '="' +
        v +
        '"' +
        (hint ? ' title="' + hint + '"' : '') +
        '>' +
        name +
        '</button>',
    )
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
const colour = (key, name) => `
  <div class="fr-colour"><input type="color" data-picker="${key}" aria-label="${name}颜色">
  <input type="text" data-hex="${key}" aria-label="${name}色值" spellcheck="false" maxlength="7" placeholder="混合"></div>`
const shadowKeys = ['shadow', 'shadowColor', 'blur', 'offsetX', 'offsetY']
const presets = {
  soft: [32, '#040c1b', 32, 0, 10],
  raised: [55, '#020715', 48, 0, 22],
  glow: [50, '#5ce7e2', 34, 0, 0],
}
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
  <nav class="fr-nav" aria-label="属性快捷定位">
    <button type="button" data-jump="geometry">定位</button>
    <button type="button" data-jump="finish">材质</button>
    <button type="button" data-jump="rim">描边</button>
    <button type="button" data-jump="shadow">阴影</button>
    <button type="button" data-jump="condition">显示</button>
  </nav>
  <div class="fr-context" role="status" hidden></div>
  <div class="fr-warning" hidden><span role="status"></span><button data-fr="avoid">就近避让</button></div>
  <div class="fr-scroll">
  <section class="fr-geometry"><h3>定位与尺寸 <button data-fr="lock"></button></h3>
    <div class="fr-layout"><div class="fr-positions" role="group" aria-label="对齐到画布">${directions.map((name, i) => '<button title="对齐到画布 · ' + name + '" aria-label="对齐到画布' + name + '" data-align="' + i + '"></button>').join('')}</div>
    <div class="fr-numbers">${field('x', '水平位置') + field('y', '垂直位置') + field('w', '宽度') + field('h', '高度')}</div></div>
    <div class="fr-group fr-ratios" role="group" aria-label="宽高比">${group('aspect', ratios)}</div>
    <div class="fr-scale"><span>等比缩放</span><button data-fr="smaller" title="缩小 10%" aria-label="缩小 10%">−</button>
    <label><input type="number" data-field="scale" aria-label="缩放百分比" min="10" max="500" value="100">%</label>
    <button data-fr="larger" title="放大 10%" aria-label="放大 10%">+</button></div>
    <div class="fr-scale fr-rotation" title="绕中心旋转并适配原区域，保持布局与对齐不变">
      <span>旋转</span>
      <button data-turn="-90" title="逆时针旋转 90°" aria-label="逆时针旋转 90°">↶</button>
      <label><input type="number" data-field="rotate" aria-label="旋转角度" min="-180" max="180" value="0">°</label>
      <button data-turn="90" title="顺时针旋转 90°" aria-label="顺时针旋转 90°">↷</button>
      <button data-turn="0" title="归零" aria-label="旋转归零">归零</button>
    </div>
    ${slider('rotate', '旋转角度', -180, 180)}
  </section>
  <section class="fr-geometry"><h3>外框形状 <small data-format-name></small></h3>
    <div class="fr-group fr-shapes" role="group" aria-label="外框形状">${group('shape', shapes)}</div>
    ${slider('radius', '圆角大小', 0, 50)}
  </section>
  <section class="fr-finish"><h3>背景材质 <small data-single>当前组件</small><span data-scope role="group" aria-label="材质、描边和阴影的应用范围" hidden><button type="button" data-target="single">仅主项</button><button type="button" data-target="all"></button></span></h3>
    <div class="fr-group fr-materials" role="group" aria-label="背景材质">${group('material', materials)}</div>
    ${slider('opacity', '不透明度', 10, 100)}
    <div class="fr-rim fr-effect">
      <h3>描边 ${colour('strokeColor', '描边')}<button data-native="stroke" title="恢复材质原有的描边">跟随材质</button></h3>
      ${slider('stroke', '线宽', 0, 12)}
    </div>
    <div class="fr-shadow fr-effect">
      <h3>阴影 ${colour('shadowColor', '阴影')}<button data-native="shadow" title="恢复材质原有的阴影">跟随材质</button></h3>
      <div class="fr-group" role="group" aria-label="阴影预设">${group('preset', [
        ['off', '无'],
        ['soft', '柔和'],
        ['raised', '悬浮'],
        ['glow', '微光'],
      ])}</div>
      ${slider('shadow', '强度', 0, 100)}
      ${slider('blur', '模糊', 0, 96)}
      ${slider('offsetX', '横向偏移', -64, 64)}
      ${slider('offsetY', '纵向偏移', -64, 64)}
    </div>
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
  const geometric = panel.querySelectorAll(
    '.fr-geometry :is(button,input),[data-fr=reset],[data-fr=avoid]',
  )
  const paste = $('[data-fr=paste]')
  const context = $('.fr-context')
  const scroll = $('.fr-scroll')
  const visibility = visibilityEditor(edit)
  scroll.append(visibility.section)
  const finish = $('.fr-finish')
  const fitOptions = finish.nextElementSibling
  const scope = $('[data-scope]')
  const one = $('[data-target=single]'),
    all = $('[data-target=all]')
  one.onclick = () => edit('scope', 'single')
  all.onclick = () => edit('scope', 'all')
  let lastId, copied, current, lastLock, lastCount, pinned
  let targets = []
  for (const button of panel.querySelectorAll('[data-jump]')) {
    button.onclick = () => {
      const target = $('.fr-' + button.dataset.jump)
      if (target)
        scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top
    }
  }
  // All changes in a preset belong to one undo step.
  function batch(...args) {
    return activity.measuring ? activity.measure('designer', batchNow, args) : batchNow(...args)
  }
  function batchNow(entries, phase = 'commit') {
    entries.forEach(([key, value], i) =>
      edit(key, value, i === entries.length - 1 ? phase : 'preview'),
    )
  }
  function adjust(key, value, phase) {
    const toggle =
      key === 'strokeColor' ? 'stroke' : shadowKeys.slice(1).includes(key) ? 'shadow' : null
    if (toggle && targets.every((t) => !t[toggle])) {
      batch(
        [
          [toggle, toggle === 'stroke' ? 2 : 42],
          [key, value],
        ],
        phase,
      )
    } else edit(key, value, phase)
  }
  for (const button of panel.querySelectorAll('[data-turn]')) {
    button.onclick = () => {
      const step = Number(button.dataset.turn)
      const next = (current.rotate ?? 0) + step
      edit('rotate', !step ? 0 : next > 180 ? next - 360 : next < -180 ? next + 360 : next)
    }
  }
  for (const button of panel.querySelectorAll('[data-native]')) {
    button.onclick = () => {
      const keys = button.dataset.native === 'stroke' ? ['stroke', 'strokeColor'] : shadowKeys
      batch(keys.map((k) => [k, finishDefaults[k]]))
    }
  }
  for (const button of panel.querySelectorAll('[data-preset]')) {
    button.onclick = () => {
      const mode = button.dataset.preset
      if (mode === 'off') edit('shadow', 0)
      else batch(shadowKeys.map((k, i) => [k, presets[mode][i]]))
    }
  }
  for (const picker of panel.querySelectorAll('[data-picker]')) {
    const key = picker.dataset.picker,
      hex = $('[data-hex=' + key + ']')
    picker.onchange = () => adjust(key, picker.value)
    hex.onfocus = () => hex.select()
    hex.onchange = () => {
      const value = hex.value.trim().replace(/^#/, '')
      if (/^[a-f0-9]{6}$/i.test(value)) adjust(key, '#' + value.toLowerCase())
      hex.value = hex.dataset.actual
    }
  }
  for (const btn of panel.querySelectorAll(
    '[data-fit],[data-material],[data-shape],[data-aspect],[data-align]',
  )) {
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
      // Group membership, z-order and pinning belong to the destination.
      copied = Object.fromEntries(
        Object.entries(current).filter(
          ([name]) =>
            ['ratio', 'radius', 'zoom', 'shape', 'fit', 'rotate'].includes(name) ||
            Object.hasOwn(finishDefaults, name),
        ),
      )
      paste.disabled = !!pinned
      paste.title = '将外框、旋转、比例、内容适配、材质、描边和阴影应用到主项'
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
    track.oninput = () => adjust(track.dataset.track, track.valueAsNumber, 'preview')
    track.onchange = () => adjust(track.dataset.track, track.valueAsNumber, 'commit')
  }
  return {
    panel,
    noSpace() {
      $('.fr-warning span').textContent = '没有足够空位，请先缩小'
    },
    update(
      item,
      box,
      W,
      form,
      overlap,
      { count = 1, locked = false, single = false, styles = [] } = {},
    ) {
      if (!item || !box || panel.hidden) return
      if (lastCount !== count || pinned !== locked) {
        lastCount = count
        pinned = locked
        for (const control of geometric) control.disabled = locked
        paste.disabled = locked || !copied
        panel.toggleAttribute('data-locked', locked)
        // Keep bulk actions reachable on small displays. Moving the section
        // also keeps keyboard order consistent with its visible position.
        const prioritize = locked || count > 1
        if ((scroll.firstElementChild === finish) !== prioritize) {
          scroll.insertBefore(finish, prioritize ? scroll.firstElementChild : fitOptions)
          scroll.scrollTop = 0
        }
        $('.fr-heading small').textContent =
          count > 1 ? '已选 ' + count + ' 项 · 主项' : '位置与外观'
        context.hidden = !locked && count < 2
        context.textContent = locked
          ? count > 1
            ? '选区含锁定项。材质、描边与阴影可单独或批量设置。'
            : '位置、尺寸和旋转已锁定。仍可调整材质、描边与阴影。'
          : count > 1
            ? '定位与旋转只改主项。材质、描边和阴影可批量设置。'
            : ''
        scope.hidden = count < 2
        $('[data-single]').hidden = count > 1
        all.textContent = '全部 ' + count + ' 项'
      }
      active(one, single)
      active(all, !single)
      const mixed = (key, fallback) =>
        !single &&
        count > 1 &&
        styles.some((style) => (style[key] ?? fallback) !== (form[key] ?? fallback))
      targets = count > 1 && !single && styles.length ? styles : [form]
      const varied = mixed('material', 'auto')
      $('.fr-materials').setAttribute(
        'aria-label',
        varied ? '背景材质，选区内有多种材质' : '背景材质',
      )
      $('.fr-warning').hidden = !overlap
      if (overlap) $('.fr-warning span').textContent = '与其他组件重叠'
      if (item.id !== lastId) {
        $('.fr-heading b').textContent = item.name
        $('[data-fr=copy]').textContent = '复制外观'
        scale.value = '100'
        lastId = item.id
      }
      visibility.update(form)
      current = form
      const [x, y, w, h] = box
      for (const [key, value, min, max] of [
        ['rotate', form.rotate ?? 0, -180, 180],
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
        active(lock, !!ar)
        lastLock = label
      }
      lock.disabled = locked || !!fixed
      lock.title = locked
        ? '位置和尺寸已锁定'
        : fixed
          ? '圆形和进度仪表保持正方形'
          : ar
            ? '解除比例锁定'
            : '保持当前宽高比，也可以按住 Shift 拖动'
      for (const b of panel.querySelectorAll('[data-aspect]')) {
        const ratio = +b.dataset.aspect / 10000
        b.disabled =
          locked || !!fixed || (!!ratio && (ratio < item.minW / 1000 || ratio > W / item.minH))
        b.title = locked
          ? '位置和尺寸已锁定'
          : b.disabled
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
      for (const b of panel.querySelectorAll('[data-material]'))
        active(b, !varied && b.dataset.material === model.material)
      const style = { ...finishDefaults, ...form }
      for (const key of ['strokeColor', 'shadowColor']) {
        const picker = $('[data-picker=' + key + ']')
        const hex = $('[data-hex=' + key + ']')
        picker.value = style[key]
        hex.dataset.actual = mixed(key, finishDefaults[key]) ? '' : style[key].toUpperCase()
        if (document.activeElement !== hex) hex.value = hex.dataset.actual
      }
      for (const el of panel.querySelectorAll('[data-native]')) {
        const key = el.dataset.native
        active(el, style[key] === null && !mixed(key, null))
      }
      for (const el of panel.querySelectorAll('[data-preset]')) {
        const mode = el.dataset.preset
        active(
          el,
          mode === 'off'
            ? style.shadow === 0 && !mixed('shadow', null)
            : shadowKeys.every(
                (k, i) => !mixed(k, finishDefaults[k]) && style[k] === presets[mode][i],
              ),
        )
      }
      const unit = { rotate: '°', stroke: ' px', blur: ' px', offsetX: ' px', offsetY: ' px' }
      for (const el of panel.querySelectorAll('[data-track]')) {
        const track = el.dataset.track
        if (track === 'zoom') {
          el.max = model.fit === 'contain' ? 100 : 160
          el.value = form.zoom ?? 100
        } else if (track === 'radius') {
          el.value = Math.round((model.radius / Math.min(model.faceBox[2], model.faceBox[3])) * 100)
        } else el.value = style[track] ?? 0
        el.style.setProperty(
          '--progress',
          ((el.valueAsNumber - Number(el.min)) / (el.max - el.min)) * 100 + '%',
        )
        const label =
          Object.hasOwn(finishDefaults, track) && mixed(track, finishDefaults[track])
            ? '混合'
            : track === 'radius' && model.shape === 'auto'
              ? '自动'
              : style[track] === null
                ? '跟随'
                : el.value + (unit[track] ?? '%')
        el.closest('label').querySelector('output').textContent = label
        el.setAttribute('aria-valuetext', label)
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
