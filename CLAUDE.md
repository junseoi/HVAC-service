# hvac-sim 프로젝트

React + Vite HVAC 시뮬레이션 대시보드. Groq API(llama-3.3-70b-versatile)를 AI 에이전트로 사용.

## 주요 파일

| 파일 | 설명 |
|------|------|
| `src/components/DemoPage.jsx` | 메인 컴포넌트 (전체 로직 포함) |
| `src/data/demo_scenario.json` | 시나리오 데이터 (2022-06-13 09:00~12:00, 4레코드) |
| `src/data/ontology_core.txt` | Brick Schema HVAC 온톨로지 |
| `vite.config.js` | `/api/chat` → Groq API 프록시 설정 |

## 시나리오 데이터 평균 (2022-06-13)

```
T_RA=22.59°C  x_RA=0.010894 kg/kg  RH_RA≈63.6%
T_SA=14.01°C  x_SA≈0.009    kg/kg
T_MA=23.09°C  x_MA=0.01093  kg/kg
T_OA=23.56°C  x_OA=0.01106  kg/kg
T_ADPT=8.39°C  BF=0.383  SHF=0.6426
PMV_before: -0.49 ~ -0.61 (과냉각 상태)
```

## PMV 계산 (ISO 7730)

```javascript
// computePmvPa(tdb, pa, va=0.1) — pa는 Pa 단위
// computePmv(tdb, rh, va=0.1)   — rh는 % 단위 (내부에서 pa 변환)

var icl = 0.5 * 0.155   // CLO → m²K/W 변환 필수 (0.5 그대로 쓰면 PMV +1.5 오류)
// fcl 분기: icl >= 0.078 → 1.05+0.645*icl, else 1.0+1.29*icl
// pa 변환: x*101325/(0.622+x)   (절대습도 kg/kg → Pa)
```

## 3툴 파이프라인 (습공기선도 최적화)

```
1. generate_ra_candidates(x_RA_current)
   - x_RA ±0.003 범위 10등분, 각 x에서 brentq로 PMV=0 T_RA 탐색
   - 반환: [{id, T_RA, x_RA}, ...]

2. compute_sa_candidates({candidates, T_OA, x_OA, T_MA, x_MA, T_ADPT, x_ADPT, BF, SHF, T_RA_current, x_RA_current, T_SA_current})
   - OA비율 r = (T_MA-T_RA)/(T_OA-T_RA) 고정
   - slope = SHF*2501/((1-SHF)*1.006)   ← 스펙과 반대 방향이었음, 이게 맞음
   - SA: x_SA=x_BF, T_SA=T_RA-slope*(x_RA-x_SA)
   - feasible = T_SA >= T_SAmin AND T_SA < T_RA
   - 반환: [{id, T_RA, x_RA, T_SA, x_SA, T_MA_new, x_MA_new, T_BF, x_BF, feasible, delta_T, ...}, ...]

3. AI 선택 (send 루프 내 자동 처리)
   - compute_sa_candidates 직후 selPrompt 주입: "후보 #N 형식으로 명시"
   - AI 응답에서 /후보\s*#?\s*(\d+)/ 파싱 → after 상태 설정
```

## x값 단위 주의

모든 x 값은 **kg/kg** (예: 0.010894). 코드에서 `Math.round(x*1e6)/1e6`은 소수점 6자리 반올림이지 1e6 스케일이 아님.

## before 상태 (setBefore) — 버그 수정 이력

```javascript
// loadScenario에서 avg = getScenarioState() 후:
setBefore({
  T_OA: avg.T_OA,   // ← 반드시 평균값 사용 (demoScenario[0] 쓰면 22°C로 잘못 표시)
  x_OA: avg.x_OA,   // ← getScenarioState() 반환값 직접 사용
  x_MA: avg.x_MA,   // ← 반드시 실측 평균 (absHum(T_MA, RH_RA*0.9) 추정하면 0.01009로 오류)
  x_RA: avg.x_RA,
  x_SA: avg.x_SA,
})
```

## 습공기선도 (MiniPsychro)

- 범위: TN=0, TX=30°C (30°C 이후 잘라냄), XX=0.025 kg/kg
- 온도 눈금: 5°C 간격
- after.T_MA_new 있을 때: 새 공정 라인 (OA→MA'→BF→SA최적→RA목표) 렌더링
- after.T_MA_new 없을 때: 구버전 MA→SA최적 단선 렌더링 (fallback)

## Groq API 제한

- 모델: llama-3.3-70b-versatile
- TPM 한도: 12,000 (free tier)
- max_tokens: 800 이하 권장 (파이프라인 3단계 히스토리 누적 시 초과 위험)
- 429 에러 시: 응답 메시지에 "try again in N.Ns" 포함 → 해당 시간 대기 후 재시도

## TOOLS 배열 현황

| 툴 | 설명 |
|----|------|
| `calculate_pmv` | ISO 7730 PMV/PPD 계산 |
| `get_scenario_state` | 시나리오 평균 + 오류 탐지 |
| `generate_ra_candidates` | PMV=0 RA 후보 10개 생성 |
| `compute_sa_candidates` | 습공기선도 SA 상태 계산 |

`optimize_sa_setpoint`는 제거됨 (구버전 단일툴 방식).
