import { useEffect, useMemo, useRef, useState } from "react"
import pmvData from "../data/pmv_results.json"

// ─── psychrometrics (Tetens 식, 분석 스크립트와 동일) ───────────────────────
var P_ATM = 101.325
function psatKPa(T) { return 0.61078 * Math.exp((17.27 * T) / (T + 237.3)) }
function absHumidity(T, RH) {
  var rh = RH / 100
  var ps = psatKPa(T)
  return (0.622 * ps * rh) / (P_ATM - ps * rh)
}

// ─── chart layout ──────────────────────────────────────────────────────────
// 컨테이너 실측 너비에 맞춰 좌표계를 다시 계산한다 (원이 타원으로 찌그러지지 않도록
// width/height 비율과 무관하게 px/py 스케일을 동일하게 유지).
var H = 500
var PAD = { l: 54, r: 18, t: 16, b: 40 }
var T_MIN = 0, T_MAX = 40, X_MIN = 0, X_MAX = 0.025

function starPoints(cx, cy, rOuter, rInner) {
  var pts = []
  for (var i = 0; i < 10; i++) {
    var r = i % 2 === 0 ? rOuter : rInner
    var a = (Math.PI / 5) * i - Math.PI / 2
    pts.push((cx + r * Math.cos(a)).toFixed(1) + "," + (cy + r * Math.sin(a)).toFixed(1))
  }
  return pts.join(" ")
}

var T_GRID = (function () {
  var arr = []
  for (var t = T_MIN; t <= T_MAX + 1e-9; t += 0.5) arr.push(t)
  return arr
})()

var POINT_DEFS = [
  { key: "OA",      tKey: "T_OA",         xKey: "x_OA",        label: "OA",     color: "#ff7b72" },
  { key: "RA",      tKey: "T_RA",         xKey: "x_RA",        label: "RA",     color: "#58a6ff" },
  { key: "MA",      tKey: "T_MA",         xKey: "x_MA",        label: "MA",     color: "#bc8cff" },
  { key: "SA_real", tKey: "T_SA_current", xKey: "x_SA",        label: "SA 실제", color: "#f0883e" },
  { key: "SA_opt",  tKey: "T_SA_target",  xKey: "x_SA_target", label: "SA 최적", color: "#56d364" },
]

var DATES = Object.keys(pmvData).sort()
var DEFAULT_DATE = DATES.indexOf("2022-07-11") >= 0 ? "2022-07-11" : DATES[Math.floor(DATES.length / 2)]

// ─── component ─────────────────────────────────────────────────────────────
export default function PsychroChart(props) {
  var s = useState(Math.max(0, DATES.indexOf(DEFAULT_DATE)))
  var dateIdx = s[0], setDateIdx = s[1]
  var date = DATES[dateIdx]
  var rows = pmvData[date] || []

  // 컨테이너 실측 너비를 측정해 SVG 좌표계를 채워준다 (height는 고정 500px)
  var wrapRef = useRef(null)
  var ws = useState(900)
  var measuredW = ws[0], setMeasuredW = ws[1]
  useEffect(function () {
    var el = wrapRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    var ro = new ResizeObserver(function (entries) {
      var w = entries[0].contentRect.width
      if (w > 0) setMeasuredW(Math.round(w))
    })
    ro.observe(el)
    return function () { ro.disconnect() }
  }, [])

  var geo = useMemo(function () {
    var W = Math.max(280, measuredW)
    var plotW = W - PAD.l - PAD.r
    var plotH = H - PAD.t - PAD.b
    var px = function (t) { return PAD.l + ((t - T_MIN) / (T_MAX - T_MIN)) * plotW }
    var py = function (x) { return H - PAD.b - ((x - X_MIN) / (X_MAX - X_MIN)) * plotH }
    var curvePath = function (rh) {
      return "M " + T_GRID.map(function (t) {
        return px(t).toFixed(1) + "," + py(Math.min(absHumidity(t, rh), X_MAX * 1.4)).toFixed(1)
      }).join(" L ")
    }
    return {
      W: W, px: px, py: py,
      satPath: curvePath(100),
      rhLines: [20, 40, 60, 80].map(function (rh) { return { rh: rh, d: curvePath(rh) } }),
    }
  }, [measuredW])
  var W = geo.W, px = geo.px, py = geo.py, SAT_PATH = geo.satPath, RH_LINES = geo.rhLines

  var rep = useMemo(function () {
    if (!rows.length) return null
    var mean = function (key) { return rows.reduce(function (acc, r) { return acc + r[key] }, 0) / rows.length }
    var tAdpt = mean("T_ADPT")
    var get = {}
    POINT_DEFS.forEach(function (p) { get[p.key] = [mean(p.tKey), mean(p.xKey)] })
    get.ADPT = [tAdpt, absHumidity(tAdpt, 100)]
    return get
  }, [rows])

  var clippedShare = rows.length
    ? Math.round((rows.filter(function (r) { return r.clipped }).length / rows.length) * 100)
    : 0

  var onState = props.onState
  useEffect(function () {
    if (onState && rep) onState(rows, rep, date)
  }, [date])

  return (
    <div style={{ background: "#161b22", border: "1px solid #21262d", borderRadius: 8, padding: "1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
        <div style={{ fontSize: 9, letterSpacing: 2, color: "#484f58" }}>PSYCHROMETRIC CHART</div>
        <div style={{ fontSize: 11, color: "#8b949e" }}>{date} · {rows.length}개 시간대 · 클리핑 {clippedShare}%</div>
      </div>

      <div ref={wrapRef} style={{ width: "100%" }}>
      <svg width={W} height={H} viewBox={"0 0 " + W + " " + H} style={{ display: "block", width: "100%", height: H }}>
        <rect x={0} y={0} width={W} height={H} fill="#0d1117" rx={6} />

        {/* axis grid */}
        {[0, 10, 20, 30, 40].map(function (t) {
          return (
            <g key={"xt" + t}>
              <line x1={px(t)} y1={PAD.t} x2={px(t)} y2={H - PAD.b} stroke="#161b22" strokeWidth={1} />
              <text x={px(t)} y={H - PAD.b + 16} fontSize={10} fill="#484f58" textAnchor="middle">{t}°C</text>
            </g>
          )
        })}
        {[0, 0.005, 0.01, 0.015, 0.02, 0.025].map(function (x) {
          return (
            <g key={"yt" + x}>
              <line x1={PAD.l} y1={py(x)} x2={W - PAD.r} y2={py(x)} stroke="#161b22" strokeWidth={1} />
              <text x={PAD.l - 8} y={py(x) + 3} fontSize={9} fill="#484f58" textAnchor="end">{x.toFixed(3)}</text>
            </g>
          )
        })}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} fontSize={10} fill="#6e7681" textAnchor="middle">건구온도 T [°C]</text>
        <text x={14} y={(PAD.t + H - PAD.b) / 2} fontSize={10} fill="#6e7681" textAnchor="middle"
          transform={"rotate(-90 14 " + (PAD.t + H - PAD.b) / 2 + ")"}>절대습도 x [kg/kg DA]</text>

        {/* RH iso-lines */}
        {RH_LINES.map(function (l) {
          return <path key={l.rh} d={l.d} stroke="#30363d" strokeWidth={1} strokeDasharray="4 3" fill="none" />
        })}
        {RH_LINES.map(function (l) {
          var t = 36
          return (
            <text key={"lbl" + l.rh} x={px(t)} y={py(absHumidity(t, l.rh)) - 4}
              fontSize={9} fill="#58606b" textAnchor="end">{l.rh}%</text>
          )
        })}
        {/* saturation curve */}
        <path d={SAT_PATH} stroke="#e6edf3" strokeWidth={1.6} fill="none" />
        <text x={px(38)} y={py(absHumidity(38, 100)) - 4} fontSize={9} fill="#c9d1d9" textAnchor="end">RH 100% (포화)</text>

        {/* faded hourly scatter for the day */}
        {rep && POINT_DEFS.map(function (p) {
          return rows.map(function (r, i) {
            return (
              <circle key={p.key + i} cx={px(r[p.tKey])} cy={py(r[p.xKey])} r={2.4}
                fill={p.color} opacity={0.22} />
            )
          })
        })}

        {/* process lines (대표=일평균 상태) */}
        {rep && (
          <>
            <polyline
              points={[rep.OA, rep.MA, rep.RA].map(function (pt) { return px(pt[0]) + "," + py(pt[1]) }).join(" ")}
              stroke="#8b949e" strokeWidth={1.4} fill="none" />
            <polyline
              points={[rep.MA, rep.SA_real, rep.ADPT].map(function (pt) { return px(pt[0]) + "," + py(pt[1]) }).join(" ")}
              stroke="#f0883e" strokeWidth={1.8} fill="none" />
            <polyline
              points={[rep.MA, rep.SA_opt, rep.ADPT].map(function (pt) { return px(pt[0]) + "," + py(pt[1]) }).join(" ")}
              stroke="#56d364" strokeWidth={1.8} strokeDasharray="6 3" fill="none" />
          </>
        )}

        {/* representative points */}
        {rep && POINT_DEFS.map(function (p) {
          var pt = rep[p.key]
          return (
            <g key={"rep" + p.key}>
              <circle cx={px(pt[0])} cy={py(pt[1])} r={6} fill={p.color} stroke="#0d1117" strokeWidth={1.6} />
              <text x={px(pt[0]) + 9} y={py(pt[1]) - 8} fontSize={11} fontWeight="bold" fill={p.color}>{p.label}</text>
            </g>
          )
        })}
        {rep && (
          <g>
            <polygon points={starPoints(px(rep.ADPT[0]), py(rep.ADPT[1]), 8, 3.4)}
              fill="#39c5cf" stroke="#0d1117" strokeWidth={1.4} />
            <text x={px(rep.ADPT[0]) + 11} y={py(rep.ADPT[1]) + 15} fontSize={11} fontWeight="bold" fill="#39c5cf">ADPT</text>
          </g>
        )}
      </svg>
      </div>

      {/* date slider */}
      <div style={{ marginTop: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#484f58", marginBottom: 4 }}>
          <span>2022-06-01</span>
          <span style={{ color: "#58a6ff", fontSize: 12, fontWeight: 500 }}>{date}</span>
          <span>2022-08-31</span>
        </div>
        <input type="range" min={0} max={DATES.length - 1} step={1} value={dateIdx}
          onChange={function (e) { setDateIdx(+e.target.value) }}
          style={{ width: "100%" }} />
      </div>

      {/* legend */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem 1rem", marginTop: 10, fontSize: 10, color: "#8b949e" }}>
        {POINT_DEFS.concat([{ key: "ADPT", label: "ADPT (냉수 공급온도)", color: "#39c5cf" }]).map(function (p) {
          return (
            <span key={p.key} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, background: p.color, display: "inline-block" }} />
              {p.label}
            </span>
          )
        })}
        <span style={{ color: "#6e7681" }}>━ 혼합(OA-MA-RA) · <span style={{ color: "#f0883e" }}>━</span> 냉각코일 실제 · <span style={{ color: "#56d364" }}>┄</span> 냉각코일 최적</span>
      </div>
    </div>
  )
}
