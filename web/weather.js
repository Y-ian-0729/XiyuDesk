import * as activity from './modules.js'
activity.registerCalls?.('weather')
import { canSync, sessionKey } from './desktop.js'

const terms = 'https://api.met.no/doc/TermsOfService'
const licence = 'https://creativecommons.org/licenses/by/4.0/'
const consent = 'MET-2026-11-05'
const native = canSync && !!document.querySelector('meta[name="xiyu-weather"][content="1"]')
// City centres are approximate and intentionally coarse. No location API or
// remote place-name lookup. For other locations enter decimal degrees.
const cities = `北京 beijing 39.90 116.41
上海 shanghai 31.23 121.47
广州 guangzhou 23.13 113.26
深圳 shenzhen 22.54 114.06
杭州 hangzhou 30.27 120.15
成都 chengdu 30.57 104.07
重庆 chongqing 29.56 106.55
武汉 wuhan 30.59 114.31
南京 nanjing 32.06 118.80
西安 xian 34.26 108.94
苏州 suzhou 31.30 120.59
长沙 changsha 28.23 112.94
天津 tianjin 39.08 117.20
郑州 zhengzhou 34.75 113.62
青岛 qingdao 36.07 120.38
宁波 ningbo 29.87 121.55
厦门 xiamen 24.48 118.09
合肥 hefei 31.82 117.23
福州 fuzhou 26.07 119.30
济南 jinan 36.65 117.12
沈阳 shenyang 41.81 123.43
大连 dalian 38.91 121.61
东莞 dongguan 23.02 113.75
佛山 foshan 23.02 113.12
无锡 wuxi 31.49 120.31
常州 changzhou 31.81 119.97
珠海 zhuhai 22.27 113.58
温州 wenzhou 28.00 120.70
南通 nantong 31.98 120.89
泉州 quanzhou 24.87 118.68
惠州 huizhou 23.11 114.42
昆明 kunming 25.04 102.71
石家庄 shijiazhuang 38.04 114.51
南昌 nanchang 28.68 115.86
南宁 nanning 22.82 108.37
哈尔滨 haerbin 45.80 126.53
长春 changchun 43.82 125.32
海口 haikou 20.03 110.33
三亚 sanya 18.25 109.51
贵阳 guiyang 26.65 106.63
太原 taiyuan 37.87 112.55
呼和浩特 huhehaote 40.84 111.75
兰州 lanzhou 36.06 103.83
西宁 xining 36.62 101.78
银川 yinchuan 38.49 106.23
乌鲁木齐 wulumuqi 43.83 87.62
拉萨 lasa 29.65 91.14
香港 xianggang 22.32 114.17
澳门 aomen 22.20 113.54
台北 taibei 25.04 121.56
中山 zhongshan 22.52 113.39
汕头 shantou 23.35 116.68
江门 jiangmen 22.58 113.08
徐州 xuzhou 34.20 117.29
扬州 yangzhou 32.39 119.42
嘉兴 jiaxing 30.75 120.76
绍兴 shaoxing 30.00 120.58
金华 jinhua 29.08 119.65
义乌 yiwu 29.31 120.08
台州 taizhou 28.66 121.42
烟台 yantai 37.46 121.45
潍坊 weifang 36.71 119.16
临沂 linyi 35.10 118.36
洛阳 luoyang 34.62 112.45
桂林 guilin 25.27 110.29
大理 dali 25.61 100.27
丽江 lijiang 26.87 100.23
绵阳 mianyang 31.47 104.68
赣州 ganzhou 25.83 114.94
芜湖 wuhu 31.35 118.43
唐山 tangshan 39.63 118.18
保定 baoding 38.87 115.46
廊坊 langfang 39.54 116.68
威海 weihai 37.51 122.12`
  .split('\n')
  .map((line) => {
    const [name, py, lat, lon] = line.split(' ')
    return { name, py, lat: Number(lat), lon: Number(lon) }
  })

const where =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.7"/></svg>'
function condition(code = '') {
  if (code.includes('thunder')) return ['雷雨', 'storm']
  if (code.includes('sleet')) return ['雨夹雪', 'snow']
  if (code.includes('snow')) return ['有雪', 'snow']
  if (code.includes('rain'))
    return [code.includes('heavy') ? '大雨' : code.includes('light') ? '小雨' : '有雨', 'rain']
  if (code.includes('fog')) return ['有雾', 'mist']
  if (code.startsWith('cloudy')) return ['阴', 'cloud']
  if (code.startsWith('clearsky')) return ['晴', code.endsWith('_night') ? 'moon' : 'sun']
  if (code.startsWith('partlycloudy') || code.startsWith('fair'))
    return ['多云', code.endsWith('_night') ? 'evening' : 'partly']
  return ['预报', 'unknown']
}
function sky(kind = 'partly') {
  const sun =
    '<circle cx="58" cy="30" r="17" fill="#ffd68b"/><path d="M58 5V1m0 58v-5M82 30h5M29 30h5M75 13l4-4m-42 42 4-4m34 0 4 4M37 9l4 4" stroke="#ffce77" stroke-width="2.7"/>'
  const moon =
    '<path d="M70 40a19 19 0 0 1-21-30 20 20 0 1 0 21 30" fill="#c5d5ff"/><path d="M67 7v12m-6-6h12m3 7v7m-4-3h8" stroke="#dfedff" stroke-width="2"/>'
  const cloud =
    '<path d="M23 58a13 13 0 0 1 0-26 18 18 0 0 1 35 5 11 11 0 1 1 3 21z" fill="#c0e7ff" fill-opacity=".9" stroke="#e4f5ff" stroke-width="1.5"/><path d="M14 51q14 8 56-1l-4 6-4 2H23Z" fill="#83c8fe" opacity=".5"/>'
  const extras = {
    storm: 'M44 50l-6 11h8l-7 10',
    snow: 'M30 64v5m-3-2h6m18-3v5m-3-2h6m-12-2v3',
    rain: 'M33 63l-3 6m12-6-3 6m12-6-3 6',
    mist: 'M18 63h54m-48 6h38',
  }
  return (
    '<svg viewBox="0 0 90 74" class="wx-sky" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (['sun', 'partly'].includes(kind) ? sun : ['moon', 'evening'].includes(kind) ? moon : '') +
    (kind === 'sun' || kind === 'moon' ? '' : cloud) +
    (extras[kind]
      ? '<path d="' + extras[kind] + '" stroke="#9ddaff" stroke-width="2.8" fill="none"/>'
      : '') +
    '</svg>'
  )
}

const clock = (t) =>
  new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const stamp = (t) =>
  new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' ' + clock(t)
const validCoordinate = (n, k) =>
  Number.isFinite(n) && Math.abs(n) <= k && Number(n.toFixed(4)) === n
function location(value) {
  if (
    !native ||
    value?.consent !== consent ||
    !validCoordinate(value.lat, 90) ||
    !validCoordinate(value.lon, 180)
  )
    return null
  const city = cities.find((c) => c.lat === value.lat && c.lon === value.lon)
  return { lat: value.lat, lon: value.lon, name: city?.name || '自定地点' }
}
function chooseRows(rows, now) {
  const current = rows.findLastIndex((r) => r.t <= now)
  if (current < 0 || now - rows[current].t >= 3600000) return []
  return [0, 3, 6, 9, 12].map((offset) =>
    rows.find((r) => r.t === rows[current].t + offset * 3600000),
  )
}
function trend(rows) {
  if (!rows.every((row) => Number.isFinite(row?.temp))) return ''
  const values = rows.map((r) => r.temp)
  const high = Math.max(...values),
    low = Math.min(...values)
  const y = (temp) => Math.round(48 - (32 * (temp - low)) / Math.max(1, high - low))
  const point = (r, i) => 6 + i * 112 + ',' + y(r.temp)
  return (
    '<div class="wx-trend"><small>未来 12 小时 · 气温趋势</small><b>' +
    Math.round(low) +
    '° – ' +
    Math.round(high) +
    '°</b>' +
    '<svg viewBox="0 0 460 64" aria-hidden="true"><path d="M6 16H454 M6 48H454" stroke="#9dc6dd24" stroke-dasharray="3 4"/>' +
    '<polyline stroke="currentColor" fill="none" stroke-linejoin="round" stroke-width="2" points="' +
    rows.map(point).join(' ') +
    '"/>' +
    rows
      .map(
        (r, i) =>
          '<circle cx="' + (6 + i * 112) + '" cy="' + y(r.temp) + '" r="4" fill="currentColor"/>',
      )
      .join('') +
    '</svg></div>'
  )
}
function showForecast(forecast, now, selected) {
  const [present, ...upcoming] = chooseRows(forecast.rows, now)
  if (!present) return ''
  const current = upcoming.find((r) => r && r.t === selected) ?? present
  const [name, kind] = condition(current.code)
  const details = [
    current.humidity != null ? '湿度 ' + Math.round(current.humidity) + '%' : '',
    current.wind != null ? '风速 ' + current.wind.toFixed(1) + ' m/s' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const next = upcoming
    .map(
      (row, i) =>
        '<button type="button" ' +
        (row
          ? 'data-hour="' +
            row.t +
            '" aria-pressed="' +
            (current === row) +
            '" title="' +
            stamp(row.t) +
            ' · ' +
            condition(row.code)[0] +
            '"'
          : 'disabled') +
        '><small>' +
        (row ? clock(row.t) : '+' + (i + 1) * 3 + ' 小时') +
        '</small><b>' +
        (row ? Math.round(row.temp) + '°' : '—') +
        '</b></button>',
    )
    .join('')
  return (
    '<div class="wx-summary"><div><strong>' +
    Math.round(current.temp) +
    '°</strong><span>' +
    name +
    '</span><small>' +
    details +
    '</small></div>' +
    sky(kind) +
    '</div>' +
    trend([present, ...upcoming]) +
    '<div class="wx-hours">' +
    next +
    '</div>'
  )
}

export function createWeather({ node, icon, notify, store }) {
  let saved = location(store.get('weather')),
    candidate,
    selected,
    forecast,
    request,
    timer
  let active = false,
    visible = false,
    view = 'forecast',
    failed = false
  const host = document.createElement('div')
  host.className = 'wx'
  node.replaceChildren(host)
  const get = (selector) => host.querySelector(selector)
  const eligible = () => active && !document.hidden && !document.body.classList.contains('watching')
  function btn(id, content, tip, style = '') {
    return (
      '<button type="button" class="wx-' +
      style +
      '" data-weather="' +
      id +
      '" aria-label="' +
      tip +
      '" title="' +
      tip +
      '">' +
      content +
      '</button>'
    )
  }
  const heading = (name, end) => '<div class="wx-line"><b>' + where + name + '</b>' + end + '</div>'
  const back = btn('back', icon('x', 18), '返回天气', 'icon')
  function paint(...args) {
    return activity.measuring ? activity.measure('weather', paintNow, args) : paintNow(...args)
  }
  function paintNow() {
    const current = Date.now()
    clearTimeout(timer)
    if (view === 'cities') {
      host.innerHTML =
        heading('选择城市', back) +
        '<div class="wx-row"><input type="search" autocomplete="off" aria-label="搜索城市或拼音" placeholder="城市或拼音" maxlength="20">' +
        btn('coords', '坐标', '手动输入经纬度', 'plain') +
        '</div>' +
        '<div class="wx-city"></div>'
      const field = get('input')
      const filter = () => {
        const key = field.value.trim().toLowerCase().replace(/[\s']/g, '')
        get('.wx-city').innerHTML =
          cities
            .map((c, i) =>
              c.name.includes(key) || c.py.includes(key)
                ? btn('city-' + i, c.name, c.name, 'place')
                : '',
            )
            .join('') || '<small>未收录该城市，可填写坐标</small>'
      }
      field.oninput = filter
      field.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) get('.wx-city button')?.click()
      }
      filter()
      field.focus({ preventScroll: true })
      return
    }
    if (view === 'coords') {
      host.innerHTML =
        heading('输入十进制度数', back) +
        '<div class="wx-fields"><label>纬度<input name="lat" maxlength="12" placeholder="−90 至 90"></label><label>经度<input name="lon" maxlength="12" placeholder="−180 至 180"></label></div>' +
        '<small role="status">北纬、东经为正数，最多四位小数。</small>' +
        '<div class="wx-row">' +
        btn('cities', '返回城市', '返回城市', 'plain') +
        btn('continue', '下一步', '下一步', 'cta') +
        '</div>'
      get('input').focus({ preventScroll: true })
      return
    }
    if (view === 'consent') {
      host.innerHTML =
        heading(candidate.name + ' · 联网确认', back) +
        '<p>显示时按需更新，不定位。MET Norway 将在挪威记录 IP 和所选坐标（' +
        candidate.lat +
        '，' +
        candidate.lon +
        '）。请复制网址阅读条款。</p>' +
        '<input readonly aria-label="MET Norway 使用条款网址" value="' +
        terms +
        '">' +
        '<div class="wx-row">' +
        btn('cities', '重新选择', '重新选择城市', 'plain') +
        btn('allow', '已阅读并同意，启用', '已阅读并同意使用条款，启用天气', 'cta') +
        '</div>'
      return
    }
    if (view === 'about') {
      host.innerHTML =
        heading('数据与联网', back) +
        '<p>MET Norway · 预报已翻译、取整。时间按本机时区显示。点击可选中网址。</p>' +
        '<input aria-label="数据许可 CC BY 4.0" readonly value="' +
        licence +
        '">' +
        '<input aria-label="MET Norway 使用条款网址" readonly value="' +
        terms +
        '">' +
        '<div class="wx-row">' +
        btn('cities', '更换城市', '更换城市', 'plain') +
        btn('stop', '关闭联网', '撤销天气联网授权', 'danger') +
        '</div>'
      return
    }
    if (!saved) {
      host.innerHTML =
        heading('天气预报', '<small>' + (native ? '未启用' : '离线预览') + '</small>') +
        '<div class="wx-start">' +
        sky() +
        '<p>' +
        (native ? '选择城市后确认联网，无需定位。' : '在 Windows 桌面版中选择城市后启用。') +
        '</p></div>' +
        (native
          ? btn('cities', '选择城市', '选择城市', 'cta')
          : '<small class="wx-offline">当前页面不请求天气数据</small>')
      return
    }
    if (
      selected &&
      !chooseRows(forecast?.rows ?? [], current)
        .slice(1)
        .some((r) => r?.t === selected)
    )
      selected = null
    const content = forecast ? showForecast(forecast, current, selected) : ''
    const info = failed
      ? '连接失败'
      : forecast?.deprecated
        ? '接口将停用'
        : forecast?.reason === 'busy'
          ? '服务繁忙'
          : forecast?.reason
            ? '暂时离线'
            : ''
    const summary =
      content ||
      '<div class="wx-start">' +
        sky('cloud') +
        '<p role="status">' +
        (request ? '正在获取预报…' : failed ? '暂时无法获取预报' : info || '当前预报不可用') +
        '</p>' +
        (failed
          ? btn('retry', '重试', '重新读取天气', 'plain')
          : forecast
            ? '<small>下次检查 ' + stamp(forecast.next) + '</small>'
            : '') +
        '</div>'
    host.innerHTML =
      heading(
        saved.name + (selected ? ' · ' + clock(selected) : ' · 预报'),
        (selected ? btn('now', '现在', '返回当前时段', 'plain') : '') +
          btn('about', icon('sliders', 18), '天气设置与联网', 'icon'),
      ) +
      summary +
      '<div class="wx-line wx-credit">' +
      btn('about', 'MET Norway · CC BY 4.0', '数据许可与说明', 'credit') +
      '<small title="上次获取 · 本机时间">' +
      (content
        ? forecast.deprecated
          ? '接口将停用'
          : (info ? '缓存 ' : '') + stamp(forecast.saved)
        : '') +
      '</small></div>'
    if (eligible() && !request) {
      // Check local timestamps at each hour; only request after server expiry.
      const until = failed ? 300000 : Math.max(1500, (forecast?.next ?? current) - current)
      timer = setTimeout(() => refresh(), Math.min(until, 3600000 - (current % 3600000) + 100))
    }
  }

  async function refresh() {
    if (!eligible() || view !== 'forecast' || !saved || request) return
    if (forecast?.next > Date.now()) return paint()
    const controller = new AbortController()
    const target = saved
    request = controller
    paint()
    try {
      const token = await sessionKey()
      if (!eligible() || view !== 'forecast' || target !== saved || controller.signal.aborted)
        return
      if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw new Error()
      const response = await fetch('/api/weather', {
        method: 'POST',
        mode: 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(14000)]),
        headers: { 'Content-Type': 'application/json', 'X-Xiyu-Weather': token },
        body: JSON.stringify({ consent, lat: target.lat, lon: target.lon }),
      })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (!Array.isArray(data.rows) || !Number.isFinite(data.next)) throw new Error()
      if (target === saved && controller === request) {
        forecast = data
        failed = false
      }
    } catch {
      if (controller === request) failed = true
    } finally {
      if (request === controller) {
        request = null
        if (view === 'forecast') paint()
      }
    }
  }
  function change(place) {
    clearTimeout(timer)
    request?.abort()
    request = null
    forecast = null
    selected = null
    failed = false
    view = 'forecast'
    const value = place ? { consent, lat: place.lat, lon: place.lon } : null
    saved = location(value)
    const persisted = store.set('weather', value) !== false
    if (!persisted) saved = null
    paint()
    if (saved) void refresh()
    else notify(persisted ? '已关闭天气联网。' : '本次已停用天气，重启后请检查设置。')
  }
  host.onclick = (e) => {
    const field = e.target.closest('input[readonly]')
    if (field) return field.select()
    const hour = e.target.closest('[data-hour]')
    if (hour && native && active) {
      const value = Number(hour.dataset.hour)
      selected = selected === value ? null : value
      paint()
      get('[data-hour="' + value + '"]')?.focus({ preventScroll: true })
      return
    }
    const button = e.target.closest('[data-weather]')
    if (!button || !native || !active) return
    const id = button.dataset.weather
    if (id === 'now') {
      selected = null
      paint()
      get('[data-weather=about]')?.focus({ preventScroll: true })
      return
    }
    if (id === 'allow' && candidate) return change(candidate)
    if (id === 'stop') return change(null)
    if (id === 'retry') return refresh()
    if (id.startsWith('city-')) {
      candidate = cities[Number(id.slice(5))]
      if (!candidate) return
      view = 'consent'
    } else if (id === 'continue') {
      const [lat, lon] = [...host.querySelectorAll('input')].map((el) => {
        const value = el.value.trim().replace('−', '-')
        return /^[+-]?\d{1,3}(?:\.\d{1,4})?$/.test(value) ? Number(value) : NaN
      })
      if (!validCoordinate(lat, 90) || !validCoordinate(lon, 180)) {
        get('[role=status]').textContent = '请核对范围并保留最多四位小数。'
        return
      }
      candidate = { lat, lon, name: '自定地点' }
      view = 'consent'
    } else view = id === 'back' ? 'forecast' : id
    paint()
    if (view === 'forecast') void refresh()
  }
  function onVisibility() {
    const show = eligible()
    if (visible === show) return
    visible = show
    if (show) void refresh()
    else {
      clearTimeout(timer)
      request?.abort()
      request = null
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  const observer = new MutationObserver(onVisibility)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  paint()
  return {
    dispose() {
      active = false
      clearTimeout(timer)
      request?.abort()
      request = null
      observer.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    },
    releaseIdle() {
      if (!active && host.firstChild) host.replaceChildren()
    },
    setActive(value, preview = false) {
      if (preview && !active && !host.firstChild) paint()
      if (active === value) return
      active = value
      onVisibility()
      if (active && !host.firstChild) paint()
      if (!active) {
        view = 'forecast'
        candidate = null
        paint()
      }
    },
  }
}
