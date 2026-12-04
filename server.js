// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-brown; icon-glyph: sf:wand.and.stars;
// Погода в Лиманке (Одесса) — новогодний виджет для Scriptable
// Размер: средний или маленький

const LAT = 46.40, LON = 30.66
const PLACE = "Лиманка, Одесса"
const REFRESH_MIN = 15

const API = "https://api.open-meteo.com/v1/forecast?latitude=" + LAT + "&longitude=" + LON +
  "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day" +
  "&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4&wind_speed_unit=ms"

const fm = FileManager.local()
const cachePath = fm.joinPath(fm.documentsDirectory(), "limanka-weather.json")

async function getWeather() {
  try {
    const req = new Request(API)
    req.timeoutInterval = 12
    const data = await req.loadJSON()
    if (!data || !data.current) throw new Error("bad data")
    data.savedAt = Date.now()
    fm.writeString(cachePath, JSON.stringify(data))
    return data
  } catch (e) {
    if (fm.fileExists(cachePath)) {
      const d = JSON.parse(fm.readString(cachePath))
      d.offline = true
      return d
    }
    return null
  }
}

// ---------- Коды погоды ----------
function wx(code, day) {
  const t = {
    0: ["Ясно", "sun.max.fill", "moon.stars.fill"],
    1: ["Почти ясно", "sun.max.fill", "moon.stars.fill"],
    2: ["Переменная облачность", "cloud.sun.fill", "cloud.moon.fill"],
    3: ["Пасмурно", "cloud.fill"],
    45: ["Туман", "cloud.fog.fill"], 48: ["Туман, изморозь", "cloud.fog.fill"],
    51: ["Слабая морось", "cloud.drizzle.fill"], 53: ["Морось", "cloud.drizzle.fill"], 55: ["Сильная морось", "cloud.drizzle.fill"],
    56: ["Ледяная морось", "cloud.sleet.fill"], 57: ["Ледяная морось", "cloud.sleet.fill"],
    61: ["Небольшой дождь", "cloud.rain.fill"], 63: ["Дождь", "cloud.rain.fill"], 65: ["Сильный дождь", "cloud.heavyrain.fill"],
    66: ["Ледяной дождь", "cloud.sleet.fill"], 67: ["Ледяной дождь", "cloud.sleet.fill"],
    71: ["Небольшой снег", "cloud.snow.fill"], 73: ["Снег", "cloud.snow.fill"], 75: ["Сильный снег", "snowflake"],
    77: ["Снежная крупа", "cloud.hail.fill"],
    80: ["Ливень", "cloud.heavyrain.fill"], 81: ["Ливень", "cloud.heavyrain.fill"], 82: ["Сильный ливень", "cloud.heavyrain.fill"],
    85: ["Снегопад", "cloud.snow.fill"], 86: ["Сильный снегопад", "snowflake"],
    95: ["Гроза", "cloud.bolt.rain.fill"], 96: ["Гроза с градом", "cloud.bolt.rain.fill"], 99: ["Гроза с градом", "cloud.bolt.rain.fill"]
  }[code] || ["—", "cloud.fill"]
  const sym = (!day && t[2]) ? t[2] : t[1]
  const tint = sym.indexOf("sun") === 0 ? "#FFD36B" : sym.indexOf("moon") === 0 ? "#F4E7B8" : "#FFFFFF"
  return { text: t[0], sym: sym, tint: tint }
}

function symImg(name, size) {
  let s = SFSymbol.named(name)
  if (!s || !s.image) s = SFSymbol.named("cloud.fill")
  s.applyFont(Font.systemFont(size))
  return s.image
}

// ---------- Фон: небо, объёмный снег, снежная шапка, гирлянда ----------
const rnd = (a, b) => a + Math.random() * (b - a)
const hex2 = n => ("0" + Math.round(n).toString(16)).slice(-2)
function mix(c1, c2, t) {
  const a = [1, 3, 5].map(i => parseInt(c1.substr(i, 2), 16))
  const b = [1, 3, 5].map(i => parseInt(c2.substr(i, 2), 16))
  return "#" + a.map((v, i) => hex2(v + (b[i] - v) * t)).join("")
}

function drawBackground(W, H, isDay) {
  const dc = new DrawContext()
  dc.size = new Size(W, H)
  dc.opaque = true
  dc.respectScreenScale = true

  // небо
  const top = isDay ? "#3B5BA8" : "#1E3170", mid = isDay ? "#26407F" : "#142254", bot = "#0A1233"
  for (let y = 0; y < H; y += 2) {
    const t = y / H
    dc.setFillColor(new Color(t < 0.5 ? mix(top, mid, t * 2) : mix(mid, bot, (t - 0.5) * 2)))
    dc.fillRect(new Rect(0, y, W, 2))
  }

  // сугробы внизу
  function hill(base, amp, alpha, ph) {
    const p = new Path()
    p.move(new Point(0, H))
    for (let x = 0; x <= W; x += 4) p.addLine(new Point(x, base + amp * Math.sin(x / W * Math.PI * 2 + ph)))
    p.addLine(new Point(W, H))
    p.closeSubpath()
    dc.addPath(p)
    dc.setFillColor(new Color("#DCE6FF", alpha))
    dc.fillPath()
  }
  hill(H * 0.80, 8, 0.08, 1)
  hill(H * 0.89, 6, 0.13, 2.5)

  // снег в три слоя глубины
  function dot(x, y, r, a) {
    dc.setFillColor(new Color("#FFFFFF", a))
    dc.fillEllipse(new Rect(x - r, y - r, r * 2, r * 2))
  }
  function soft(x, y, r, a) { // крупная «размытая» снежинка близко к камере
    for (let i = 5; i >= 1; i--) dot(x, y, r * (0.45 + i * 0.22), a * 0.2)
    dot(x, y, r * 0.45, a)
  }
  function crystal(x, y, r, a) { // шестилучевая снежинка
    const p = new Path()
    for (let k = 0; k < 6; k++) {
      const ang = k * Math.PI / 3
      p.move(new Point(x, y))
      p.addLine(new Point(x + r * Math.cos(ang), y + r * Math.sin(ang)))
      const bx = x + r * 0.6 * Math.cos(ang), by = y + r * 0.6 * Math.sin(ang)
      for (const s of [-1, 1]) {
        const b = ang + s * 0.6
        p.move(new Point(bx, by))
        p.addLine(new Point(bx + r * 0.32 * Math.cos(b), by + r * 0.32 * Math.sin(b)))
      }
    }
    dc.addPath(p)
    dc.setStrokeColor(new Color("#FFFFFF", a))
    dc.setLineWidth(1.1)
    dc.strokePath()
  }
  const k = (W * H) / (360 * 170)
  for (let i = 0; i < 90 * k; i++) dot(rnd(0, W), rnd(0, H), rnd(0.5, 1.1), rnd(0.25, 0.5))   // дальний
  for (let i = 0; i < 30 * k; i++) dot(rnd(0, W), rnd(0, H), rnd(1.4, 2.2), rnd(0.6, 0.85))  // средний
  for (let i = 0; i < 4 * k; i++) crystal(rnd(0, W), rnd(H * 0.25, H), rnd(4, 7), rnd(0.45, 0.7))
  for (let i = 0; i < 7 * k; i++) soft(rnd(0, W), rnd(H * 0.2, H), rnd(4, 8), rnd(0.3, 0.55)) // ближний

  // снежная шапка сверху
  const capBase = 11
  const drips = [0.1, 0.27, 0.46, 0.63, 0.81, 0.95].map(f => [W * f + rnd(-8, 8), rnd(3, 8)])
  const edge = x => capBase + 2.2 * Math.sin(x / 17) + 1.5 * Math.sin(x / 7 + 1) +
    drips.reduce((s, d) => s + d[1] * Math.exp(-Math.pow((x - d[0]) / 4.5, 2)), 0)
  function capPath(dy) {
    const p = new Path()
    p.move(new Point(0, 0))
    p.addLine(new Point(W, 0))
    for (let x = W; x >= 0; x -= 2) p.addLine(new Point(x, edge(x) + dy))
    p.closeSubpath()
    return p
  }
  dc.addPath(capPath(3)); dc.setFillColor(new Color("#050A26", 0.35)); dc.fillPath() // тень
  dc.addPath(capPath(0)); dc.setFillColor(new Color("#BFCDF3")); dc.fillPath()       // голубой край
  dc.addPath(capPath(-2.5)); dc.setFillColor(new Color("#FFFFFF")); dc.fillPath()    // снег

  // гирлянда
  const gy = capBase + 5, span = W / 4
  const wy = x => gy + 5 * Math.sin(Math.PI * ((x % span) / span))
  const wp = new Path()
  wp.move(new Point(0, wy(0)))
  for (let x = 2; x <= W; x += 2) wp.addLine(new Point(x, wy(x)))
  dc.addPath(wp)
  dc.setStrokeColor(new Color("#2E3B2C"))
  dc.setLineWidth(1.2)
  dc.strokePath()
  const cols = ["#FF5D6C", "#FFD36B", "#6BD6FF", "#7DFF9A", "#FF9DE2"]
  const nb = Math.round(W / 28)
  for (let i = 0; i < nb; i++) {
    const x = (i + 0.5) * W / nb, y = wy(x) + 4, c = cols[i % cols.length]
    for (const g of [[8, 0.1], [5.5, 0.2], [4, 0.35]]) {
      dc.setFillColor(new Color(c, g[1]))
      dc.fillEllipse(new Rect(x - g[0], y - g[0], g[0] * 2, g[0] * 2))
    }
    dc.setFillColor(new Color(c)); dc.fillEllipse(new Rect(x - 2.4, y - 3.2, 4.8, 6.4))
    dc.setFillColor(new Color("#FFFFFF", 0.7)); dc.fillEllipse(new Rect(x - 1.2, y - 2.4, 1.4, 1.8))
    dc.setFillColor(new Color("#2E3B2C")); dc.fillRect(new Rect(x - 1.3, y - 4.8, 2.6, 1.8))
  }
  return dc.getImage()
}

// ---------- Помощники ----------
const WHITE = Color.white(), SOFT = new Color("#C9D3F5"), GOLD = new Color("#FFD36B")
function txt(stack, s, font, color, shadow) {
  const t = stack.addText(s)
  t.font = font
  t.textColor = color
  t.lineLimit = 1
  t.minimumScaleFactor = 0.6
  if (shadow) {
    t.shadowColor = new Color("#000022", 0.5)
    t.shadowRadius = 4
    t.shadowOffset = new Point(0, 1)
  }
  return t
}
function icon(stack, name, size, tint) {
  const im = stack.addImage(symImg(name, size))
  im.imageSize = new Size(size, size)
  im.tintColor = new Color(tint)
  return im
}
function centered(parent) {
  const s = parent.addStack()
  s.layoutHorizontally()
  s.addSpacer()
  return s
}
const sign = n => { const r = Math.round(n); return (r > 0 ? "+" : "") + r }
const pad = n => ("0" + n).slice(-2)
const hhmm = d => pad(d.getHours()) + ":" + pad(d.getMinutes())
const DN = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]
function dayName(s, i) {
  if (i === 1) return "Завтра"
  const p = s.split("-").map(Number)
  return DN[new Date(p[0], p[1] - 1, p[2]).getDay()]
}
function newYearText(short) {
  const n = new Date()
  if (n.getMonth() === 0 && n.getDate() <= 7) return "🎉 С Новым годом!"
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate())
  const days = Math.round((new Date(n.getFullYear() + 1, 0, 1) - today) / 864e5)
  return short ? "🎄 " + days + " дн. до НГ" : "🎄 До Нового года: " + days + " дн."
}

// ---------- Виджет ----------
async function build() {
  const fam = config.widgetFamily || "medium"
  const small = fam === "small"
  const sizes = { small: [170, 170], medium: [360, 170], large: [360, 376] }
  const WH = sizes[fam] || sizes.medium
  const data = await getWeather()
  const isDay = data ? data.current.is_day === 1 : false

  const w = new ListWidget()
  w.backgroundImage = drawBackground(WH[0], WH[1], isDay)
  w.setPadding(32, 16, 10, 16)
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MIN * 60000)

  if (!data) {
    txt(w, PLACE, Font.semiboldSystemFont(13), SOFT)
    w.addSpacer(6)
    txt(w, "Нет интернета", Font.boldSystemFont(18), WHITE)
    txt(w, "Погода появится, когда будет связь", Font.systemFont(11), SOFT)
    w.addSpacer()
    txt(w, newYearText(small), Font.semiboldSystemFont(11), GOLD)
    return w
  }

  const c = data.current, d = data.daily, now = wx(c.weather_code, isDay)

  if (small) {
    txt(w, "Лиманка", Font.semiboldSystemFont(12), SOFT)
    const r = w.addStack()
    r.centerAlignContent()
    txt(r, sign(c.temperature_2m) + "°", Font.heavyRoundedSystemFont(36), WHITE, true)
    r.addSpacer()
    icon(r, now.sym, 30, now.tint)
    txt(w, now.text, Font.semiboldSystemFont(13), WHITE)
    txt(w, "Ощущ. " + sign(c.apparent_temperature) + "° · " + Math.round(c.wind_speed_10m) + " м/с", Font.mediumSystemFont(11), SOFT)
    w.addSpacer()
    txt(w, newYearText(true), Font.semiboldSystemFont(11), GOLD)
    return w
  }

  const row = w.addStack()
  row.layoutHorizontally()
  row.topAlignContent()

  const L = row.addStack()
  L.layoutVertically()
  txt(L, "📍 " + PLACE, Font.semiboldSystemFont(12), SOFT)
  txt(L, sign(c.temperature_2m) + "°", Font.heavyRoundedSystemFont(44), WHITE, true)
  txt(L, now.text, Font.semiboldSystemFont(14), WHITE)
  txt(L, "Ощущ. " + sign(c.apparent_temperature) + "° · " + Math.round(c.wind_speed_10m) + " м/с · " +
    Math.round(c.relative_humidity_2m) + "%", Font.mediumSystemFont(11), SOFT)

  row.addSpacer()

  const R = row.addStack()
  R.layoutVertically()
  const ir = centered(R)
  icon(ir, now.sym, 40, now.tint)
  ir.addSpacer(6)
  R.addSpacer(6)
  const days = R.addStack()
  days.layoutHorizontally()
  days.spacing = 6
  for (let i = 1; i <= 3; i++) {
    const k = wx(d.weather_code[i], true)
    const col = days.addStack()
    col.layoutVertically()
    col.size = new Size(44, 0)
    let s = centered(col); txt(s, dayName(d.time[i], i), Font.mediumSystemFont(10), SOFT); s.addSpacer()
    col.addSpacer(2)
    s = centered(col); icon(s, k.sym, 18, k.tint); s.addSpacer()
    col.addSpacer(2)
    s = centered(col); txt(s, sign(d.temperature_2m_max[i]) + "°/" + sign(d.temperature_2m_min[i]) + "°", Font.semiboldSystemFont(10), WHITE); s.addSpacer()
  }

  w.addSpacer()
  const b = w.addStack()
  b.centerAlignContent()
  txt(b, newYearText(false), Font.semiboldSystemFont(11), GOLD)
  b.addSpacer()
  txt(b, (data.offline ? "офлайн · " : "") + hhmm(new Date(data.savedAt || Date.now())), Font.systemFont(10), SOFT)
  return w
}

const widget = await build()
if (config.runsInWidget) {
  Script.setWidget(widget)
} else {
  await widget.presentMedium()
}
Script.complete()