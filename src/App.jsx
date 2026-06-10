import { useState, useEffect, useRef } from "react"
import * as THREE from "three"
import PsychroChart from "./components/PsychroChart"
import PMVPanel from "./components/PMVPanel"
import ontologySummary from "./data/ontology_core.txt?raw"
import OntologyGraph from "./components/OntologyGraph"
import DemoPage from "./components/DemoPage"

// ─── utils ─────────────────────────────────────────────────────────────────
var lerp  = function(a, b, t) { return a + (b - a) * t }
var clamp = function(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }
var rnd   = function(v, d) { d = d === undefined ? 1 : d; return Math.round(v * Math.pow(10,d)) / Math.pow(10,d) }

function tCss(T) {
  var h = Math.round(lerp(220, 0, clamp((T - 6) / 32, 0, 1)))
  return "hsl(" + h + ",80%,62%)"
}

function cascade(tSet, roomT) {
  var err     = roomT - tSet
  var vavOpen = clamp(60 + err * 18, 28, 100)
  var fanSpd  = clamp(25 + (vavOpen - 28) * 0.82, 22, 88)
  var saTSet  = clamp(14.8 - (vavOpen - 60) * 0.045, 12, 15)
  var chwV    = clamp(30 + (fanSpd - 22) * 1.0, 18, 100)
  var chwHz   = clamp(38 + chwV * 0.52, 38, 92)
  var kW      = (chwV / 100) * 3.5
  var cop     = clamp(3.9 - kW * 0.1, 2.9, 3.9)
  var cwHz    = clamp(52 + chwV * 0.42, 52, 98)
  var ctHz    = clamp(58 + chwV * 0.38, 58, 100)
  return { vavOpen, fanSpd, saTSet, chwV, chwHz, kW, cop, cwHz, ctHz }
}

// ─── 3D helpers ────────────────────────────────────────────────────────────
function samplePt(pts, t) {
  var n = pts.length - 1
  var s = clamp(t * n, 0, n - 1e-4)
  var i = Math.floor(s), f = s - i
  var a = pts[i], b = pts[Math.min(i+1, n)]
  return [lerp(a[0],b[0],f), lerp(a[1],b[1],f), lerp(a[2],b[2],f)]
}
function mkFlow(wpts, n, hex) {
  var arr = new Float32Array(n*3), prog = new Float32Array(n)
  for (var i = 0; i < n; i++) {
    prog[i] = i / n
    var p = samplePt(wpts, prog[i])
    arr[i*3]=p[0]; arr[i*3+1]=p[1]; arr[i*3+2]=p[2]
  }
  var geo = new THREE.BufferGeometry()
  var attr = new THREE.BufferAttribute(arr, 3)
  geo.setAttribute("position", attr)
  var mat = new THREE.PointsMaterial({ color: hex, size: 0.14, sizeAttenuation: true })
  return { pts: new THREE.Points(geo, mat), prog, attr, wpts, mat }
}
function tickFlow(f, spd) {
  for (var i = 0; i < f.prog.length; i++) {
    f.prog[i] = (f.prog[i] + spd) % 1
    var p = samplePt(f.wpts, f.prog[i])
    f.attr.setXYZ(i, p[0], p[1], p[2])
  }
  f.attr.needsUpdate = true
}
function mkBox(w,h,d,col,emCol,emInt) {
  return new THREE.Mesh(new THREE.BoxGeometry(w,h,d),
    new THREE.MeshLambertMaterial({color:col||0x333333, emissive:emCol||0, emissiveIntensity:emInt||0}))
}
function mkCyl(r,h,col,segs) {
  return new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,segs||12),
    new THREE.MeshLambertMaterial({color:col||0x333333}))
}
function mkTube(sx,sy,sz,ex,ey,ez,r,col,op) {
  var a = new THREE.Vector3(sx,sy,sz), b = new THREE.Vector3(ex,ey,ez)
  var d = b.clone().sub(a), L = d.length()
  if (L < 0.01) return null
  var mesh = new THREE.Mesh(new THREE.CylinderGeometry(r,r,L,8),
    new THREE.MeshLambertMaterial({color:col||0x333333, transparent:true, opacity:op||0.65}))
  mesh.position.copy(a.clone().lerp(b, 0.5))
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0), d.normalize())
  return mesh
}

var LABELS = [
  {text:"Cooling Tower",       pos:[-6.5,4.9,-2],   accent:"#22aacc"},
  {text:"Chiller",             pos:[-5.5,2.7,0.4],  accent:"#4488ff"},
  {text:"CHW Pump",            pos:[-3,1.8,1.2],    accent:"#2a9966"},
  {text:"CW Pump",             pos:[-3,1.8,-1.0],   accent:"#2a9966"},
  {text:"AHU",                 pos:[0,3.6,0],       accent:"#aabbcc"},
  {text:"Cooling Coil",        pos:[-0.85,3.6,-1.4],accent:"#2266bb"},
  {text:"Supply Fan",          pos:[0.7,3.6,-1.4],  accent:"#5566aa"},
  {text:"VAV #1",              pos:[4.0,4.4,2.6],   accent:"#79c0ff"},
  {text:"VAV #2",              pos:[4.8,4.4,0],     accent:"#79c0ff"},
  {text:"VAV #3",              pos:[4.0,4.4,-2.6],  accent:"#79c0ff"},
  {text:"Room 3 / Studio",     pos:[8.6,3.8,2.6],   accent:"#56d364"},
  {text:"Room 1 / Monitoring", pos:[8.6,3.8,0],     accent:"#56d364"},
  {text:"Room 2 / Office",     pos:[8.6,3.8,-2.6],  accent:"#56d364"},
  {text:"OA Intake",           pos:[-2.8,3.2,-1.6], accent:"#6699cc"},
]

// ─── shared live-data ─────────────────────────────────────────────────────
function useLiveData(tSet) {
  var init = {
    rooms:[
      {id:1,name:"Room 1",sub:"Monitoring",temp:23.2,hum:55,co2:465,setT:23,hist:Array(20).fill(23.2)},
      {id:2,name:"Room 2",sub:"Office",    temp:23.8,hum:62,co2:508,setT:23,hist:Array(20).fill(23.8)},
      {id:3,name:"Room 3",sub:"Studio",    temp:24.5,hum:65,co2:524,setT:tSet,hist:Array(20).fill(24.5)},
    ],
    sys:{kW:2.1,cop:3.5,fan:52,chwV:60}
  }
  var s = useState(init); var data=s[0]; var setData=s[1]
  useEffect(function() {
    var iv = setInterval(function() {
      setData(function(prev) {
        var rooms = prev.rooms.map(function(r) {
          var tgt = (r.id === 3) ? tSet : r.setT
          var nt = clamp(r.temp + (tgt-r.temp)*0.04 + (Math.random()-0.5)*0.12, 20, 30)
          nt = Math.round(nt*10)/10
          return { ...r, temp:nt, setT:tgt,
            hum:  Math.round(clamp(r.hum  + (Math.random()-0.5)*0.5, 30, 85)),
            co2:  Math.round(clamp(r.co2  + (Math.random()-0.5)*4,  350,800)),
            hist: [...r.hist.slice(-19), nt] }
        })
        var c = cascade(tSet, rooms[2].temp)
        return { rooms, sys:{kW:rnd(c.kW,2), cop:rnd(c.cop), fan:rnd(c.fanSpd,0), chwV:rnd(c.chwV,0)} }
      })
    }, 1500)
    return function() { clearInterval(iv) }
  }, [tSet])
  return data
}

// ─── UI atoms ─────────────────────────────────────────────────────────────
function Sparkline(props) {
  var data=props.data, color=props.color, w=props.w||100, h=props.h||32
  if (!data || data.length < 2) return null
  var mn=Math.min.apply(null,data), mx=Math.max.apply(null,data), rng=mx-mn||0.1
  var pts = data.map(function(v,i) {
    return (i/(data.length-1))*w + "," + (h - ((v-mn)/rng)*(h-4) + 2)
  }).join(" ")
  return (
    <svg width={w} height={h}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round"/>
    </svg>
  )
}

function MiniBar(props) {
  var data=props.data, labels=props.labels, color=props.color, h=56
  var mx=Math.max.apply(null,data)||1
  return (
    <div style={{display:"flex",alignItems:"flex-end",gap:2,height:h+18}}>
      {data.map(function(v,i) {
        return (
          <div key={i} style={{display:"flex",flexDirection:"column",alignItems:"center",flex:1}}>
            <div style={{width:"100%",background:color+"99",height:Math.round((v/mx)*h)}} />
            <div style={{fontSize:7,color:"#484f58",marginTop:2}}>{labels[i]}</div>
          </div>
        )
      })}
    </div>
  )
}

var NAV_TABS = ["현황 대시보드","최적 제어","3D 시뮬레이터","My Page","시연"]

function NavBar(props) {
  return (
    <div style={{height:48,background:"#010409",borderBottom:"1px solid #21262d",display:"flex",alignItems:"center",padding:"0 1.5rem",gap:0,flexShrink:0}}>
      <span style={{fontSize:13,fontWeight:500,color:"#58a6ff",marginRight:"2rem",letterSpacing:1,whiteSpace:"nowrap"}}>SKKU ENERGY</span>
      {NAV_TABS.map(function(t,i) {
        var active = props.page === i
        return (
          <button key={i} onClick={function(){props.onNav(i)}} style={{
            height:48, padding:"0 1.1rem", background:"none", border:"none",
            color:active?"#e6edf3":"#484f58", fontSize:12, cursor:"pointer",
            borderBottom:active?"2px solid #58a6ff":"2px solid transparent",
            whiteSpace:"nowrap"
          }}>{t}</button>
        )
      })}
    </div>
  )
}

// ─── Page 1: Dashboard ────────────────────────────────────────────────────
function PageDashboard(props) {
  var data = props.data
  var CARD = {background:"#161b22", border:"1px solid #21262d", borderRadius:8, padding:"1rem"}
  return (
    <div style={{padding:"1.25rem",overflowY:"auto",flex:1}}>
      <div style={{fontSize:9,letterSpacing:3,color:"#484f58",marginBottom:"1rem"}}>CURRENT STATUS</div>

      {/* Room cards */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:"1rem",marginBottom:"1.25rem"}}>
        {data.rooms.map(function(r) {
          var diff = Math.abs(r.temp - r.setT)
          var comfort = diff < 0.5 ? {text:"COMFORTABLE",col:"#56d364"}
                      : diff < 1.5 ? {text:"ACCEPTABLE", col:"#e3b341"}
                      :              {text:"DISCOMFORT", col:"#ff7b72"}
          return (
            <div key={r.id} style={CARD}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
                <div>
                  <div style={{fontSize:12,color:"#58a6ff",fontWeight:500}}>{r.name}</div>
                  <div style={{fontSize:10,color:"#484f58"}}>{r.sub}</div>
                </div>
                <div style={{fontSize:9,color:comfort.col,border:"1px solid "+comfort.col+"55",borderRadius:3,padding:"2px 5px",alignSelf:"flex-start"}}>
                  {comfort.text}
                </div>
              </div>
              <div style={{fontSize:34,fontWeight:500,color:tCss(r.temp),marginBottom:6,lineHeight:1}}>
                {r.temp.toFixed(1)}<span style={{fontSize:13,color:"#484f58"}}> °C</span>
              </div>
              <div style={{display:"flex",gap:12,marginBottom:10,fontSize:11,color:"#484f58"}}>
                <span>RH {r.hum}%</span>
                <span>CO₂ {r.co2}</span>
                <span>Set {r.setT}°C</span>
              </div>
              <Sparkline data={r.hist} color={tCss(r.temp)} w={120} h={34} />
            </div>
          )
        })}
      </div>

      {/* System KPIs */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:"1rem"}}>
        {[
          {label:"Chiller Power", val:data.sys.kW+" kW",  col:"#e3b341"},
          {label:"COP",           val:""+data.sys.cop,     col:"#bc8cff"},
          {label:"Fan Speed",     val:data.sys.fan+"%",   col:"#56d364"},
          {label:"CHW Valve",     val:data.sys.chwV+"%",  col:"#3fb950"},
        ].map(function(k) {
          return (
            <div key={k.label} style={{background:"#161b22",border:"1px solid #21262d",borderRadius:6,padding:"0.8rem 1rem"}}>
              <div style={{fontSize:10,color:"#484f58",marginBottom:4}}>{k.label}</div>
              <div style={{fontSize:22,fontWeight:500,color:k.col}}>{k.val}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Page 2: Optimal Control ──────────────────────────────────────────────
function PageOptimal(props) {
  var data = props.data
  var CARD = {background:"#161b22",border:"1px solid #21262d",borderRadius:8,padding:"1rem"}
  var recs = [
    {title:"SA T 최적화",    desc:"13°C → 12°C",      eff:"쾌적도 +12%", nrg:"-0.3 kW", col:"#58a6ff"},
    {title:"냉각탑 팬 조정",  desc:"100% → 72%",      eff:"COP +0.2",   nrg:"-0.4 kW", col:"#56d364"},
    {title:"VAV 재균형",     desc:"Room3 댐퍼 +15%",  eff:"균일 분배",   nrg:"+0.1 kW", col:"#e3b341"},
  ]

  var psychroState = useState(null)
  var pmvDay = psychroState[0], setPmvDay = psychroState[1]

  return (
    <div style={{padding:"1.25rem",overflowY:"auto",flex:1}}>
      <div style={{fontSize:9,letterSpacing:3,color:"#484f58",marginBottom:"1rem"}}>OPTIMAL CONTROL RECOMMENDATION</div>

      {/* AI insight */}
      <div style={{...CARD, borderLeft:"3px solid #58a6ff", marginBottom:"1.25rem"}}>
        <div style={{fontSize:9,color:"#58a6ff",letterSpacing:2,marginBottom:6}}>AI INSIGHT</div>
        <div style={{fontSize:12,color:"#8b949e",lineHeight:1.9}}>
          Room 3 온도가 setpoint 대비 <span style={{color:"#ff7b72"}}>+{Math.max(0,rnd(data.rooms[2].temp - data.rooms[2].setT))}°C</span> 편차 발생 중.
          SA 온도를 13°C → 12°C 하향하고 VAV 개도율 85%로 상향 시 약 <span style={{color:"#56d364"}}>0.4 kW 추가 소비로 2시간 내 목표 온도 도달</span> 가능.
          냉각탑 팬은 현재 <span style={{color:"#e3b341"}}>100% 고정 운전</span> 중으로 30% 하향 여지 있음.
        </div>
      </div>

      {/* PMV 최적화 분석: 습공기선도 + PMV 패널 (1열 구조) */}
      <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:12}}>여름철 PMV 기반 SA 온도 최적화 분석 (2022.06.01 ~ 08.31)</div>
      <div style={{display:"flex",flexDirection:"column",gap:"1rem",marginBottom:"1.25rem"}}>
        <PsychroChart width="100%" height={500} onState={function(rows, rep, date) { setPmvDay({rows:rows, rep:rep, date:date}) }} />
        <PMVPanel rows={pmvDay ? pmvDay.rows : []} date={pmvDay ? pmvDay.date : ""} />
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:"1rem"}}>
          {recs.map(function(r) {
            return (
              <div key={r.title} style={{...CARD, borderTop:"2px solid "+r.col}}>
                <div style={{fontSize:12,color:r.col,fontWeight:500,marginBottom:4}}>{r.title}</div>
                <div style={{fontSize:16,color:"#e6edf3",marginBottom:10}}>{r.desc}</div>
                <div style={{fontSize:11,color:"#56d364",marginBottom:2}}>{r.eff}</div>
                <div style={{fontSize:11,color:"#e3b341"}}>{r.nrg}</div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Forecast */}
      <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:12}}>예측 온도 (제어 적용 후 2시간)</div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:"1rem"}}>
        {data.rooms.map(function(r) {
          var fc = Array.from({length:20},function(_,i) {
            return r.temp + (r.setT - r.temp)*(1 - Math.exp(-i*0.15)) + (Math.random()-0.5)*0.08
          })
          return (
            <div key={r.id} style={CARD}>
              <div style={{fontSize:11,color:"#58a6ff",marginBottom:8}}>{r.name} / {r.sub}</div>
              <Sparkline data={[...r.hist.slice(-8),...fc.slice(0,12)]} color="#56d364" w={130} h={44}/>
              <div style={{fontSize:10,color:"#484f58",marginTop:4}}>현재 {r.temp}°C → 목표 {r.setT}°C</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Page 3: 3D Simulation ────────────────────────────────────────────────
function PageSim(props) {
  var mount = useRef(null)
  var tSetRef = useRef(props.tSet)
  var tSet = props.tSet, setTSet = props.setTSet

  var liveS = useState({roomT:27.5,vavOpen:66,fanSpd:52,saTSet:14.2,chwV:60,kW:2.1,cop:3.6})
  var live=liveS[0], setLive=liveS[1]

  useEffect(function() { tSetRef.current = tSet }, [tSet])

  useEffect(function() {
    var el = mount.current
    if (!el) return
    var W = el.clientWidth||500, H = el.clientHeight||600

    var renderer = new THREE.WebGLRenderer({antialias:true})
    renderer.setSize(W,H)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,2))
    renderer.setClearColor(0x0d1117)
    renderer.domElement.style.display = "block"
    el.appendChild(renderer.domElement)

    var overlay = document.createElement("div")
    overlay.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;overflow:hidden;"
    el.appendChild(overlay)

    var labelEls = LABELS.map(function(item) {
      var wrap = document.createElement("div")
      wrap.style.cssText = "position:absolute;transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;"
      var pill = document.createElement("div")
      pill.style.background = "rgba(13,17,23,0.92)"
      pill.style.border = "1px solid "+item.accent+"55"
      pill.style.borderRadius = "3px"
      pill.style.padding = "3px 8px"
      pill.style.fontFamily = "'Courier New',monospace"
      pill.style.fontSize = "10px"
      pill.style.color = item.accent
      pill.style.whiteSpace = "nowrap"
      pill.textContent = item.text
      var line = document.createElement("div")
      line.style.cssText = "width:1px;height:12px;background:"+item.accent+"44;"
      var dot = document.createElement("div")
      dot.style.cssText = "width:4px;height:4px;border-radius:50%;background:"+item.accent+";"
      wrap.appendChild(pill); wrap.appendChild(line); wrap.appendChild(dot)
      overlay.appendChild(wrap)
      return wrap
    })

    var tmpV = new THREE.Vector3()
    var scene = new THREE.Scene()
    var camera = new THREE.PerspectiveCamera(46, W/H, 0.1, 120)
    camera.position.set(11,14,23); camera.lookAt(1.5,1.5,0)

    scene.add(new THREE.AmbientLight(0xffffff,0.55))
    var sun = new THREE.DirectionalLight(0xaaccff,0.9); sun.position.set(10,20,14); scene.add(sun)
    scene.add(new THREE.GridHelper(34,34,0x161e2a,0x0f1825))

    // Equipment
    var ctBody = mkBox(1.8,3.8,1.8,0x1a3a4a,0x004466,0.15); ctBody.position.set(-6.5,1.9,-2); scene.add(ctBody)
    for (var i=0;i<5;i++){var s=mkBox(1.7,.06,.06,0x225566);s.position.set(-6.5,1.0+i*.55,-2.88);scene.add(s)}
    var ctFanHub=mkCyl(.75,.15,0x33aacc,16); ctFanHub.position.set(-6.5,3.9,-2); scene.add(ctFanHub)
    var ctFanGroup=new THREE.Object3D(); ctFanGroup.position.set(-6.5,3.88,-2)
    ;[0,Math.PI*2/3,Math.PI*4/3].forEach(function(a){var b=mkBox(.06,.06,1.2,0x44bbdd);b.rotation.y=a;ctFanGroup.add(b)})
    scene.add(ctFanGroup)
    var chillerBody=mkBox(2.4,2.0,2.2,0x141e35,0x0022aa,.12); chillerBody.position.set(-5.5,1.0,.4); scene.add(chillerBody)
    var chillerCore=mkBox(1.5,1.2,1.4,0x1144cc,0x0033ff,.35); chillerCore.position.set(-5.5,1.0,.4); scene.add(chillerCore)
    var chwPump=mkCyl(.38,.75,0x2a3f5a); chwPump.position.set(-3,.48,1.2); scene.add(chwPump)
    var cwPump =mkCyl(.38,.75,0x2a3f5a); cwPump.position.set(-3,.48,-1.0); scene.add(cwPump)
    var ahuBody=mkBox(2.5,3.0,2.0,0x1e3245,0x112233,.08); ahuBody.position.set(0,1.5,0); scene.add(ahuBody)
    var coilFace=mkBox(.14,2.4,1.6,0x1a5588,0x1166cc,.55); coilFace.position.set(-.85,1.5,0); scene.add(coilFace)
    var fanGroup=new THREE.Object3D(); fanGroup.position.set(.72,1.5,0)
    var fanRing=mkCyl(.78,.14,0x445566,16); fanRing.rotation.z=Math.PI/2; fanGroup.add(fanRing)
    ;[0,Math.PI*2/3,Math.PI*4/3].forEach(function(a){var bl=mkBox(.07,1.15,.18,0x5566aa);bl.rotation.x=a;fanGroup.add(bl)})
    scene.add(fanGroup)

    function addT(sx,sy,sz,ex,ey,ez,r,col,op){var t=mkTube(sx,sy,sz,ex,ey,ez,r,col,op);if(t)scene.add(t)}
    addT(1.25,3.1,0, 5.2,3.1,0,  .3, 0x243545)
    addT(-2.8,2.3,-1.6,-1.25,2.3,-1.6,.22,0x1e2e40)
    addT(-1.25,2.3,-1.6,-1.25,1.8,0,.2,0x1e2e40)
    addT(4,3.1,0, 4,3.1,2.6, .2,0x243545); addT(4,3.1,2.6,4,1.9,2.6,.16,0x243545); addT(4,1.9,2.6,7.2,1.9,2.6,.16,0x243545)
    addT(4.8,3.1,0,4.8,1.9,0,.16,0x243545); addT(4.8,1.9,0,7.2,1.9,0,.16,0x243545)
    addT(4,3.1,0, 4,3.1,-2.6,.2,0x243545); addT(4,3.1,-2.6,4,1.9,-2.6,.16,0x243545); addT(4,1.9,-2.6,7.2,1.9,-2.6,.16,0x243545)
    addT(7.2,.38,0, 1.25,.38,0, .24,0x1e2e40)
    addT(-5,.7,1.2,-3,.7,1.2,.1,0x1a4050,.9); addT(-3,.7,1.2,-1.25,.7,1.2,.1,0x1a4050,.9); addT(-1.25,.7,1.2,-1.25,1.2,0,.1,0x1a4050,.9)
    addT(-1.25,.38,-.8,-3.5,.38,-.8,.1,0x112233,.9); addT(-3.5,.38,-.8,-5.2,.38,0,.1,0x112233,.9)
    addT(-5.5,1.8,.4,-6,2.6,-1,.1,0x1a3025,.9); addT(-6,2.6,-1,-6.5,3.6,-2,.1,0x1a3025,.9)

    var vavMeshes = [[4,3.1,2.6],[4.8,3.1,0],[4,3.1,-2.6]].map(function(pos) {
      var v=mkBox(.65,.44,.65,0x2a4a5a,0x114466,.2); v.position.set(pos[0],pos[1],pos[2]); scene.add(v); return v
    })
    var roomBoxes = [2.6,0,-2.6].map(function(z) {
      var rm=mkBox(3.2,2.8,2.6,0x121c26,0x081018,.04); rm.position.set(8.6,1.4,z); scene.add(rm)
      var win=mkBox(1.2,.8,.05,0x1a3a5a,0x2255aa,.15); win.position.set(10.2,1.6,z); scene.add(win)
      return rm
    })

    // Particle flows — temperature-encoded colors updated each frame
    var sa1=mkFlow([[1.25,3.1,0],[4,3.1,0],[4,3.1,2.6],[4,1.9,2.6],[7.2,1.9,2.6]],28,0x44aaff)
    var sa2=mkFlow([[1.25,3.1,0],[4.8,3.1,0],[4.8,1.9,0],[7.2,1.9,0]],18,0x44aaff)
    var sa3=mkFlow([[1.25,3.1,0],[4,3.1,0],[4,3.1,-2.6],[4,1.9,-2.6],[7.2,1.9,-2.6]],28,0x44aaff)
    var saFlows=[sa1,sa2,sa3]; saFlows.forEach(function(f){scene.add(f.pts)})
    var ra  =mkFlow([[7.2,.38,0],[5,.38,0],[2.5,.38,0],[1.25,.38,0],[0,1.0,0]],28,0x88aacc); scene.add(ra.pts)
    var oa  =mkFlow([[-2.8,2.3,-1.6],[-1.25,2.3,-1.6],[-1.25,1.5,0],[0,1.5,0]],14,0xffaa44); scene.add(oa.pts)
    var chws=mkFlow([[-5.5,.7,.4],[-3,.7,1.2],[-1.25,.7,1.2],[-1.25,1.2,0]],24,0x00aaff); scene.add(chws.pts)
    var chwr=mkFlow([[0,.38,0],[-1.25,.38,-.8],[-3.5,.38,-.8],[-5.2,.38,0]],18,0x44ccff); scene.add(chwr.pts)
    var cw  =mkFlow([[-5.5,.7,.4],[-5.5,1.8,.4],[-6,2.6,-1],[-6.5,3.6,-2],[-6.5,3.1,-2],[-6,2.2,-1],[-5.5,1.8,.4],[-5.5,.7,.4]],20,0xff8800); scene.add(cw.pts)

    // Mouse orbit
    var drag=false,px=0,py=0,theta=.52,phi=.5,rad=30
    function moveCam(){
      camera.position.set(rad*Math.sin(theta)*Math.cos(phi)+1.5,rad*Math.sin(phi)+1.5,rad*Math.cos(theta)*Math.cos(phi))
      camera.lookAt(1.5,1.5,0)
    }
    moveCam()
    var onDown=function(e){drag=true;px=e.clientX;py=e.clientY}
    var onUp  =function(){drag=false}
    var onMove=function(e){if(!drag)return;theta-=(e.clientX-px)*.007;phi=clamp(phi+(e.clientY-py)*.005,.12,1.25);px=e.clientX;py=e.clientY;moveCam()}
    var onWheel=function(e){rad=clamp(rad+e.deltaY*.03,10,55);moveCam()}
    renderer.domElement.addEventListener("mousedown",onDown)
    window.addEventListener("mouseup",onUp)
    window.addEventListener("mousemove",onMove)
    renderer.domElement.addEventListener("wheel",onWheel,{passive:true})

    function updateLabels(){
      LABELS.forEach(function(item,idx){
        tmpV.set(item.pos[0],item.pos[1],item.pos[2])
        tmpV.project(camera)
        if(tmpV.z>1){labelEls[idx].style.display="none";return}
        var sx=(tmpV.x*.5+.5)*W, sy=(-tmpV.y*.5+.5)*H
        if(sx<-80||sx>W+80||sy<-80||sy>H+80){labelEls[idx].style.display="none";return}
        labelEls[idx].style.display="flex"; labelEls[idx].style.left=sx+"px"; labelEls[idx].style.top=sy+"px"
      })
    }

    var roomT=27.5, frame=0, raf

    function tick(){
      raf = requestAnimationFrame(tick)
      frame++
      var ts = tSetRef.current
      roomT += (ts-roomT)*.015 + (Math.random()-.5)*.04
      var c = cascade(ts, roomT)

      // ── Speeds (reduced base for more realistic feel) ──
      var saSpd  = (c.fanSpd/88) * 0.007
      var chwSpd = (c.chwHz/92)  * 0.005
      var cwSpd  = (c.cwHz/98)   * 0.004

      saFlows.forEach(function(f){tickFlow(f,saSpd)})
      tickFlow(ra,   saSpd *.72)
      tickFlow(oa,   saSpd *.45)
      tickFlow(chws, chwSpd)
      tickFlow(chwr, chwSpd)
      tickFlow(cw,   cwSpd)

      // ── Temperature → color (blue=cold, red=hot) ──
      // Supply air: saTSet (12-15°C)
      var saH = lerp(0.61, 0, clamp((c.saTSet-6)/32, 0, 1))
      saFlows.forEach(function(f){f.mat.color.setHSL(saH,1.0,.55)})
      // Return air: roomT (~24-28°C)
      ra.mat.color.setHSL(lerp(0.61,0,clamp((roomT-6)/32,0,1)),0.9,.55)
      // OA: ~32°C (outdoor summer)
      oa.mat.color.setHSL(lerp(0.61,0,clamp((32-6)/32,0,1)),1.0,.6)
      // CHW supply: 7°C (very cold)
      chws.mat.color.setHSL(0.61,1.0,.58)
      // CHW return: 7-12°C depending on load
      var chwrT = 7 + c.chwV*0.05
      chwr.mat.color.setHSL(lerp(0.61,0,clamp((chwrT-6)/32,0,1)),1.0,.58)
      // Cooling water: 30-36°C
      var cwT = 30 + c.kW*1.8
      cw.mat.color.setHSL(lerp(0.61,0,clamp((cwT-6)/32,0,1)),1.0,.6)

      // Component state feedback
      chillerCore.material.emissiveIntensity = .15+(c.chwV/100)*.75
      fanGroup.rotation.x   += c.fanSpd*.002
      ctFanGroup.rotation.y += c.ctHz *.0012
      vavMeshes.forEach(function(v){v.material.emissiveIntensity=.1+(c.vavOpen/100)*.45})
      var rn = clamp((ts-22)/6,0,1)
      roomBoxes.forEach(function(rm){rm.material.emissive.setRGB(lerp(.02,.06,rn),lerp(.03,.02,rn),lerp(.07,.02,rn))})

      if(frame%30===0){
        setLive({roomT:rnd(roomT),vavOpen:rnd(c.vavOpen,0),fanSpd:rnd(c.fanSpd,0),saTSet:rnd(c.saTSet),chwV:rnd(c.chwV,0),kW:rnd(c.kW,2),cop:rnd(c.cop)})
      }
      renderer.render(scene,camera)
      updateLabels()
    }
    tick()

    return function(){
      cancelAnimationFrame(raf)
      renderer.domElement.removeEventListener("mousedown",onDown)
      window.removeEventListener("mouseup",onUp)
      window.removeEventListener("mousemove",onMove)
      renderer.domElement.removeEventListener("wheel",onWheel)
      renderer.dispose()
      if(el.contains(renderer.domElement))el.removeChild(renderer.domElement)
      if(el.contains(overlay))el.removeChild(overlay)
    }
  },[])

  var metrics=[
    {label:"Room T",   val:live.roomT+" C",   col:"#ff7b72"},
    {label:"VAV Open", val:live.vavOpen+"%",  col:"#79c0ff"},
    {label:"Fan Speed",val:live.fanSpd+"%",   col:"#56d364"},
    {label:"SA Temp",  val:live.saTSet+" C",  col:"#58a6ff"},
    {label:"CHW Valve",val:live.chwV+"%",     col:"#3fb950"},
    {label:"Chiller",  val:live.kW+" kW",     col:"#e3b341"},
    {label:"COP",      val:""+live.cop,        col:"#bc8cff"},
  ]

  return (
    <div style={{display:"flex",flex:1,overflow:"hidden",fontFamily:"'Courier New',monospace"}}>
      <div ref={mount} style={{flex:1,cursor:"grab",position:"relative"}} />
      <div style={{width:220,padding:"1rem",borderLeft:"1px solid #21262d",display:"flex",flexDirection:"column",gap:"1rem",overflowY:"auto",boxSizing:"border-box"}}>
        <div style={{borderBottom:"1px solid #21262d",paddingBottom:"0.8rem"}}>
          <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:5}}>ROOM SETPOINT</div>
          <div style={{fontSize:26,fontWeight:500,color:"#58a6ff",lineHeight:1,marginBottom:8}}>{tSet.toFixed(1)}<span style={{fontSize:12,color:"#484f58"}}> °C</span></div>
          <input type="range" min={22} max={28} step={0.5} value={tSet} onChange={function(e){setTSet(+e.target.value)}} style={{width:"100%"}}/>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:"#30363d",marginTop:3}}>
            <span>22 cool</span><span>28 warm</span>
          </div>
        </div>
        <div>
          <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:8}}>CASCADE STATE</div>
          {metrics.map(function(m){
            return (
              <div key={m.label} style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
                <span style={{fontSize:10,color:"#484f58"}}>{m.label}</span>
                <span style={{fontSize:12,color:m.col,fontWeight:500}}>{m.val}</span>
              </div>
            )
          })}
        </div>
        <div style={{borderTop:"1px solid #21262d",paddingTop:"0.8rem"}}>
          <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:7}}>TEMP COLOR MAP</div>
          <div style={{height:10,borderRadius:4,background:"linear-gradient(to right,hsl(220,80%,60%),hsl(160,80%,55%),hsl(60,80%,55%),hsl(0,80%,55%))",marginBottom:4}}/>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:"#484f58"}}>
            <span>6°C cold</span><span>38°C hot</span>
          </div>
        </div>
        <div style={{fontSize:9,color:"#21262d",lineHeight:1.9}}>
          <div>drag to rotate</div><div>scroll to zoom</div>
        </div>
      </div>
    </div>
  )
}

// ─── Page 4: My Page ──────────────────────────────────────────────────────
function PageMyPage(props) {
  var tSet=props.tSet, setTSet=props.setTSet
  var rs=useState([
    {name:"Room 1 / Monitoring", setT:23},
    {name:"Room 2 / Office",     setT:23},
    {name:"Room 3 / Studio",     setT:tSet},
  ]); var rooms=rs[0]; var setRooms=rs[1]
  var ontoOpen=useState(false); var ontologyOpen=ontoOpen[0]; var setOntologyOpen=ontoOpen[1]
  var months=["1월","2월","3월","4월","5월","6월","7월","8월","9월","10월","11월","12월"]
  var elec=[120,110,105,130,155,180,210,225,188,160,130,115]
  var gas =[85, 90, 65, 30,  10,  5,   2,  2,  8,  25, 60,  80]
  var CARD={background:"#161b22",border:"1px solid #21262d",borderRadius:8,padding:"1rem"}
  return (
    <div style={{padding:"1.25rem",overflowY:"auto",flex:1}}>
      <div style={{fontSize:9,letterSpacing:3,color:"#484f58",marginBottom:"1rem"}}>MY PAGE</div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr",gap:"1.5rem"}}>
        {/* Room settings */}
        <div>
          <div style={{fontSize:10,letterSpacing:2,color:"#484f58",marginBottom:"0.8rem"}}>ROOM SETTINGS</div>
          {rooms.map(function(r,i){
            return (
              <div key={i} style={{...CARD, marginBottom:"0.75rem"}}>
                <div style={{fontSize:12,color:"#c9d1d9",marginBottom:8}}>{r.name}</div>
                <div style={{display:"flex",alignItems:"center",gap:10}}>
                  <span style={{fontSize:10,color:"#484f58",whiteSpace:"nowrap"}}>목표 온도</span>
                  <input type="range" min={20} max={28} step={0.5} value={r.setT}
                    onChange={function(e){
                      var val=+e.target.value
                      setRooms(function(prev){return prev.map(function(rm,j){return j===i?{...rm,setT:val}:rm})})
                      if(i===2)setTSet(val)
                    }}
                    style={{flex:1}}
                  />
                  <span style={{fontSize:14,color:"#58a6ff",minWidth:42}}>{r.setT}°C</span>
                </div>
              </div>
            )
          })}
          <div style={{...CARD, marginTop:"1rem"}}>
            <div style={{fontSize:10,color:"#484f58",marginBottom:8}}>방통별 최적 제어 (Auto)</div>
            {rooms.map(function(r,i){
              return (
                <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
                  <span style={{fontSize:11,color:"#8b949e"}}>{r.name}</span>
                  <div style={{fontSize:10,color:"#56d364",border:"1px solid #56d36444",borderRadius:3,padding:"2px 7px"}}>AUTO ON</div>
                </div>
              )
            })}
          </div>
        </div>
        {/* Energy forecast */}
        <div>
          <div style={{fontSize:10,letterSpacing:2,color:"#484f58",marginBottom:"0.8rem"}}>월별 에너지 예측</div>
          <div style={CARD}>
            <div style={{fontSize:10,color:"#58a6ff",marginBottom:8}}>전력 소비 (kWh/day)</div>
            <MiniBar data={elec} labels={months} color="#58a6ff"/>
            <div style={{fontSize:10,color:"#e3b341",marginTop:16,marginBottom:8}}>가스 사용 (m³/day)</div>
            <MiniBar data={gas} labels={months} color="#e3b341"/>
            <div style={{fontSize:10,color:"#484f58",marginTop:12}}>
              여름철(7-8월) 전력 최대 예측: <span style={{color:"#58a6ff"}}>{Math.max.apply(null,elec)} kWh/day</span>
            </div>
          </div>
        </div>
      </div>

      {/* HVAC 온톨로지 그래프 */}
      <div style={{marginTop:"1.5rem"}}>
        <div
          onClick={function(){ setOntologyOpen(!ontologyOpen) }}
          style={{
            display:"flex", alignItems:"center", justifyContent:"space-between", cursor:"pointer",
            ...CARD, padding:"0.7rem 1rem",
          }}
        >
          <div style={{fontSize:10,letterSpacing:2,color:"#484f58"}}>HVAC 온톨로지 그래프</div>
          <div style={{fontSize:11,color:"#58a6ff"}}>{ontologyOpen ? "▲ 접기" : "▼ 펼치기"}</div>
        </div>
        {ontologyOpen && (
          <div style={{...CARD, marginTop:"0.75rem"}}>
            <OntologyGraph height={500} />
          </div>
        )}
      </div>
    </div>
  )
}

// ─── AI Chat Panel ─────────────────────────────────────────────────────────
function ChatPanel({ data, tSet }) {
  const [messages, setMessages] = useState([
    { role: "assistant", content: "안녕하세요! SKKU Energy AI 어시스턴트입니다.\n현재 HVAC 운전 상태, 에너지 절감 방법, 쾌적도 개선 등 무엇이든 물어보세요." }
  ])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [useOntology, setUseOntology] = useState(false)
  const dataRef = useRef(data)
  const endRef  = useRef(null)

  useEffect(() => { dataRef.current = data }, [data])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }) }, [messages])

  async function send() {
    const text = input.trim()
    if (!text || loading) return
    const d  = dataRef.current
    const ts = tSet
    setMessages(m => [...m, { role: "user", content: text }])
    setInput("")
    setLoading(true)

    const ontologyBlock = useOntology
      ? `\n\n건물 HVAC 온톨로지 (Brick Schema):\n${ontologySummary}`
      : ""

    const systemPrompt = `당신은 SKKU Energy 플랫폼의 HVAC AI 어시스턴트입니다.

건물 정보:
- 대상: Dalian University of Technology 리빙랩 (교육용 실험 건물)
- 구성: 기계실, Room1(모니터링룸), Room2(사무실), Room3(학생스튜디오)
- 운영시간: Room1 매일 08:00-22:00 / Room2 평일 08:00-17:00

HVAC 7개 피드백 제어루프:
1. 룸 온도 → VAV 댐퍼 개도율로 공기량 조절
2. SA 정압 → AHU 팬 인버터로 공급 압력 조절
3. SA 온도 → 냉수 밸브 개도율로 공급 온도 조절
4. 냉수 펌프 차압 → 냉수 펌프 인버터 주파수 조절
5. 냉수 공급온도 → 냉동기 압축기 가동률 조절
6. 냉각수 펌프 차압 → 냉각수 펌프 인버터 조절
7. 냉각수 공급온도 → 냉각탑 팬 인버터 조절

현재 실시간 운전 데이터:
- Room Setpoint: ${ts}°C
- Room 1 (Monitoring): ${d.rooms[0].temp}°C, 습도 ${d.rooms[0].hum}%, CO₂ ${d.rooms[0].co2}ppm
- Room 2 (Office):     ${d.rooms[1].temp}°C, 습도 ${d.rooms[1].hum}%, CO₂ ${d.rooms[1].co2}ppm
- Room 3 (Studio):     ${d.rooms[2].temp}°C, 습도 ${d.rooms[2].hum}%, CO₂ ${d.rooms[2].co2}ppm
- Chiller: ${d.sys.kW}kW, COP ${d.sys.cop}
- 팬 속도: ${d.sys.fan}%, CHW 밸브: ${d.sys.chwV}%

답변 지침:
- 설비에 익숙하지 않은 건물주도 이해할 수 있도록 쉽게 설명하세요
- 현재 데이터를 참조해서 구체적인 수치를 포함하세요
- 2-4문장으로 간결하게 한국어로 답하세요
- 필요시 개선 제안을 함께 제시하세요${ontologyBlock}`

    try {
      const history = messages.slice(1).concat({ role: "user", content: text })
        .map(m => ({ role: m.role, content: m.content }))
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-oss-20b",
          max_tokens: 1000,
          messages: [{ role: "system", content: systemPrompt }, ...history]
        })
      })
      const result = await res.json()
      const reply = result.choices?.[0]?.message?.content || "응답을 받지 못했습니다."
      setMessages(m => [...m, { role: "assistant", content: reply }])
    } catch(e) {
      setMessages(m => [...m, { role: "assistant", content: "오류가 발생했습니다: " + e.message }])
    }
    setLoading(false)
  }

  const SUGGESTIONS = ["현재 실내 온도가 쾌적한가요?", "에너지를 아끼는 방법이 있나요?", "냉동기 효율이 좋은 편인가요?"]

  return (
    <div style={{width:265,display:"flex",flexDirection:"column",borderRight:"1px solid #21262d",flexShrink:0,background:"#010409"}}>
      {/* Header */}
      <div style={{padding:"0.75rem 1rem",borderBottom:"1px solid #21262d",flexShrink:0}}>
        <div style={{fontSize:9,letterSpacing:2,color:"#58a6ff",marginBottom:2}}>AI AGENT</div>
        <div style={{fontSize:10,color:"#484f58",marginBottom:8}}>HVAC Assistant · 실시간 데이터 연동</div>
        <div onClick={()=>setUseOntology(v=>!v)} style={{
          display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,cursor:"pointer",
          padding:"0.4rem 0.6rem",borderRadius:6,
          background: useOntology ? "rgba(86,211,100,0.1)" : "#0d1117",
          border:"1px solid "+(useOntology ? "#3fb950" : "#21262d"),
        }}>
          <span style={{fontSize:10,color: useOntology ? "#56d364" : "#8b949e"}}>
            온톨로지 {useOntology ? "ON" : "OFF"} <span style={{color:"#484f58"}}>(Brick Schema 컨텍스트)</span>
          </span>
          <span style={{
            position:"relative",width:30,height:16,borderRadius:8,flexShrink:0,
            background: useOntology ? "#3fb950" : "#30363d",transition:"background 0.15s",
          }}>
            <span style={{
              position:"absolute",top:2,left: useOntology ? 16 : 2,width:12,height:12,borderRadius:6,
              background:"#e6edf3",transition:"left 0.15s",
            }}/>
          </span>
        </div>
      </div>

      {/* Messages */}
      <div style={{flex:1,overflowY:"auto",padding:"0.75rem",display:"flex",flexDirection:"column",gap:"0.6rem"}}>
        {messages.map((m, i) => (
          <div key={i} style={{
            background: m.role==="user" ? "#1c2128" : "#161b22",
            border: "1px solid " + (m.role==="user" ? "#388bfd44" : "#30363d"),
            borderRadius: m.role==="user" ? "8px 8px 2px 8px" : "8px 8px 8px 2px",
            padding: "0.5rem 0.75rem",
            fontSize: 11, color: m.role==="user" ? "#e6edf3" : "#c9d1d9",
            lineHeight: 1.7, alignSelf: m.role==="user" ? "flex-end" : "flex-start",
            maxWidth: "94%", whiteSpace: "pre-wrap"
          }}>
            {m.role==="assistant" && i===0 && (
              <div style={{fontSize:9,color:"#58a6ff",marginBottom:4,letterSpacing:1}}>SKKU ENERGY AI</div>
            )}
            {m.content}
          </div>
        ))}
        {loading && (
          <div style={{fontSize:10,color:"#484f58",padding:"0.4rem",fontStyle:"italic",alignSelf:"flex-start"}}>
            ···  응답 중
          </div>
        )}
        <div ref={endRef}/>
      </div>

      {/* Quick suggestions */}
      {messages.length < 3 && (
        <div style={{padding:"0 0.75rem",display:"flex",flexDirection:"column",gap:4}}>
          {SUGGESTIONS.map(s => (
            <button key={s} onClick={() => setInput(s)} style={{
              background:"#161b22",border:"1px solid #21262d",borderRadius:4,
              padding:"0.35rem 0.6rem",fontSize:10,color:"#484f58",cursor:"pointer",
              textAlign:"left",fontFamily:"inherit"
            }}>{s}</button>
          ))}
        </div>
      )}

      {/* Input */}
      <div style={{padding:"0.75rem",borderTop:"1px solid #21262d",flexShrink:0}}>
        <textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); send() } }}
          placeholder={"질문을 입력하세요...\nEnter로 전송"}
          rows={3}
          style={{
            width:"100%", background:"#161b22", border:"1px solid #30363d",
            borderRadius:4, color:"#c9d1d9", fontSize:11, padding:"0.5rem",
            fontFamily:"inherit", resize:"none", boxSizing:"border-box", outline:"none"
          }}
        />
        <button onClick={send} disabled={loading || !input.trim()} style={{
          marginTop:5, width:"100%", padding:"0.45rem",
          background: loading || !input.trim() ? "#161b22" : "#1f6feb",
          border: "1px solid " + (loading || !input.trim() ? "#21262d" : "#388bfd"),
          borderRadius:4,
          color: loading || !input.trim() ? "#484f58" : "#fff",
          fontSize:11, cursor: loading ? "not-allowed" : "pointer", fontFamily:"inherit"
        }}>
          {loading ? "응답 중..." : "전송  (Enter)"}
        </button>
      </div>
    </div>
  )
}

// ─── App ───────────────────────────────────────────────────────────────────
export default function App() {
  var ps=useState(0); var page=ps[0]; var setPage=ps[1]
  var ts=useState(26); var tSet=ts[0]; var setTSet=ts[1]
  var data = useLiveData(tSet)
  return (
    <div style={{height:"100vh",display:"flex",flexDirection:"column",background:"#0d1117",color:"#c9d1d9",fontFamily:"'Courier New',Courier,monospace",overflow:"hidden"}}>
      <NavBar page={page} onNav={setPage}/>
      <div style={{flex:1,overflow:"hidden",display:"flex",flexDirection:"row"}}>
        {page!==4 && <ChatPanel data={data} tSet={tSet}/>}
        <div style={{flex:1,overflow:"hidden",display:"flex",flexDirection:"column"}}>
          {page===0 && <PageDashboard data={data}/>}
          {page===1 && <PageOptimal   data={data}/>}
          {page===2 && <PageSim tSet={tSet} setTSet={setTSet}/>}
          {page===3 && <PageMyPage tSet={tSet} setTSet={setTSet}/>}
          {page===4 && <DemoPage/>}
        </div>
      </div>
    </div>
  )
}
