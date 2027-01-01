import * as activity from './modules.js'
activity.registerCalls?.('wallpaper')
// Local vector layers. No video or cached frame sequences.
const repeat = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join('')
function sequence(seed) {
  return (a, b) => Math.round(a + ((b - a) * (seed = (seed * 16807) % 2147483647)) / 2147483647)
}

// A dark solar disc over water. Group highlights into paths so the same
// small set of layers can be reused on every frame, at any display scale.
function eclipse() {
  const n = sequence(941)
  const glitter = (dense) =>
    repeat(
      6,
      (i) =>
        `<path stroke="${i % 2 ? '#b8ebff' : '#ffe6bd'}" opacity="${0.18 + i * 0.11}" stroke-width="${0.4 + i * 0.2}" stroke-linecap="round" d="${repeat(
          dense,
          () => {
            const y = n(0, 146),
              x = (n(-100, 100) * (0.22 + y / 220) * n(1, 100)) / 100
            return `M${(450 + x).toFixed(1)} ${350 + y}l${n(4, 25)} ${n(-2, 2)}`
          },
        )}"/>`,
    )
  return `<svg viewBox="0 0 900 500" fill="none">
  <defs>
    <linearGradient id="mo-rim" x2=".24" y2="1"><stop stop-color="#ffc789"/><stop offset=".32" stop-color="#fffff9"/><stop offset=".58" stop-color="#91dbff"/><stop offset=".87" stop-color="#287ea9"/><stop offset="1" stop-color="#9ce9ff"/></linearGradient>
    <radialGradient id="mo-halo"><stop offset=".47" stop-color="#b4e8ff" stop-opacity=".6"/><stop offset=".55" stop-color="#347bbf" stop-opacity=".25"/><stop offset="1" stop-color="#1562d9" stop-opacity="0"/></radialGradient>
    <radialGradient id="mo-moon" cy=".77" r=".79"><stop stop-color="#010710"/><stop offset=".7" stop-color="#041325"/><stop offset=".94" stop-color="#122d49"/><stop offset="1" stop-color="#ab8867"/></radialGradient>
    <radialGradient id="mo-glow"><stop stop-color="#fff"/><stop offset=".08" stop-color="#fff9e7"/><stop offset=".29" stop-color="#ffdd9f" stop-opacity=".5"/><stop offset="1" stop-color="#f6aa60" stop-opacity="0"/></radialGradient>
    <radialGradient id="mo-horizon"><stop stop-color="#def8ff" stop-opacity=".85"/><stop offset=".23" stop-color="#5ad6ff" stop-opacity=".45"/><stop offset="1" stop-color="#076cbc" stop-opacity="0"/></radialGradient>
    <clipPath id="mo-above"><rect width="900" height="350"/></clipPath>
  </defs>
  <g clip-path="url(#mo-above)">
    <circle cx="450" cy="192" r="278" fill="url(#mo-halo)"/>
    <circle cx="450" cy="192" r="176" stroke="#c1e8ff" stroke-opacity=".38" stroke-width=".6"/>
    <circle cx="450" cy="192" r="170" stroke="#e2f0ff" stroke-dasharray=".85 7.24" stroke-width="3" stroke-opacity=".67"/>
    <circle cx="450" cy="192" r="148" stroke="url(#mo-rim)" stroke-width="4" fill="url(#mo-moon)"/>
    <circle cx="450" cy="192" r="156" stroke="url(#mo-rim)" stroke-width=".65"/>
    <g id="mo-arc"><path d="M284 135 A176 176 0 0 1 483 19" stroke="#fce3b2" stroke-width="1.5"/>
      <circle cx="483" cy="19" r="3" fill="#ffe6b4"/><circle cx="483" cy="19" r="13" fill="url(#mo-glow)"/>
      <circle cx="602" cy="281" r="4" fill="#d7fbff"/>
    </g>
    <ellipse cx="450" cy="44" rx="103" ry="41" fill="url(#mo-glow)"/>
    <ellipse cx="450" cy="44" rx="180" ry="4" fill="url(#mo-glow)"/>
    <ellipse cx="450" cy="329" rx="232" ry="60" fill="url(#mo-horizon)"/>
  </g>
  <ellipse cx="450" cy="350" rx="450" ry="8" fill="url(#mo-horizon)"/>
  <ellipse cx="450" cy="351" rx="330" ry="2.2" fill="url(#mo-horizon)"/>
  <g opacity=".48">${glitter(47)}</g>
  <g id="mo-wake">${glitter(24)}</g>
  </svg>`
}
function seascape() {
  const n = sequence(275)
  // Static shafts fade at both edges. The light source is outside the frame.
  const shafts = repeat(54, () => {
    const x = n(200, 1360),
      width = n(14, 186),
      tilt = (x - 1120) * 0.88
    return `<rect width="${width}" height="1200" transform="matrix(1 0 ${tilt / 1200} 1 ${x} -25)" fill="url(#shaft)" opacity="${n(4, 18) / 100}"/>`
  })
  const dust = repeat(
    6,
    (i) =>
      `<path d="${repeat(88, () => `M${n(0, 1800)} ${n(0, 1000)}h.1`)}" stroke="#bce0df" stroke-linecap="round" opacity="${n(11, 40) / 100}" stroke-width="${0.6 + i * 0.35}"/>`,
  )
  const ripples = repeat(
    9,
    (j) =>
      `<path fill="#d7fbff" opacity="${0.12 - j * 0.009}" d="${repeat(47, () => {
        const x = n(170, 1470),
          y = n(-10, 9) + j * j * 1.36,
          w = n(9, 180)
        return `M${x} ${y}q${w / 2} ${n(-9, 7)} ${w} 0q-${w / 2} ${n(-10, 7)} -${w} ${n(-4, 5)}Z`
      })}"/>`,
  )
  return `<svg id="mo-ocean" viewBox="0 0 1800 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
   <radialGradient id="abyss" cx=".46" cy="-.07" r=".78">
   <stop stop-color="#84bcc6"/><stop offset=".15" stop-color="#265367"/><stop offset=".46" stop-color="#0b3248"/><stop offset=".76" stop-color="#071f31"/><stop offset="1" stop-color="#04131f"/></radialGradient>
   <linearGradient id="shaft"><stop stop-color="#87d7df" stop-opacity="0"/><stop offset=".51" stop-color="#97d7df" stop-opacity=".57"/><stop offset="1" stop-color="#89cce1" stop-opacity="0"/></linearGradient>
   <linearGradient id="falloff" x2="0" y2="1"><stop stop-color="#030c18" stop-opacity=".04"/><stop offset=".36" stop-color="#05111f" stop-opacity=".46"/><stop offset="1" stop-color="#010912" stop-opacity=".96"/></linearGradient>
   <radialGradient id="pool" cx=".46" cy="-.04" r=".36"><stop stop-color="#d3fbff" stop-opacity=".74"/><stop offset=".48" stop-color="#64b6c7" stop-opacity=".24"/><stop offset="1" stop-color="#5999ab" stop-opacity="0"/></radialGradient>
   <radialGradient id="penumbra" cx=".49" cy=".38" r=".61"><stop offset=".4" stop-color="#020914" stop-opacity="0"/><stop offset="1" stop-color="#020913" stop-opacity=".82"/></radialGradient>
  </defs>
  <path d="M0 0H1800V1000H0Z" fill="url(#abyss)"/>
  ${shafts}
  <path d="M0 0H1800V1000H0Z" fill="url(#falloff)"/>
  <path d="M0 0H1800V1000H0Z" fill="url(#pool)"/>
  ${ripples}
  <path d="M0 0H1800V1000H0Z" fill="url(#penumbra)"/>
  ${dust}</svg>`
}
const names = { auto: '自动', eco: '省电', still: '静态' }
const storage = 'xiyudesk.background.v1'
const get = (id) => document.getElementById(id)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

export function createBackdrop({ native, save, load, jump }) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const listen = (target, type, handler, capture = false) =>
    target.addEventListener(type, handler, { capture, signal })
  const sea = get('ambient'),
    desk = get('desktop'),
    pop = get('pop')
  sea.innerHTML =
    seascape() +
    `<div id="mo-shade"></div><div id="mo-drift"></div>
 <div id="mo-pilot">${eclipse()}</div>`
  const pilot = get('mo-pilot'),
    arc = get('mo-arc'),
    wake = get('mo-wake')
  const art = get('mo-art')
  // Use the same decoded still for a shortcut beside the Dock. The panels
  // cover the central part of the wallpaper when a project is open.
  let miniature
  if (art) {
    miniature = document.createElement('button')
    miniature.id = 'mo-mini'
    miniature.hidden = true
    miniature.setAttribute('aria-label', '查看静态原画')
    const image = document.createElement('img')
    image.alt = ''
    image.src = art.src
    miniature.append(image)
    get('mo-alert').before(miniature)
    miniature.onclick = () => view(true, false)
  }
  const particles = Array.from({ length: 14 }, (_, i) => {
    const b = document.createElement('i')
    b.style.width = (i % 5 === 0 ? 4 : i % 3 === 0 ? 3 : 2) + 'px'
    get('mo-drift').append(b)
    return b
  })
  const hud = get('mo-view'),
    alert = get('mo-alert'),
    back = get('mo-back'),
    status = get('mo-status')
  const ripple = document.createElement('b')
  sea.append(ripple)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let mode = art ? 'still' : 'auto',
    saver = false,
    paused = false,
    viewing = false,
    showPhoto = false,
    changed = false
  let pending = 0,
    locked = false,
    sceneW = 0,
    sceneH = 0,
    w = 0,
    h = 0,
    cx = 0,
    cy = 0,
    room = 0
  let time = 0,
    last = null,
    frame = 0,
    fps = 0,
    due = 0,
    lag = 0,
    overloaded = false
  let pointer = 0,
    aimX = 0,
    aimY = 0,
    deltaX = 0,
    deltaY = 0,
    play = -20
  function draw(...args) {
    return activity.measuring ? activity.measure('wallpaper', drawNow, args) : drawNow(...args)
  }
  function drawNow(dt) {
    const a = time
    const ring = clamp((a - play) * 1.1, 0, 1)
    if (ring < 1) {
      ripple.style.transform = 'scale(' + (ring + 0.08) + ')'
      ripple.style.opacity = String((1 - ring) * 0.89)
    } else if (!ripple.hidden) ripple.hidden = true
    const action = clamp(1 - (a - play) / 2.8, 0, 1)
    const lively = action * Math.sin((a - play) * 2.75)
    const ease = 1 - Math.exp(-dt * 2.6)
    deltaX += ((pointer > a ? aimX : 0) - deltaX) * ease
    deltaY += ((pointer > a ? aimY : 0) - deltaY) * ease
    const x = cx + room * Math.sin(a * 0.14) * 0.1 + w * deltaX
    const y = cy + h * (0.007 * Math.sin(a * 0.85) + deltaY)
    pilot.style.transform = `translate3d(${(x - w / 2).toFixed(2)}px,${(y - h / 2).toFixed(2)}px,0)`
    arc.style.transform = `rotate(${(a * 4.8 + lively * 8).toFixed(2)}deg)`
    wake.style.transform = `translateX(${(5 * Math.sin(a * 1.2)).toFixed(2)}px) scale(${(1 + 0.16 * Math.sin(a * 1.8)).toFixed(3)},1)`
    wake.style.opacity = String(0.5 + 0.36 * Math.cos(a * 1.65))
    for (let i = 0; i < particles.length; i++) {
      const local = i < 4
      if (!local && (!viewing || fps < 30)) break
      const t = (a / (local ? 6.8 : 14 + i * 0.55) + i * 0.267) % 1
      const b = particles[i]
      let px, py
      if (local) {
        px = x + w * (0.19 + 0.44 * t) + w * 0.05 * Math.sin(3 * t + i)
        py = y + h * (0.17 - 0.18 * i + 0.124 * Math.sin(8 * t + i))
      } else {
        px = sceneW * ((i * 0.618) % 1) + 24 * Math.sin(t * 7 + i)
        py = sceneH * (1.01 - 1.1 * t)
      }
      b.style.transform = `translate3d(${px.toFixed(2)}px,${py.toFixed(2)}px,0) scale(${local ? (t + 0.4) * (viewing ? 1.55 : 0.81) : 0.64 + t * 0.55})`
      b.style.opacity = (Math.sin(t * Math.PI) * (local ? 0.65 : 0.56)).toFixed(2)
    }
  }
  function tick(now) {
    if (signal.aborted || !fps) return
    if (now >= due - 0.9) {
      const gap = last === null ? 0 : now - last
      const dt = Math.min(0.07, Math.max(0, gap * 0.001))
      time += dt
      last = now
      due = Math.max(due + 1000 / fps, now + 500 / fps)
      draw(dt)
      // Fall back only on sustained delays. Hidden tabs restart their own clock.
      lag = fps >= 60 && gap > 25 ? lag + 1 : Math.max(0, lag - 1)
      if (lag > 35) {
        overloaded = true
        frame = 0
        sync()
        return
      }
    }
    frame = requestAnimationFrame(tick)
  }
  function sync() {
    if (signal.aborted) return
    const hidden =
      paused || document.hidden || pop.childElementCount > 0 || desk.classList.contains('reading')
    const hasPhoto = !!get('local-scene')
    const custom = viewing && showPhoto && hasPhoto
    document.body.classList.toggle('view-photo', custom)
    get('mo-photo').hidden = !hasPhoto
    get('mo-photo').setAttribute('aria-pressed', String(custom))
    fps =
      hidden || custom || reduce.matches || mode === 'still'
        ? 0
        : mode === 'eco' || saver
          ? 20
          : overloaded
            ? 30
            : document.documentElement.dataset.performance === 'studio'
              ? 120
              : document.documentElement.dataset.performance === 'smooth'
                ? 90
                : 60
    // A bundled still and the moving seascape are mutually exclusive.
    const portrait = !custom && !!art && mode === 'still'
    if (art) {
      art.hidden = !portrait
      miniature.hidden = !portrait || hidden || viewing
      hud.classList.toggle('art-view', portrait)
    }
    sea.hidden = portrait || custom
    sea.dataset.rate = String(fps)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    due = 0
    last = null
    lag = 0
    if (!fps) {
      if (!hidden && !portrait) {
        time = 0
        play = -20
        pointer = deltaX = deltaY = 0
        draw(0)
      }
    } else frame = requestAnimationFrame(tick)
    status.textContent = portrait
      ? '静态原画'
      : reduce.matches
        ? '系统已减少动态效果'
        : mode === 'still'
          ? '静态海景'
          : saver
            ? '系统节能中'
            : overloaded && mode === 'auto'
              ? '已降低动画帧率'
              : mode === 'eco'
                ? '节能动画'
                : '轻触水面，泛起涟漪'
    for (const b of hud.querySelectorAll('[data-motion]'))
      b.setAttribute('aria-pressed', String(!custom && mode === b.dataset.motion))
    alert.hidden = !pending || hidden
    alert.classList.toggle('mo-float', viewing)
  }
  function layout(...args) {
    return activity.measuring ? activity.measure('wallpaper', layoutNow, args) : layoutNow(...args)
  }
  function layoutNow() {
    if (signal.aborted) return
    sceneW = innerWidth
    sceneH = innerHeight
    if (viewing) {
      w = Math.min(sceneW * 0.87, sceneH * 1.22, 1720)
      h = (w * 500) / 900
      cx = sceneW * 0.5
      cy = sceneH * 0.48
      room = Math.min(sceneW * 0.086, w * 0.28)
    } else {
      const dock = get('dock'),
        note = document.querySelector('#foot .demo')
      if (!dock || !note) return
      const bounds = desk.getBoundingClientRect(),
        scale = bounds.height / 1000
      const a = note.getBoundingClientRect(),
        b = dock.getBoundingClientRect()
      // Keep the eclipse in the gutter even with all 13 Dock slots occupied.
      const left = a.right + 12 * scale,
        right = b.left - 12 * scale
      const gap = Math.max(0, right - left)
      w = Math.min(158 * scale, gap * 0.8)
      h = (w * 500) / 900
      cx = (left + right) / 2
      cy = bounds.bottom - 58 * scale
      room = Math.min(43 * scale, (gap - w) * 0.42)
      if (w < 85 * scale) {
        w = 82 * scale
        h = (w * 500) / 900
        cx = a.left + a.width * 0.48
        cy = bounds.bottom - 96 * scale
        room = 8 * scale
      }
      if (miniature) {
        const factor = desk.classList.contains('freeboard')
          ? Number(note.style.getPropertyValue('--fz')) || 1
          : 1
        miniature.style.left = a.left + 31 * scale * factor + 'px'
        miniature.style.top = a.top + a.height / 2 + 'px'
        miniature.style.width = 55 * scale * factor + 'px'
      }
      // Anchor pending reviews in the gap between search and the clock.
      // The lower gutter is reserved for user-pinned apps and music controls.
      const search = get('lookup').getBoundingClientRect()
      const end = get('desk-date').getBoundingClientRect()
      let alertX = (search.right + end.left) / 2
      let alertY = bounds.top + 43 * scale
      if (desk.classList.contains('freeboard')) {
        // The clock and search can move anywhere. Find a free spot for a pending
        // approval, with a bottom-centre fallback if both gutters are occupied.
        const regions = Array.from(desk.querySelectorAll('[data-widget]'), (el) =>
          el.getBoundingClientRect(),
        )
        let widest = 0
        alertX = bounds.left + bounds.width / 2
        alertY = bounds.bottom - 24 * scale
        for (const y of [bounds.top + 43 * scale, bounds.bottom - 54 * scale]) {
          let start = bounds.left
          for (const r of regions
            .filter((r) => r.width && r.top < y + 22 * scale && r.bottom > y - 22 * scale)
            .sort((a, b) => a.left - b.left)
            .concat({ left: bounds.right, right: bounds.right })) {
            const gap = r.left - start
            if (gap > widest && gap >= 117 * scale) {
              widest = gap
              alertX = (start + r.left) / 2
              alertY = y
            }
            start = Math.max(start, r.right)
          }
          if (widest) break
        }
      }
      alert.style.left = alertX + 'px'
      alert.style.top = alertY + 'px'
      alert.style.setProperty('--mo-scale', Math.min(1.4, scale))
    }
    pilot.style.width = w + 'px'
    pilot.style.height = h + 'px'
    draw(0)
  }
  function view(value, preferPhoto = true) {
    if (signal.aborted || viewing === value || (value && pop.childElementCount)) return
    viewing = value
    showPhoto = value && preferPhoto && !!get('local-scene')
    desk.inert = value
    document.body.classList.toggle('watching', value)
    hud.hidden = !value
    pointer = deltaX = deltaY = 0
    play = -20
    layout()
    sync()
    if (value) back.focus({ preventScroll: true })
    else (pop.querySelector('[data-act="close"]') ?? get('mo-open'))?.focus({ preventScroll: true })
  }
  function change(next) {
    if (!Object.hasOwn(names, next)) return
    changed = true
    showPhoto = false
    mode = next
    overloaded = false
    sync()
    const failed = () => {
      if (signal.aborted) return
      status.textContent = '偏好保存失败，本次仍有效'
    }
    if (native) void save(mode).catch(failed)
    else
      try {
        localStorage.setItem(storage, mode)
      } catch {
        failed()
      }
  }
  const sizes = new ResizeObserver(layout)
  function footer() {
    if (signal.aborted) return
    sizes.disconnect()
    for (const el of [get('dock'), document.querySelector('#foot .demo'), get('desk-date')])
      if (el) sizes.observe(el)
    layout()
  }
  function waiting(count) {
    if (signal.aborted || count === pending) return
    pending = count
    alert.textContent = count + ' 待审批'
    alert.setAttribute('aria-label', count + ' 个 DSH 会话待审批，定位到会话')
    sync()
  }
  alert.onclick = () => {
    if (locked || !pending) return
    locked = true
    try {
      view(false)
      jump()
    } finally {
      locked = false
    }
  }
  hud.onclick = (e) => {
    const btn = e.target.closest('button')
    if (btn === back) view(false)
    if (btn?.id === 'mo-photo') {
      showPhoto = true
      sync()
    }
    if (btn?.dataset.motion) change(btn.dataset.motion)
  }
  listen(
    window,
    'keydown',
    (e) => {
      if (!viewing || e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        view(false)
      }
      e.stopImmediatePropagation()
    },
    true,
  )
  listen(window, 'pointerdown', (e) => {
    if (!viewing || !fps || e.target.closest('button,#mo-controls')) return
    play = time
    pointer = time + 3.6
    ripple.hidden = false
    ripple.style.left = e.clientX - 64 + 'px'
    ripple.style.top = e.clientY - 64 + 'px'
    aimX = clamp((e.clientX - cx) / w, -0.054, 0.054)
    aimY = clamp((e.clientY - cy) / h, -0.074, 0.074)
  })
  listen(window, 'resize', layout)
  listen(document, 'visibilitychange', sync)
  listen(reduce, 'change', sync)
  listen(window, 'xiyu:performance', () => {
    overloaded = false
    sync()
  })
  const observer = new MutationObserver(sync)
  observer.observe(pop, { childList: true })
  observer.observe(desk, { attributes: true, attributeFilter: ['class'] })
  const onMotion = ({ data }) => {
    if (signal.aborted) return
    if (
      data?.type !== 'xiyu.motion' ||
      typeof data.paused !== 'boolean' ||
      typeof data.saver !== 'boolean'
    )
      return
    paused = data.paused
    saver = data.saver
    sync()
  }
  const bridge = native && window.chrome?.webview
  if (native) {
    bridge?.addEventListener('message', onMotion)
    void load()
      .then((saved) => {
        if (!signal.aborted && !changed && Object.hasOwn(names, saved)) {
          mode = saved
          sync()
        }
      })
      .catch(() => {})
  } else
    try {
      const saved = localStorage.getItem(storage)
      if (Object.hasOwn(names, saved)) mode = saved
    } catch {}
  if (art) {
    hud.querySelector('[data-motion="still"]').textContent = '原画'
    hud.querySelector('[data-motion="auto"]').textContent = '海境'
    hud.querySelector('[data-motion="eco"]').textContent = '省电海境'
  }
  sync()
  function dispose() {
    if (signal.aborted) return
    lifetime.abort()
    observer.disconnect()
    sizes.disconnect()
    fps = 0
    cancelAnimationFrame(frame)
    if (native) bridge?.removeEventListener?.('message', onMotion)
    if (viewing) desk.inert = false
    viewing = false
    document.body.classList.remove('watching', 'view-photo')
    hud.onclick = alert.onclick = null
    hud.hidden = alert.hidden = sea.hidden = true
    hud.classList.remove('art-view')
    alert.classList.remove('mo-float')
    alert.removeAttribute('style')
    alert.removeAttribute('aria-label')
    alert.textContent = status.textContent = ''
    if (art) art.hidden = true
    miniature?.remove()
    sea.replaceChildren()
    delete sea.dataset.rate
  }
  return { footer, waiting, open: () => view(true), dispose }
}
