// PMV(-3~+3) 게이지, 최적 SA 설정온도, 냉각코일 클리핑 여부를 보여주는 패널
// PsychroChart에서 선택한 날짜의 시간별 레코드(rows)를 그대로 받아 사용한다.

var PMV_MIN = -3, PMV_MAX = 3
var GAUGE_W = 100 // percent

var ZONES = [
  { from: -3,   to: -2,   color: "#1f6feb" },   // 매우 추움
  { from: -2,   to: -1,   color: "#58a6ff" },   // 추움
  { from: -1,   to: -0.5, color: "#56d364" },   // 약간 서늘 (쾌적권)
  { from: -0.5, to: 0.5,  color: "#3fb950" },   // 쾌적
  { from: 0.5,  to: 1,    color: "#56d364" },   // 약간 따뜻 (쾌적권)
  { from: 1,    to: 2,    color: "#e3b341" },   // 따뜻
  { from: 2,    to: 3,    color: "#ff7b72" },   // 더움
]

function pct(v) { return ((v - PMV_MIN) / (PMV_MAX - PMV_MIN)) * GAUGE_W }

function pmvLabel(v) {
  if (v <= -2) return "매우 추움"
  if (v <= -1) return "추움"
  if (v <= -0.5) return "약간 서늘함"
  if (v < 0.5) return "쾌적"
  if (v < 1) return "약간 따뜻함"
  if (v < 2) return "따뜻함"
  return "더움"
}

function pmvColor(v) {
  var abs = Math.abs(v)
  if (abs <= 0.5) return "#3fb950"
  if (abs <= 1) return "#56d364"
  if (abs <= 2) return "#e3b341"
  return "#ff7b72"
}

function Gauge(props) {
  var v = Math.max(PMV_MIN, Math.min(PMV_MAX, props.value))
  return (
    <div>
      <div style={{ position: "relative", height: 14, borderRadius: 7, overflow: "hidden", background: "#0d1117", border: "1px solid #21262d" }}>
        {ZONES.map(function (z, i) {
          return (
            <div key={i} style={{
              position: "absolute", left: pct(z.from) + "%", width: (pct(z.to) - pct(z.from)) + "%",
              top: 0, bottom: 0, background: z.color, opacity: 0.55,
            }} />
          )
        })}
        {/* 0 기준선 */}
        <div style={{ position: "absolute", left: pct(0) + "%", top: 0, bottom: 0, width: 1.5, background: "#c9d1d9", opacity: 0.6 }} />
        {/* 현재값 마커 */}
        <div style={{
          position: "absolute", left: "calc(" + pct(v) + "% - 5px)", top: -3, width: 10, height: 20,
          borderRadius: 3, background: props.color, border: "2px solid #0d1117", boxShadow: "0 0 6px " + props.color,
        }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: "#484f58", marginTop: 3 }}>
        <span>−3 (추움)</span>
        <span>0</span>
        <span>+3 (더움)</span>
      </div>
    </div>
  )
}

export default function PMVPanel(props) {
  var rows = props.rows || []
  var date = props.date

  if (!rows.length) {
    return (
      <div style={{ background: "#161b22", border: "1px solid #21262d", borderRadius: 8, padding: "1rem" }}>
        <div style={{ fontSize: 9, letterSpacing: 2, color: "#484f58" }}>PMV 모니터</div>
        <div style={{ color: "#484f58", fontSize: 12, marginTop: 8 }}>선택한 날짜의 데이터가 없습니다.</div>
      </div>
    )
  }

  var last = rows[rows.length - 1]
  var mean = function (key) { return rows.reduce(function (s, r) { return s + r[key] }, 0) / rows.length }

  var pmvNow = last.PMV_before
  var pmvOpt = last.PMV_after_opt
  var clippedHours = rows.filter(function (r) { return r.clipped }).length
  var isClippedNow = !!last.clipped

  var nowColor = pmvColor(pmvNow)
  var optColor = pmvColor(pmvOpt)

  var dT = last.T_SA_target - last.T_SA_current

  return (
    <div style={{ background: "#161b22", border: "1px solid #21262d", borderRadius: 8, padding: "1rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 9, letterSpacing: 2, color: "#484f58" }}>PMV 모니터</div>
        <div style={{ fontSize: 11, color: "#8b949e" }}>{date} {last.time}</div>
      </div>

      {/* 현재 PMV 게이지 */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
          <span style={{ fontSize: 11, color: "#8b949e" }}>현재 PMV (최적화 전)</span>
          <span style={{ fontSize: 22, fontWeight: 700, color: nowColor, fontFamily: "'Courier New', Courier, monospace" }}>
            {pmvNow >= 0 ? "+" : ""}{pmvNow.toFixed(2)}
          </span>
        </div>
        <Gauge value={pmvNow} color={nowColor} />
        <div style={{ fontSize: 11, color: nowColor, marginTop: 4 }}>{pmvLabel(pmvNow)}</div>
      </div>

      {/* 최적화 후 예상 PMV */}
      <div style={{ borderTop: "1px solid #21262d", paddingTop: "0.8rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
          <span style={{ fontSize: 11, color: "#8b949e" }}>최적화 적용 시 예상 PMV</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: optColor, fontFamily: "'Courier New', Courier, monospace" }}>
            {pmvOpt >= 0 ? "+" : ""}{pmvOpt.toFixed(2)}
          </span>
        </div>
        <Gauge value={pmvOpt} color={optColor} />
      </div>

      {/* 최적 SA 설정온도 */}
      <div style={{ borderTop: "1px solid #21262d", paddingTop: "0.8rem", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
        <div>
          <div style={{ fontSize: 10, color: "#484f58" }}>현재 SA 설정온도</div>
          <div style={{ fontSize: 18, color: "#c9d1d9", fontFamily: "'Courier New', Courier, monospace" }}>{last.T_SA_current.toFixed(1)}°C</div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: "#484f58" }}>최적 SA 설정온도</div>
          <div style={{ fontSize: 18, color: "#56d364", fontWeight: 700, fontFamily: "'Courier New', Courier, monospace" }}>{last.T_SA_target.toFixed(1)}°C</div>
        </div>
        <div style={{ gridColumn: "1 / -1", fontSize: 11, color: dT < 0 ? "#58a6ff" : "#e3b341" }}>
          권장 조정: {dT >= 0 ? "+" : ""}{dT.toFixed(1)}°C ({dT < 0 ? "더 낮게 (냉각 강화)" : "더 높게 (냉각 완화)"})
        </div>
      </div>

      {/* 클리핑 경고 */}
      <div style={{
        borderTop: "1px solid #21262d", paddingTop: "0.8rem",
        display: "flex", alignItems: "center", gap: "0.6rem",
        padding: "0.6rem 0.8rem", borderRadius: 6,
        background: isClippedNow ? "rgba(255,123,114,0.12)" : "rgba(63,185,80,0.10)",
        border: "1px solid " + (isClippedNow ? "#ff7b72" : "#3fb950"),
      }}>
        <span style={{ fontSize: 18 }}>{isClippedNow ? "⚠" : "✓"}</span>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: isClippedNow ? "#ff7b72" : "#3fb950" }}>
            {isClippedNow ? "냉각코일 한계 도달" : "냉각코일 여유 있음"}
          </div>
          <div style={{ fontSize: 10, color: "#8b949e", marginTop: 2 }}>
            {isClippedNow
              ? "최적 SA 온도가 ADPT(이슬점) 한계에 의해 클리핑되어 목표 PMV에 완전히 도달하지 못할 수 있습니다."
              : "최적 SA 온도가 냉각코일 한계 내에서 목표 PMV를 달성합니다."}
            {" "}({date} 중 {clippedHours}/{rows.length}시간 클리핑, 평균 PMV {mean("PMV_after_opt") >= 0 ? "+" : ""}{mean("PMV_after_opt").toFixed(2)})
          </div>
        </div>
      </div>
    </div>
  )
}
