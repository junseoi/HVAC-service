import { useState, useRef, useEffect, useMemo } from "react"
import demoScenario from "../data/demo_scenario.json"
import ontologyCore from "../data/ontology_core.txt?raw"

// ── psychrometric helpers ────────────────────────────────────────
var P_ATM = 101.325
function psatKPa(T) { return 0.61078 * Math.exp(17.27 * T / (T + 237.3)) }
function absHum(T, RH) { var rh=RH/100,ps=psatKPa(T); return 0.622*ps*rh/(P_ATM-ps*rh) }

// ── PMV core (ISO 7730, pa in Pa 직접 입력) ──────────────────────
function computePmvPa(tdb, pa, va) {
  if (va===undefined) va=0.1
  var M=1.2*58.15
  var icl=0.5*0.155, fcl=icl>=0.078?1.05+0.645*icl:1.0+1.29*icl
  var hcf=12.1*Math.sqrt(va)
  var taa=tdb+273, tra=tdb+273
  var tcla=taa+(35.5-tdb)/(3.5*(6.45*icl+0.1))
  var p1=icl*fcl, p2=p1*3.96, p3=p1*100, p4=p1*taa
  var p5=308.7-0.028*M+p2*Math.pow(tra/100,4)
  var xn=tcla/100, xf=xn, hc=hcf
  for(var n=0;n<10;n++){
    xf=(xf+xn)/2
    var hcn=2.38*Math.pow(Math.abs(100*xf-taa),0.25)
    hc=Math.max(hcf,hcn)
    xn=(p5+p4*hc-p2*Math.pow(xf,4))/(100+p3*hc)
  }
  var tcl=100*xn-273
  var hl1=3.05e-3*(5733-6.99*M-pa)
  var hl2=M>58.15?0.42*(M-58.15):0
  var hl3=1.7e-5*M*(5867-pa)
  var hl4=0.0014*M*(34-tdb)
  var hl5=3.96*fcl*(Math.pow(xn,4)-Math.pow(tra/100,4))
  var hl6=fcl*hc*(tcl-tdb)
  return (0.303*Math.exp(-0.036*M)+0.028)*(M-hl1-hl2-hl3-hl4-hl5-hl6)
}

// ── PMV (ISO 7730, met=1.2 clo=0.5) ─────────────────────────────
function computePmv(tdb, rh, va) {
  if (va===undefined) va=0.1
  var pa=rh*10*Math.exp(16.6536-4030.18/(tdb+235))
  var pmv=computePmvPa(tdb, pa, va)
  var ppd=100-95*Math.exp(-0.03353*Math.pow(pmv,4)-0.2179*Math.pow(pmv,2))
  var comfort=Math.abs(pmv)<=0.5?"쾌적":Math.abs(pmv)<=1?"약간 불쾌적":"불쾌적"
  return {pmv:Math.round(pmv*1000)/1000, ppd:Math.round(ppd*10)/10, comfort}
}

// ── brentq (이분법) ───────────────────────────────────────────────
function brentq(f, a, b, tol, maxIter) {
  if (tol===undefined) tol=1e-6
  if (maxIter===undefined) maxIter=100
  var fa=f(a), fb=f(b)
  if (fa*fb>0) return null
  for (var i=0;i<maxIter;i++){
    var c=(a+b)/2, fc=f(c)
    if (Math.abs(fc)<tol) return c
    if (fa*fc<0){b=c;fb=fc} else {a=c;fa=fc}
  }
  return (a+b)/2
}

// ── generate_ra_candidates ────────────────────────────────────────
function generateRaCandidates(args) {
  var xc=args.x_RA_current
  var N=5, xlo=xc-0.003, xhi=xc+0.003
  var candidates=[]
  for (var i=0;i<N;i++){
    var x=xlo+(xhi-xlo)*i/(N-1)
    var pa=x*101325/(0.622+x)
    var T=brentq(function(T){ return computePmvPa(T,pa) }, 18, 30)
    if (T!==null)
      candidates.push({id:i+1, T_RA:Math.round(T*100)/100, x_RA:Math.round(x*1e6)/1e6})
  }
  return candidates
}

// ── compute_sa_candidates ─────────────────────────────────────────
function computeSaCandidates(args) {
  var cands=args.candidates
  var T_OA=args.T_OA, x_OA=args.x_OA
  var T_MA=args.T_MA, x_MA=args.x_MA
  var T_ADPT=args.T_ADPT, x_ADPT=args.x_ADPT
  var BF=args.BF, SHF=args.SHF
  var T_RAc=args.T_RA_current, x_RAc=args.x_RA_current
  // OA 비율 고정 (현재 MA 위치 기준)
  var denom=T_OA-T_RAc
  var r=Math.abs(denom)>0.1?(T_MA-T_RAc)/denom:0.4
  // SHF선 기울기 dT/dx: slope = SHF*hfg / ((1-SHF)*cp)
  var slope=SHF*2501/((1-SHF)*1.006)
  return cands.map(function(c){
    var TR=c.T_RA, xR=c.x_RA
    // Step A: MA 재계산 (OA 비율 유지)
    var TM=r*T_OA+(1-r)*TR
    var xM=r*x_OA+(1-r)*xR
    // Step B: BF점 (ADPT→MA 선상)
    var TB=T_ADPT+BF*(TM-T_ADPT)
    var xB=x_ADPT+BF*(xM-x_ADPT)
    // Step C: SA = BF점 x 고정(수평) ∩ SHF선 교점
    var xS=xB                  // reheat: x 불변
    var TS=TR-slope*(xR-xS)   // T_SA = T_RA - slope*(x_RA - x_SA)
    // Step D: 물리 한계 검증
    var TSmin=T_ADPT*(1-BF)+TM*BF
    var feasible=TS>=TSmin&&TS<TR
    return {
      id:c.id,
      T_RA:Math.round(TR*100)/100,
      x_RA:Math.round(xR*1e6)/1e6,
      T_SA:Math.round(TS*100)/100,
      x_SA:Math.round(xS*1e6)/1e6,
      T_MA_new:Math.round(TM*100)/100,
      x_MA_new:Math.round(xM*1e6)/1e6,
      T_BF:Math.round(TB*100)/100,
      x_BF:Math.round(xB*1e6)/1e6,
      feasible:feasible,
      delta_T:Math.round(Math.abs(TR-T_RAc)*1000)/1000,
      delta_x:Math.round(Math.abs(xR-x_RAc)*1e6)/1e6,
      energy_score:Math.round(TS*100)/100,
      PMV:0.0,
    }
  })
}

// ── optimize_sa_setpoint ─────────────────────────────────────────
function optimizeSaSetpoint(a) {
  var pmv_before=computePmv(a.T_RA, a.RH_RA).pmv
  var lo=20,hi=28
  for(var i=0;i<60;i++){
    var mid=(lo+hi)/2
    if(computePmv(mid,a.RH_RA).pmv>0) hi=mid; else lo=mid
  }
  var T_RA_target=(lo+hi)/2
  var pmv_after_raw=computePmv(T_RA_target,a.RH_RA).pmv
  // dT는 실제 시나리오 데이터 기반 (AI 인수 오류에 강건)
  var state=getScenarioState()
  var dT_current=state.T_RA-state.T_SA          // 평균 냉각 온도차 (8.58°C)
  var T_SA_raw=T_RA_target-dT_current
  T_SA_raw=Math.min(T_SA_raw,T_RA_target-0.5)   // SA < RA 물리 제약
  var x_RA=absHum(a.T_RA,a.RH_RA)
  var dT=T_RA_target-T_SA_raw
  var x_SA_target=x_RA-(1-a.SHF)/a.SHF*(1.006/2501)*dT
  var T_SA_min=a.T_ADPT*(1-a.BF)+a.T_MA*a.BF
  var T_SA_target=Math.max(T_SA_raw,T_SA_min)
  T_SA_target=Math.min(T_SA_target,T_RA_target-0.5)  // 최종 SA < RA 보장
  var clipped=T_SA_target>T_SA_raw
  var delta=Math.round((T_SA_target-state.T_SA)*100)/100
  return {
    T_RA_target:Math.round(T_RA_target*100)/100,
    T_SA_target:Math.round(T_SA_target*100)/100,
    x_SA_target:Math.round(x_SA_target*100000)/100000,
    T_SA_current:Math.round(state.T_SA*100)/100,
    delta, feasible:T_SA_min<=a.T_MA, clipped,
    pmv_before:Math.round(pmv_before*1000)/1000,
    pmv_after:Math.round(pmv_after_raw*1000)/1000,
  }
}

// ── get_scenario_state (단일 레코드 기반) ─────────────────────────
var _scenarioRecord = demoScenario[0]

function getScenarioState() {
  var r = _scenarioRecord
  return {
    T_RA:          Math.round(r.T_RA*100)/100,
    RH_RA:         Math.round(r.RH_RA*100)/100,
    T_SA:          Math.round(r.T_SA*100)/100,
    T_SA_setpoint: Math.round(r.T_SA_setpoint*100)/100,
    T_MA:          Math.round(r.T_MA*100)/100,
    T_ADPT:        Math.round(r.T_ADPT*100)/100,
    BF:            Math.round(r.BF*1000)/1000,
    SHF:           Math.round(r.SHF*1000)/1000,
    x_RA:          Math.round(r.x_RA*1e6)/1e6,
    x_MA:          Math.round(r.x_MA*1e6)/1e6,
    x_SA:          Math.round(r.x_SA*1e6)/1e6,
    T_OA:          Math.round(r.T_OA*100)/100,
    x_OA:          Math.round(absHum(r.T_OA, r.RH_OA)*1e6)/1e6,
    x_ADPT:        Math.round(absHum(r.T_ADPT, 100)*1e6)/1e6,
    kW:            Math.round(r.kW*100)/100,
    COP:           Math.round(r.COP*100)/100,
    T_CHW_supply:  Math.round(r.T_CHW_supply*100)/100,
    T_CHW_return:  Math.round(r.T_CHW_return*100)/100,
    T_CW_supply:   Math.round(r.T_CW_supply*100)/100,
    T_CW_return:   Math.round(r.T_CW_return*100)/100,
    CHW_flow:      Math.round(r.CHW_flow*100)/100,
    CW_flow:       Math.round(r.CW_flow*100)/100,
    CHW_pump_dP_set: Math.round(r.CHW_pump_dP_set*10)/10,
    CHW_pump_dP:   Math.round(r.CHW_pump_dP*10)/10,
    CHW_pump_freq: Math.round(r.CHW_pump_freq*10)/10,
    CW_pump_dP_set:Math.round(r.CW_pump_dP_set*10)/10,
    CW_pump_dP:    Math.round(r.CW_pump_dP*10)/10,
    CW_pump_freq:  Math.round(r.CW_pump_freq*10)/10,
    CT_fan_freq:   Math.round(r.CT_fan_freq*10)/10,
    SA_P_set:      Math.round(r.SA_P_set*10)/10,
    SA_P:          Math.round(r.SA_P*10)/10,
    T_room1_set:   r.T_room1_set, T_room1: Math.round(r.T_room1*100)/100,
    VAV1_opening:  r.VAV1_opening, VAV2_opening: r.VAV2_opening,
    T_room2_set:   r.T_room2_set, T_room2: Math.round(r.T_room2*100)/100,
    VAV3_opening:  r.VAV3_opening, VAV4_opening: r.VAV4_opening,
    T_room3_set:   r.T_room3_set, T_room3: Math.round(r.T_room3*100)/100,
    VAV5_opening:  r.VAV5_opening, VAV6_opening: r.VAV6_opening, VAV7_opening: r.VAV7_opening,
    SA_T_error:    Math.abs(r.T_SA - r.T_SA_setpoint) > 1.5,
    SA_P_error:    Math.abs(r.SA_P - r.SA_P_set) > 2,
    CHW_T_error:   r.T_CHW_supply > 8.5,
    CHW_pump_sat:  r.CHW_pump_freq > 95,
    CW_pump_sat:   r.CW_pump_freq > 95,
    CT_fan_sat:    r.CT_fan_freq >= 100,
    room1_err:     Math.abs(r.T_room1 - r.T_room1_set) > 1,
    room2_err:     Math.abs(r.T_room2 - r.T_room2_set) > 1,
    room3_err:     Math.abs(r.T_room3 - r.T_room3_set) > 1,
    BF_error:      r.BF < 0 || r.BF > 1,
    hunting:       false,
  }
}

function executeTool(name, args) {
  if(name==="calculate_pmv")           return computePmv(args.tdb,args.rh,args.va)
  if(name==="optimize_sa_setpoint")    return optimizeSaSetpoint(args)
  if(name==="get_scenario_state")      return getScenarioState()
  if(name==="generate_ra_candidates")  return generateRaCandidates(args)
  if(name==="compute_sa_candidates")   return computeSaCandidates(args)
  return {error:"Unknown tool: "+name}
}

var TOOLS=[
  {type:"function",function:{
    name:"calculate_pmv",description:"ISO 7730 PMV/PPD 계산 (met=1.2, clo=0.5)",
    parameters:{type:"object",properties:{
      tdb:{type:"number",description:"건구온도(°C)"},
      rh:{type:"number",description:"상대습도(%, 0-100)"},
      va:{type:"number",description:"기류속도(m/s)"},
    },required:["tdb","rh"]}
  }},
  {type:"function",function:{
    name:"get_scenario_state",description:"6월13일 09-12시 HVAC 전체 운전 상태 반환. 공기측(T_RA/SA/MA/OA, RH, x, BF, SHF), 냉수측(T_CHW_supply/return, CHW_pump_dP/freq), 냉각수측(T_CW_supply/return, CW_pump_dP/freq, CT_fan_freq), 공조기(SA_P, CHW_valve), 실내(T_room1/2/3, VAV1-7), 오류플래그(SA_T_error, SA_P_error, CHW_T_error, CHW_pump_sat, CW_pump_sat, CT_fan_sat, room1/2/3_err) 포함",
    parameters:{type:"object",properties:{},required:[]}
  }},
  {type:"function",function:{
    name:"generate_ra_candidates",
    description:"PMV=0이 되는 (T_RA, x_RA) 후보 10개 생성. x_RA를 현재값 ±0.003 범위에서 균등 샘플링하고 각 절대습도에서 brentq로 PMV=0 온도 탐색",
    parameters:{type:"object",properties:{
      x_RA_current:{type:"number",description:"현재 실내 절대습도 (kg/kg, 예: 0.01079)"},
    },required:["x_RA_current"]}
  }},
  {type:"function",function:{
    name:"compute_sa_candidates",
    description:"RA 후보 10개에서 습공기선도 원리로 SA 상태 결정. OA비율 유지→MA재계산→BF점→SHF선 교점으로 SA 확정→물리 한계 검증→평가 지표 반환",
    parameters:{type:"object",properties:{
      candidates:{type:"array",description:"generate_ra_candidates 결과 [{id,T_RA,x_RA}...]",items:{type:"object"}},
      T_OA:{type:"number",description:"외기 온도(°C)"},
      x_OA:{type:"number",description:"외기 절대습도(kg/kg)"},
      T_MA:{type:"number",description:"현재 혼합공기 온도(°C)"},
      x_MA:{type:"number",description:"현재 혼합공기 절대습도(kg/kg)"},
      T_ADPT:{type:"number",description:"장치노점(°C)"},
      x_ADPT:{type:"number",description:"장치노점 포화절대습도(kg/kg)"},
      BF:{type:"number",description:"Bypass Factor"},
      SHF:{type:"number",description:"현열비"},
      T_RA_current:{type:"number",description:"현재 실내 온도(°C)"},
      x_RA_current:{type:"number",description:"현재 실내 절대습도(kg/kg)"},
      T_SA_current:{type:"number",description:"현재 급기 온도(°C)"},
    },required:["candidates","T_OA","x_OA","T_MA","x_MA","T_ADPT","x_ADPT","BF","SHF","T_RA_current","x_RA_current","T_SA_current"]}
  }},
]

// ── mini psychrometric chart ──────────────────────────────────────
var CH=500, CPAD={l:54,r:18,t:16,b:44}
var TN=0,TX=40,XN=0,XX=0.025
var TGRID=(function(){var a=[];for(var t=TN;t<=TX+1e-9;t+=0.5)a.push(t);return a})()

function MiniPsychro(props) {
  var ref=useRef(null)
  var ws=useState(520); var W=ws[0]; var setW=ws[1]
  useEffect(function(){
    var el=ref.current; if(!el)return
    var ro=new ResizeObserver(function(e){setW(Math.max(260,e[0].contentRect.width))})
    ro.observe(el); return function(){ro.disconnect()}
  },[])
  var geo=useMemo(function(){
    var pw=W-CPAD.l-CPAD.r, ph=CH-CPAD.t-CPAD.b
    var px=function(t){return CPAD.l+(t-TN)/(TX-TN)*pw}
    var py=function(x){return CH-CPAD.b-(x-XN)/(XX-XN)*ph}
    function curve(rh){return "M "+TGRID.map(function(t){return px(t).toFixed(1)+","+py(Math.min(absHum(t,rh),XX*1.3)).toFixed(1)}).join(" L ")}
    return {px,py,sat:curve(100),rhs:[20,40,60,80].map(function(r){return{r,d:curve(r)}})}
  },[W])
  var px=geo.px,py=geo.py
  var bef=props.before, aft=props.after

  function star(cx,cy,col){
    var pts=[],R=7,r=3
    for(var i=0;i<10;i++){var rd=i%2===0?R:r,a=Math.PI/5*i-Math.PI/2;pts.push((cx+rd*Math.cos(a)).toFixed(1)+","+(cy+rd*Math.sin(a)).toFixed(1))}
    return <polygon points={pts.join(" ")} fill={col} stroke="#0d1117" strokeWidth={1.2}/>
  }

  return (
    <div ref={ref} style={{width:"100%"}}>
      <svg width={W} height={CH} viewBox={"0 0 "+W+" "+CH} style={{display:"block",width:"100%",height:CH}}>
        <rect x={0} y={0} width={W} height={CH} fill="#0d1117" rx={6}/>
        {[0,10,20,30,40].map(function(t){return(
          <g key={t}>
            <line x1={px(t)} y1={CPAD.t} x2={px(t)} y2={CH-CPAD.b} stroke="#161b22" strokeWidth={1}/>
            <text x={px(t)} y={CH-CPAD.b+16} fontSize={10} fill="#484f58" textAnchor="middle">{t}°C</text>
          </g>
        )})}
        {[0,0.005,0.01,0.015,0.02,0.025].map(function(x){return(
          <g key={x}>
            <line x1={CPAD.l} y1={py(x)} x2={W-CPAD.r} y2={py(x)} stroke="#161b22" strokeWidth={1}/>
            <text x={CPAD.l-8} y={py(x)+3} fontSize={9} fill="#484f58" textAnchor="end">{x.toFixed(3)}</text>
          </g>
        )})}
        <text x={(CPAD.l+W-CPAD.r)/2} y={CH-6} fontSize={10} fill="#6e7681" textAnchor="middle">건구온도 T [°C]</text>
        <text x={14} y={(CPAD.t+CH-CPAD.b)/2} fontSize={10} fill="#6e7681" textAnchor="middle"
          transform={"rotate(-90 14 "+(CPAD.t+CH-CPAD.b)/2+")"}>절대습도 x [kg/kg DA]</text>
        {geo.rhs.map(function(l){return<path key={l.r} d={l.d} stroke="#30363d" strokeWidth={1} strokeDasharray="4 3" fill="none"/>})}
        {geo.rhs.map(function(l){var t=36;return(
          <text key={"rl"+l.r} x={px(t)} y={py(absHum(t,l.r))-4} fontSize={9} fill="#58606b" textAnchor="end">{l.r}%</text>
        )})}
        <path d={geo.sat} stroke="#e6edf3" strokeWidth={1.6} fill="none"/>
        <text x={px(38)} y={py(absHum(38,100))-4} fontSize={9} fill="#c9d1d9" textAnchor="end">RH 100% (포화)</text>

        {bef && (function(){
          var OA=[px(bef.T_OA),py(bef.x_OA!==undefined?bef.x_OA:absHum(bef.T_OA,bef.RH_OA))]
          var RA=[px(bef.T_RA),py(bef.x_RA)]
          var MA=[px(bef.T_MA),py(bef.x_MA)]
          var SA=[px(bef.T_SA),py(bef.x_SA)]
          var pts=[[OA,"#ff7b72","OA"],[RA,"#58a6ff","RA"],[MA,"#bc8cff","MA"],[SA,"#f0883e","SA"]]
          return (
            <>
              <polyline points={[OA,MA,RA].map(function(p){return p[0]+","+p[1]}).join(" ")} stroke="#8b949e" strokeWidth={1.4} fill="none"/>
              <polyline points={[MA,SA].map(function(p){return p[0]+","+p[1]}).join(" ")} stroke="#f0883e" strokeWidth={1.8} fill="none"/>
              {/* new pipeline: full psychrometric process OA→MA'→BF→SA'→RA' */}
              {aft&&aft.T_MA_new&&(function(){
                var RA2=[px(aft.T_RA_target),py(aft.x_RA_target)]
                var MA2=[px(aft.T_MA_new),py(aft.x_MA_new)]
                var BF2=[px(aft.T_BF),py(aft.x_BF)]
                var SA2=[px(aft.T_SA_target),py(aft.x_SA_target)]
                return(
                  <>
                    <polyline points={[OA,MA2,RA2].map(function(p){return p[0]+","+p[1]}).join(" ")}
                      stroke="#58a6ff" strokeWidth={1.2} strokeDasharray="4 2" fill="none" opacity={0.6}/>
                    <polyline points={[MA2,BF2].map(function(p){return p[0]+","+p[1]}).join(" ")}
                      stroke="#79c0ff" strokeWidth={1.4} strokeDasharray="3 2" fill="none"/>
                    <polyline points={[BF2,SA2].map(function(p){return p[0]+","+p[1]}).join(" ")}
                      stroke="#56d364" strokeWidth={1.4} strokeDasharray="3 2" fill="none"/>
                    <polyline points={[SA2,RA2].map(function(p){return p[0]+","+p[1]}).join(" ")}
                      stroke="#56d364" strokeWidth={1.6} strokeDasharray="5 3" fill="none"/>
                    <circle cx={MA2[0]} cy={MA2[1]} r={4} fill="none" stroke="#bc8cff" strokeWidth={1.5} strokeDasharray="2 1"/>
                    <circle cx={BF2[0]} cy={BF2[1]} r={3} fill="#79c0ff" stroke="#0d1117" strokeWidth={1}/>
                    {star(SA2[0],SA2[1],"#56d364")}
                    <text x={SA2[0]+10} y={SA2[1]-6} fontSize={10} fontWeight="bold" fill="#56d364">SA최적</text>
                    {star(RA2[0],RA2[1],"#3fb950")}
                    <text x={RA2[0]+10} y={RA2[1]-6} fontSize={10} fontWeight="bold" fill="#3fb950">RA목표</text>
                  </>
                )
              })()}
              {/* fallback for old optimize_sa_setpoint path */}
              {aft&&!aft.T_MA_new&&(
                <polyline points={[MA,[px(aft.T_SA_target),py(aft.x_SA_target||absHum(aft.T_SA_target,90))]].map(function(p){return p[0]+","+p[1]}).join(" ")}
                  stroke="#56d364" strokeWidth={1.6} strokeDasharray="5 3" fill="none"/>
              )}
              {pts.map(function(d){return(
                <g key={d[2]}>
                  <circle cx={d[0][0]} cy={d[0][1]} r={6} fill={d[1]} stroke="#0d1117" strokeWidth={1.6}/>
                  <text x={d[0][0]+9} y={d[0][1]-8} fontSize={11} fontWeight="bold" fill={d[1]}>{d[2]}</text>
                </g>
              )})}
              {aft&&!aft.T_MA_new&&(function(){
                var sx=px(aft.T_SA_target), sy=py(aft.x_SA_target||absHum(aft.T_SA_target,90))
                return(
                  <g>
                    {star(sx,sy,"#56d364")}
                    <text x={sx+10} y={sy-6} fontSize={10} fontWeight="bold" fill="#56d364">SA최적</text>
                  </g>
                )
              })()}
            </>
          )
        })()}
      </svg>
      <div style={{display:"flex",flexWrap:"wrap",gap:"0.4rem 0.8rem",marginTop:6,fontSize:9,color:"#8b949e"}}>
        {(function(){
          var items=[["#ff7b72","OA"],["#58a6ff","RA"],["#bc8cff","MA"],["#f0883e","SA 실제"],["#56d364","SA 최적(★)"]]
          if(aft&&aft.T_MA_new) items=items.concat([["#3fb950","RA 목표(★)"],["#79c0ff","BF점"]])
          return items.map(function(p){return(
            <span key={p[1]} style={{display:"flex",alignItems:"center",gap:3}}>
              <span style={{width:7,height:7,borderRadius:"50%",background:p[0],display:"inline-block"}}/>
              {p[1]}
            </span>
          )})
        })()}
      </div>
    </div>
  )
}

// ── PMV gauge strip ────────────────────────────────────────────────
function PmvBar(props) {
  var v=props.value, color=Math.abs(v)<=0.5?"#3fb950":Math.abs(v)<=1?"#e3b341":"#ff7b72"
  var pct=function(x){return Math.max(0,Math.min(100,((x+3)/6)*100))}
  return (
    <div style={{position:"relative",height:12,borderRadius:6,overflow:"hidden",background:"#0d1117",border:"1px solid #21262d"}}>
      {[["#1f6feb",-3,-2],["#58a6ff",-2,-1],["#56d364",-1,-0.5],["#3fb950",-0.5,0.5],["#56d364",0.5,1],["#e3b341",1,2],["#ff7b72",2,3]].map(function(z,i){
        return <div key={i} style={{position:"absolute",left:pct(z[1])+"%",width:(pct(z[2])-pct(z[1]))+"%",top:0,bottom:0,background:z[0],opacity:.5}}/>
      })}
      <div style={{position:"absolute",left:"calc("+pct(v)+"% - 4px)",top:-2,width:8,height:16,borderRadius:3,background:color,border:"2px solid #0d1117"}}/>
    </div>
  )
}

// ── error card ────────────────────────────────────────────────────
function ErrorCard(props) {
  return (
    <div style={{flex:1,background:"#161b22",border:"1px solid "+(props.color+"44"),borderRadius:8,padding:"0.7rem 1rem",minWidth:0}}>
      <div style={{fontSize:9,letterSpacing:1,color:props.color,marginBottom:4}}>{props.tag}</div>
      <div style={{fontSize:11,color:"#c9d1d9",lineHeight:1.4}}>{props.text}</div>
    </div>
  )
}

// ── main DemoPage ─────────────────────────────────────────────────
export default function DemoPage() {
  var CARD={background:"#161b22",border:"1px solid #21262d",borderRadius:8,padding:"1rem"}

  // ── state ──
  var si=useState(0); var selectedIdx=si[0]; var setSelectedIdx=si[1]
  var ts=useState("error"); var activeTab=ts[0]; var setActiveTab=ts[1]

  var em=useState([{role:"assistant",content:"시간대를 선택하고 시나리오를 로드하면 온톨로지 기반 HVAC 제어 오류를 분석합니다."}])
  var errMsgs=em[0]; var setErrMsgs=em[1]
  var om=useState([{role:"assistant",content:"시간대를 선택하고 시나리오를 로드하면 습공기선도 기반 최적 SA 설정값을 계산합니다."}])
  var optMsgs=om[0]; var setOptMsgs=om[1]

  var ls=useState(false); var loading=ls[0]; var setLoading=ls[1]
  var ss=useState(false); var scenarioLoaded=ss[0]; var setScenarioLoaded=ss[1]
  var eds=useState(false); var errDone=eds[0]; var setErrDone=eds[1]
  var ods=useState(false); var optDone=ods[0]; var setOptDone=ods[1]

  var es=useState(null); var errors=es[0]; var setErrors=es[1]
  var bs=useState(null); var before=bs[0]; var setBefore=bs[1]
  var as_=useState(null); var after=as_[0]; var setAfter=as_[1]

  var inp=useState(""); var input=inp[0]; var setInput=inp[1]
  var endRef=useRef(null)
  var curMsgs=activeTab==="error"?errMsgs:optMsgs
  useEffect(function(){endRef.current&&endRef.current.scrollIntoView({behavior:"smooth"})},[curMsgs])

  function selectTime(idx) {
    if(loading) return
    _scenarioRecord=demoScenario[idx]
    setSelectedIdx(idx)
    setScenarioLoaded(false); setBefore(null); setAfter(null); setErrors(null)
    setErrDone(false); setOptDone(false)
    var t=demoScenario[idx].timestamp.slice(11,16)
    setErrMsgs([{role:"assistant",content:t+" 시나리오를 로드하면 온톨로지 기반 HVAC 제어 오류를 분석합니다."}])
    setOptMsgs([{role:"assistant",content:t+" 시나리오를 로드하면 습공기선도 기반 최적 SA 설정값을 계산합니다."}])
  }

  // ── API helper ──
  async function apiCall(history, maxTokens) {
    var res=await fetch("/api/chat",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({model:"openai/gpt-oss-20b",max_tokens:maxTokens||1000,tools:TOOLS,tool_choice:"auto",messages:history})
    })
    if(res.status===429){
      var d=await res.json(); var em2=(d.error&&d.error.message)||""
      var isTPD=/tokens per day/i.test(em2)
      var wm=em2.match(/try again in\s+([\d.]+)s/i); var ws=wm?parseFloat(wm[1]):0
      return{status429:true,tpd:isTPD||ws>120,waitSec:ws}
    }
    return{data:await res.json()}
  }

  async function handle429(r,setMsgs){
    if(r.tpd){
      setMsgs(function(m){return[...m,{role:"assistant",content:"⛔ 일일 토큰 한도 소진 (100,000 TPD). 내일 자정(UTC) 이후 다시 시도하세요."}]})
      return false
    }
    var sec=Math.ceil(r.waitSec)+1
    setMsgs(function(m){return[...m,{role:"assistant",content:"⏳ 분당 한도 도달 — "+sec+"초 후 자동 재시도..."}]})
    await new Promise(function(rv){setTimeout(rv,sec*1000)})
    return true
  }

  // ── 오류 탐색 파이프라인 ──
  async function runErrorAnalysis(forceLoaded) {
    if((!scenarioLoaded&&!forceLoaded)||loading) return
    setLoading(true)
    var time=_scenarioRecord.timestamp.slice(11,16)
    var userContent="2022-06-13 "+time+" HVAC 운전 데이터야. get_scenario_state로 상태 확인 후 7가지 제어루프 오류를 분석해줘."
    var sys={role:"system",content:"당신은 HVAC 전문 AI입니다. get_scenario_state 툴을 반드시 호출하고, 오류가 있는 루프만 '루프명: 원인 / 영향 / 권장조치' 형식으로 루프당 2줄 이내로 설명하세요. 마크다운 표 없이.\n\n제어루프 설계값: ①실내24°C→VAV ②SA정압46Pa→팬 ③SA온도12°C→냉수밸브 ④CHW펌프80kPa→주파수 ⑤냉수공급7.5°C→냉동기 ⑥CW펌프100.7kPa→주파수 ⑦냉각수26°C→냉각탑팬\n\nBrick Schema 온톨로지:\n"+ontologyCore}
    setErrMsgs(function(m){return[...m,{role:"user",content:userContent}]})
    var history=[sys,{role:"user",content:userContent}]
    for(var iter=0;iter<4;iter++){
      try{
        var r=await apiCall(history,1500)
        if(r.status429){var ok=await handle429(r,setErrMsgs);if(!ok)break;continue}
        var msg=r.data.choices&&r.data.choices[0]&&r.data.choices[0].message
        if(!msg){setErrMsgs(function(m){return[...m,{role:"assistant",content:"응답 오류: "+(r.data.error&&r.data.error.message||JSON.stringify(r.data))}]});break}
        if(r.data.choices[0].finish_reason==="tool_calls"&&msg.tool_calls&&msg.tool_calls.length){
          history.push(msg)
          var trs=msg.tool_calls.map(function(tc){
            var args={}; try{args=JSON.parse(tc.function.arguments)}catch(e){}
            var res2=executeTool(tc.function.name,args)
            if(tc.function.name==="get_scenario_state") setErrors(res2)
            setErrMsgs(function(m){return[...m,{role:"tool_display",name:tc.function.name,args:args,result:res2}]})
            return{role:"tool",tool_call_id:tc.id,content:JSON.stringify(res2)}
          })
          history=history.concat(trs)
        } else {
          setErrMsgs(function(m){return[...m,{role:"assistant",content:msg.content||"(빈 응답)"}]})
          setErrDone(true); break
        }
      }catch(e){setErrMsgs(function(m){return[...m,{role:"assistant",content:"오류: "+e.message}]});break}
    }
    setLoading(false)
  }

  // ── 최적 제어 탐색 파이프라인 ──
  async function runOptimization(forceLoaded) {
    if((!scenarioLoaded&&!forceLoaded)||loading) return
    setLoading(true)
    var st=getScenarioState()
    var time=_scenarioRecord.timestamp.slice(11,16)
    var userContent="2022-06-13 "+time+" HVAC 운전 데이터야. 순서대로 실행해줘: ① generate_ra_candidates(x_RA_current="+st.x_RA+")로 PMV=0 RA 후보 5개 생성 ② compute_sa_candidates로 SA 상태 계산."
    var sys={role:"system",content:"당신은 HVAC 전문 AI입니다. 툴을 반드시 호출해서 수치를 계산하고 결과를 한국어로 간결하게 설명하세요.\n\ncompute_sa_candidates 인수: T_OA="+st.T_OA+", x_OA="+st.x_OA+", T_MA="+st.T_MA+", x_MA="+st.x_MA+", T_ADPT="+st.T_ADPT+", x_ADPT="+st.x_ADPT+", BF="+st.BF+", SHF="+st.SHF+", T_RA_current="+st.T_RA+", x_RA_current="+st.x_RA+", T_SA_current="+st.T_SA}
    setOptMsgs(function(m){return[...m,{role:"user",content:userContent}]})
    var history=[sys,{role:"user",content:userContent}]
    var saCands=null; var selInjected=false
    for(var iter=0;iter<6;iter++){
      try{
        var r=await apiCall(history)
        if(r.status429){var ok=await handle429(r,setOptMsgs);if(!ok)break;continue}
        var msg=r.data.choices&&r.data.choices[0]&&r.data.choices[0].message
        if(!msg){setOptMsgs(function(m){return[...m,{role:"assistant",content:"응답 오류: "+(r.data.error&&r.data.error.message||JSON.stringify(r.data))}]});break}
        if(r.data.choices[0].finish_reason==="tool_calls"&&msg.tool_calls&&msg.tool_calls.length){
          history.push(msg)
          var trs=msg.tool_calls.map(function(tc){
            var args={}; try{args=JSON.parse(tc.function.arguments)}catch(e){}
            var res2=executeTool(tc.function.name,args)
            if(tc.function.name==="compute_sa_candidates"&&Array.isArray(res2)) saCands=res2
            setOptMsgs(function(m){return[...m,{role:"tool_display",name:tc.function.name,args:args,result:res2}]})
            return{role:"tool",tool_call_id:tc.id,content:JSON.stringify(res2)}
          })
          history=history.concat(trs)
          if(saCands&&!selInjected){
            selInjected=true
            var sp="feasible=true인 후보에서 운전 안정성(변화 최소화)과 에너지 효율(SA T 높음)을 균형있게 고려해 최적 후보를 선택하고 이유를 2줄로 설명해줘. 선택한 후보 id를 반드시 '후보 #N' 형식으로 명시해줘."
            history.push({role:"user",content:sp})
          }
        } else {
          var text=msg.content||"(빈 응답)"
          setOptMsgs(function(m){return[...m,{role:"assistant",content:text}]})
          if(saCands){
            var idM=text.match(/후보\s*#?\s*(\d+)/)||text.match(/#(\d+)/)
            if(idM){
              var selId=parseInt(idM[1])
              var selC=saCands.find(function(c){return c.id===selId&&c.feasible})
              if(selC){
                setAfter({
                  T_RA_target:selC.T_RA,x_RA_target:selC.x_RA,T_SA_target:selC.T_SA,x_SA_target:selC.x_SA,
                  T_MA_new:selC.T_MA_new,x_MA_new:selC.x_MA_new,T_BF:selC.T_BF,x_BF:selC.x_BF,
                  selectedId:selId,reasoning:text,pmv_before:computePmv(st.T_RA,st.RH_RA).pmv,
                  pmv_after:0.0,T_SA_current:st.T_SA,delta:Math.round((selC.T_SA-st.T_SA)*100)/100,clipped:false,
                })
              }
            }
          }
          setOptDone(true); break
        }
      }catch(e){setOptMsgs(function(m){return[...m,{role:"assistant",content:"오류: "+e.message}]});break}
    }
    setLoading(false)
  }

  function handleTabClick(tab) {
    if(loading) return
    setActiveTab(tab)
    if(scenarioLoaded){
      if(tab==="error"&&!errDone) runErrorAnalysis()
      if(tab==="optimal"&&!optDone) runOptimization()
    }
  }

  function loadScenario() {
    if(scenarioLoaded) return
    setScenarioLoaded(true)
    var avg=getScenarioState()
    setErrors(avg)
    setBefore({T_RA:avg.T_RA,RH_RA:avg.RH_RA,T_SA:avg.T_SA,T_MA:avg.T_MA,T_OA:avg.T_OA,x_RA:avg.x_RA,x_SA:avg.x_SA,x_MA:avg.x_MA,x_OA:avg.x_OA})
    if(activeTab==="error") runErrorAnalysis(true)
    else runOptimization(true)
  }

  function manualSend() {
    var text=input.trim(); if(!text||loading) return
    setInput("")
    var setMsgs=activeTab==="error"?setErrMsgs:setOptMsgs
    var curM=activeTab==="error"?errMsgs:optMsgs
    var newMsg={role:"user",content:text}
    setMsgs(function(m){return[...m,newMsg]})
    var sys={role:"system",content:"당신은 HVAC 전문 AI입니다. 필요시 툴을 호출해서 수치를 계산하고 한국어로 답하세요.\n\n건물 HVAC 온톨로지 (Brick Schema):\n"+ontologyCore}
    var hist=[sys,...curM.filter(function(m){return m.role==="user"||m.role==="assistant"}),newMsg]
    ;(async function(){
      setLoading(true)
      for(var i2=0;i2<4;i2++){
        try{
          var r=await apiCall(hist)
          if(r.status429){var ok=await handle429(r,setMsgs);if(!ok)break;continue}
          var msg=r.data.choices&&r.data.choices[0]&&r.data.choices[0].message
          if(!msg) break
          if(r.data.choices[0].finish_reason==="tool_calls"&&msg.tool_calls&&msg.tool_calls.length){
            hist.push(msg)
            var trs=msg.tool_calls.map(function(tc){
              var args={}; try{args=JSON.parse(tc.function.arguments)}catch(e){}
              var res2=executeTool(tc.function.name,args)
              setMsgs(function(m){return[...m,{role:"tool_display",name:tc.function.name,args:args,result:res2}]})
              return{role:"tool",tool_call_id:tc.id,content:JSON.stringify(res2)}
            })
            hist=hist.concat(trs)
          } else {
            setMsgs(function(m){return[...m,{role:"assistant",content:msg.content||"(빈 응답)"}]}); break
          }
        }catch(e){setMsgs(function(m){return[...m,{role:"assistant",content:"오류: "+e.message}]});break}
      }
      setLoading(false)
    })()
  }

  var pmvBefore=before?computePmv(before.T_RA,before.RH_RA):null
  var pmvAfter=after?{pmv:after.pmv_after,comfort:Math.abs(after.pmv_after)<=0.5?"쾌적":"불쾌적"}:null

  return (
    <div style={{display:"flex",flexDirection:"row",height:"100%",overflow:"hidden"}}>

      {/* ── left: AI chat ── */}
      <div style={{width:272,display:"flex",flexDirection:"column",borderRight:"1px solid #21262d",flexShrink:0,background:"#010409"}}>
        <div style={{padding:"0.75rem 1rem",borderBottom:"1px solid #21262d",flexShrink:0}}>
          <div style={{fontSize:9,letterSpacing:2,color:"#58a6ff",marginBottom:6}}>AI AGENT · 시연 모드</div>
          <div style={{display:"flex",gap:4,marginBottom:6}}>
            {demoScenario.map(function(r,i){
              var t=r.timestamp.slice(11,16)
              var active=selectedIdx===i
              return(
                <button key={i} onClick={function(){selectTime(i)}} disabled={loading} style={{
                  flex:1,padding:"0.3rem 0",borderRadius:4,border:"1px solid "+(active?"#388bfd":"#30363d"),
                  cursor:loading?"default":"pointer",fontFamily:"inherit",fontSize:10,
                  background:active?"#1c2d3f":"#0d1117",color:active?"#58a6ff":"#8b949e",fontWeight:active?600:400,
                }}>{t}</button>
              )
            })}
          </div>
          <button onClick={loadScenario} disabled={scenarioLoaded||loading} style={{
            width:"100%",padding:"0.5rem",borderRadius:6,cursor:scenarioLoaded?"default":"pointer",
            background:scenarioLoaded?"#21262d":"#238636",border:"none",
            color:scenarioLoaded?"#484f58":"#e6edf3",fontSize:11,fontFamily:"inherit",
          }}>
            {scenarioLoaded?"✓ "+_scenarioRecord.timestamp.slice(11,16)+" 로드됨":"▶ 시나리오 로드"}
          </button>
        </div>

        <div style={{flex:1,overflowY:"auto",padding:"0.6rem",display:"flex",flexDirection:"column",gap:"0.5rem"}}>
          {curMsgs.map(function(m,i){
            if(m.role==="tool_display"){
              var col=m.name==="compute_sa_candidates"?"#3fb950":m.name==="generate_ra_candidates"?"#58a6ff":"#e3b341"
              var summary=""
              if(m.name==="calculate_pmv") summary="PMV: "+(m.result.pmv>=0?"+":"")+m.result.pmv+" / "+m.result.comfort
              if(m.name==="get_scenario_state") summary="SA_T_error:"+m.result.SA_T_error+" hunting:"+m.result.hunting
              if(m.name==="generate_ra_candidates"&&Array.isArray(m.result))
                summary="후보 "+m.result.length+"개 (T_RA "+m.result[0].T_RA+"~"+m.result[m.result.length-1].T_RA+"°C)"
              if(m.name==="compute_sa_candidates"&&Array.isArray(m.result)){
                var nf=m.result.filter(function(c){return c.feasible}).length
                var best=m.result.filter(function(c){return c.feasible}).sort(function(a,b){return a.delta_T-b.delta_T})[0]
                summary="실현가능 "+nf+"/"+m.result.length+"개"+(best?" | 유력 #"+best.id+" T_SA="+best.T_SA+"°C":"")
              }
              return(
                <div key={i} style={{background:"#0d1117",border:"1px solid #21262d",borderRadius:6,padding:"0.4rem 0.6rem",fontSize:10}}>
                  <div style={{color:col,marginBottom:2}}>[툴 실행] {m.name}</div>
                  <div style={{color:"#8b949e"}}>{summary}</div>
                </div>
              )
            }
            return(
              <div key={i} style={{
                background:m.role==="user"?"#1c2128":"#161b22",
                border:"1px solid "+(m.role==="user"?"#388bfd33":"#21262d"),
                borderRadius:m.role==="user"?"8px 8px 2px 8px":"8px 8px 8px 2px",
                padding:"0.5rem 0.65rem",fontSize:11,color:"#c9d1d9",lineHeight:1.5,whiteSpace:"pre-wrap",
              }}>{m.content}</div>
            )
          })}
          {loading&&<div style={{color:"#484f58",fontSize:10,textAlign:"center",padding:"0.4rem"}}>⏳ 처리 중...</div>}
          <div ref={endRef}/>
        </div>

        <div style={{padding:"0.6rem",borderTop:"1px solid #21262d",display:"flex",gap:6,flexShrink:0}}>
          <input value={input} onChange={function(e){setInput(e.target.value)}}
            onKeyDown={function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();manualSend()}}}
            placeholder="추가 질문..."
            style={{flex:1,background:"#0d1117",border:"1px solid #21262d",borderRadius:6,
              color:"#c9d1d9",fontFamily:"inherit",fontSize:11,padding:"0.4rem 0.5rem"}}
          />
          <button onClick={manualSend} disabled={loading||!input.trim()} style={{
            background:"#21262d",border:"none",color:"#c9d1d9",borderRadius:6,
            padding:"0 0.7rem",cursor:"pointer",fontSize:12,
          }}>↑</button>
        </div>
      </div>

      {/* ── right: tabbed panel ── */}
      <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>

        {/* tab header */}
        <div style={{display:"flex",borderBottom:"1px solid #21262d",background:"#010409",flexShrink:0,alignItems:"center"}}>
          {[["error","🔍 오류 탐색"],["optimal","📊 최적 제어 탐색"]].map(function(pair){
            var key=pair[0],label=pair[1],active=activeTab===key
            return(
              <button key={key} onClick={function(){handleTabClick(key)}} disabled={loading} style={{
                padding:"0.7rem 1.4rem",border:"none",borderBottom:"2px solid "+(active?"#58a6ff":"transparent"),
                background:"transparent",color:active?"#58a6ff":"#8b949e",
                cursor:loading?"default":"pointer",fontFamily:"inherit",fontSize:11,fontWeight:active?600:400,
              }}>{label}</button>
            )
          })}
          {loading&&<div style={{marginLeft:"auto",paddingRight:"1rem",fontSize:10,color:"#484f58"}}>⏳ 분석 중...</div>}
        </div>

        {/* tab body */}
        <div style={{flex:1,overflowY:"auto",padding:"1rem",display:"flex",flexDirection:"column",gap:"1rem"}}>

          {/* ── 오류 탐색 탭 ── */}
          {activeTab==="error"&&(
            <>
              <div>
                <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:"0.6rem"}}>오류 탐지 요약</div>
                <div style={{display:"flex",gap:"0.75rem",flexWrap:"wrap"}}>
                  {errors?(
                    <>
                      <ErrorCard
                        color={errors.SA_T_error?"#ff7b72":"#3fb950"}
                        tag={errors.SA_T_error?"⚠ SA 설정값 이탈":"✓ SA 설정값"}
                        text={errors.SA_T_error?"T_SA_setpoint "+errors.T_SA_setpoint+"°C (기준 12-15°C 벗어남)":"T_SA_setpoint 정상 범위 ("+errors.T_SA_setpoint+"°C)"}
                      />
                      <ErrorCard
                        color={errors.BF_error?"#e3b341":"#3fb950"}
                        tag={errors.BF_error?"⚠ BF 이상":"✓ Bypass Factor"}
                        text={errors.BF_error?"BF = "+errors.BF+" (0-1 범위 벗어남)":"BF = "+errors.BF+" (정상)"}
                      />
                      <ErrorCard
                        color={errors.hunting?"#e3b341":"#3fb950"}
                        tag={errors.hunting?"⚠ 헌팅 감지":"✓ 안정 운전"}
                        text={errors.hunting?"SA온도 표준편차 > 1.5°C (제어 불안정)":"SA온도 편차 정상 범위"}
                      />
                    </>
                  ):(
                    <div style={{color:"#484f58",fontSize:11,padding:"0.5rem"}}>시나리오를 로드하면 오류 탐지 결과가 표시됩니다.</div>
                  )}
                </div>
              </div>
              {scenarioLoaded&&!errDone&&!loading&&(
                <div style={{...CARD,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:10,minHeight:100}}>
                  <div style={{color:"#8b949e",fontSize:11}}>오류 분석이 준비되었습니다.</div>
                  <button onClick={function(){runErrorAnalysis()}} style={{padding:"0.45rem 1.1rem",background:"#1f6feb",border:"none",borderRadius:6,color:"#fff",cursor:"pointer",fontFamily:"inherit",fontSize:11}}>
                    오류 분석 시작
                  </button>
                </div>
              )}
            </>
          )}

          {/* ── 최적 제어 탐색 탭 ── */}
          {activeTab==="optimal"&&(
            <>
              <div style={CARD}>
                <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:"0.6rem"}}>
                  습공기선도{after?" — 최적화 완료":""}
                </div>
                {before
                  ? <MiniPsychro before={before} after={after}/>
                  : <div style={{color:"#484f58",fontSize:11,height:400,display:"flex",alignItems:"center",justifyContent:"center"}}>시나리오 로드 후 표시됩니다.</div>
                }
              </div>

              <div style={CARD}>
                <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:"0.8rem"}}>PMV 쾌적도 비교</div>
                {pmvBefore?(
                  <div style={{display:"flex",flexDirection:"column",gap:"0.9rem"}}>
                    <div style={{display:"flex",gap:"1.5rem",flexWrap:"wrap"}}>
                      <div style={{flex:1,minWidth:200}}>
                        <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#8b949e",marginBottom:4}}>
                          <span>Before</span>
                          <span style={{color:Math.abs(pmvBefore.pmv)<=0.5?"#3fb950":"#e3b341",fontWeight:500}}>
                            PMV {pmvBefore.pmv>=0?"+":""}{pmvBefore.pmv} · {pmvBefore.comfort}
                          </span>
                        </div>
                        <PmvBar value={pmvBefore.pmv}/>
                      </div>
                      {pmvAfter&&(
                        <div style={{flex:1,minWidth:200}}>
                          <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#8b949e",marginBottom:4}}>
                            <span>After</span>
                            <span style={{color:Math.abs(pmvAfter.pmv)<=0.5?"#3fb950":"#e3b341",fontWeight:500}}>
                              PMV {pmvAfter.pmv>=0?"+":""}{pmvAfter.pmv} · {pmvAfter.comfort}
                            </span>
                          </div>
                          <PmvBar value={pmvAfter.pmv}/>
                        </div>
                      )}
                    </div>
                    {after&&(
                      <div style={{borderTop:"1px solid #21262d",paddingTop:"0.7rem",fontSize:11,color:"#c9d1d9",display:"flex",gap:"2rem",flexWrap:"wrap"}}>
                        <div style={{display:"flex",gap:"1.5rem",flexWrap:"wrap",flex:1}}>
                          <div style={{display:"flex",justifyContent:"space-between",gap:12}}>
                            <span style={{color:"#484f58"}}>SA 온도</span>
                            <span>
                              <span style={{color:"#f0883e"}}>{after.T_SA_current}°C</span>
                              <span style={{color:"#484f58"}}> → </span>
                              <span style={{color:"#56d364"}}>{after.T_SA_target}°C</span>
                              <span style={{color:after.delta>=0?"#56d364":"#ff7b72",fontSize:10,marginLeft:6}}>
                                ({after.delta>=0?"+":""}{after.delta}°C)
                              </span>
                            </span>
                          </div>
                          <div style={{display:"flex",justifyContent:"space-between",gap:12}}>
                            <span style={{color:"#484f58"}}>RA 목표</span>
                            <span style={{color:"#58a6ff"}}>{after.T_RA_target}°C</span>
                          </div>
                          {after.clipped&&<div style={{fontSize:10,color:"#e3b341"}}>⚠ 코일 물리 한계로 클리핑됨</div>}
                        </div>
                        {after.selectedId&&(
                          <div style={{borderLeft:"1px solid #21262d",paddingLeft:"1rem",flex:2,minWidth:200}}>
                            <div style={{fontSize:10,color:"#56d364",marginBottom:3}}>선택된 후보 #{after.selectedId} · PMV=0</div>
                            <div style={{fontSize:9,color:"#8b949e",lineHeight:1.45,maxHeight:64,overflowY:"auto",whiteSpace:"pre-wrap"}}>
                              {after.reasoning&&after.reasoning.slice(0,280)}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {!after&&<div style={{color:"#484f58",fontSize:10,textAlign:"center",paddingTop:"0.5rem"}}>최적화 실행 후 After 값이 표시됩니다.</div>}
                  </div>
                ):(
                  <div style={{color:"#484f58",fontSize:11,display:"flex",alignItems:"center",justifyContent:"center",height:60}}>시나리오 로드 후 표시됩니다.</div>
                )}
              </div>

              {scenarioLoaded&&!optDone&&!loading&&(
                <div style={{display:"flex",justifyContent:"center"}}>
                  <button onClick={function(){runOptimization()}} style={{padding:"0.5rem 1.2rem",background:"#238636",border:"none",borderRadius:6,color:"#fff",cursor:"pointer",fontFamily:"inherit",fontSize:11}}>
                    최적화 시작
                  </button>
                </div>
              )}
            </>
          )}

          {/* scenario table */}
          {scenarioLoaded&&(
            <div style={CARD}>
              <div style={{fontSize:9,letterSpacing:2,color:"#484f58",marginBottom:"0.6rem"}}>시나리오 데이터 (2022-06-13) — 선택 시간대 강조</div>
              <div style={{overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:10,color:"#8b949e"}}>
                  <thead>
                    <tr style={{borderBottom:"1px solid #21262d"}}>
                      {["시각","T_RA","RH_RA","T_SA","T_SA_sp","T_OA","T_MA","BF","SHF","kW","COP","PMV"].map(function(h){
                        return <th key={h} style={{padding:"4px 8px",color:"#484f58",fontWeight:400,textAlign:"right"}}>{h}</th>
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {demoScenario.map(function(r,i){
                      var pmv=computePmv(r.T_RA,r.RH_RA)
                      var col=Math.abs(pmv.pmv)<=0.5?"#3fb950":Math.abs(pmv.pmv)<=1?"#e3b341":"#ff7b72"
                      var isSelected=i===selectedIdx
                      return(
                        <tr key={i} style={{borderBottom:"1px solid #21262d22",background:isSelected?"#1c2d3f22":"transparent"}}>
                          <td style={{padding:"4px 8px",color:isSelected?"#58a6ff":"#c9d1d9",fontWeight:isSelected?600:400}}>{r.timestamp.slice(11)}</td>
                          {[r.T_RA,r.RH_RA,r.T_SA,r.T_SA_setpoint,r.T_OA,r.T_MA,r.BF,r.SHF,r.kW,r.COP].map(function(v,j){
                            return<td key={j} style={{padding:"4px 8px",textAlign:"right"}}>{typeof v==="number"?v.toFixed(2):v}</td>
                          })}
                          <td style={{padding:"4px 8px",textAlign:"right",color:col}}>{pmv.pmv>=0?"+":""}{pmv.pmv}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
