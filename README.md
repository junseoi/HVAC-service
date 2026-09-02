# HVAC 온톨로지 · 습공기선도 기반 공조 설정점 최적화 에이전트

> 건물 공조 시스템의 **재실자 온열쾌적(PMV)을 목표값으로 맞추는 설정점**을, 습공기선도 물리식으로 실현 가능한 후보를 만든 뒤 **LLM이 그중에서 선택하고 근거를 설명**하도록 만든 웹 애플리케이션.

**성균관대학교 건축설비시스템 교과 프로젝트**

<p>
<img alt="React" src="https://img.shields.io/badge/React_19-61DAFB?logo=react&logoColor=black">
<img alt="Three.js" src="https://img.shields.io/badge/Three.js-000000?logo=threedotjs&logoColor=white">
<img alt="D3" src="https://img.shields.io/badge/D3.js-F9A03C?logo=d3dotjs&logoColor=white">
<img alt="Brick Schema" src="https://img.shields.io/badge/Brick_Schema-8B0000">
<img alt="Groq" src="https://img.shields.io/badge/Groq_·_Llama_3.3_70B-F55036">
</p>

---

## 1. 설계 원칙 — LLM에게 숫자를 계산시키지 않는다

공조 설정점 최적화를 LLM에게 통째로 맡기면 **물리적으로 불가능한 값**이 나온다. 급기온도가 환기온도보다 높다거나, 코일 장치노점온도 아래로 내려간다거나.

그래서 역할을 갈랐다.

```
물리식이 담당          →  가능한 후보를 만든다  (실현 가능성 보장)
LLM이 담당             →  후보 중 하나를 고르고 이유를 설명한다  (판단·소통)
```

**LLM이 만들어내는 것은 숫자가 아니라 선택과 설명이다.** 이 구조 덕분에 어떤 답이 나와도 습공기선도 위에서 성립하는 상태점이 된다.

---

## 2. 3단계 툴 파이프라인

OpenAI 호환 function calling으로 4개 툴을 노출하고, 그중 3개를 순서대로 태운다.

```mermaid
flowchart TD
    S["현재 상태<br/>T_RA 22.59℃ · x_RA 0.010894 kg/kg<br/>PMV −0.49 ~ −0.61 (과냉각)"]

    T1["① generate_ra_candidates<br/>x_RA ±0.003 구간을 10등분<br/>각 x에서 brentq로 PMV=0 인 T_RA 를 수치해석"]
    T2["② compute_sa_candidates<br/>외기도입비 r 고정<br/>SHF 기울기로 급기 상태점 산출<br/>feasible 판정: T_SAmin ≤ T_SA < T_RA"]
    T3["③ LLM 선택<br/>실현 가능 후보만 제시<br/>'후보 #N' 형식으로 응답 강제"]

    R["설정점 + 선택 근거<br/>+ 습공기선도에 신규 공정선 렌더링"]

    S --> T1 --> T2 --> T3 --> R
```

| 툴 | 하는 일 |
|---|---|
| `calculate_pmv` | ISO 7730 PMV / PPD 계산 |
| `get_scenario_state` | 실측 시나리오 평균 상태 + 이상값 탐지 |
| `generate_ra_candidates` | PMV=0을 만족하는 환기 상태점 10개 생성 |
| `compute_sa_candidates` | 각 후보에 대응하는 급기 상태점 + 실현가능성 판정 |

**② 단계의 feasibility 판정이 핵심이다.** 후보 10개 중 물리적으로 성립하지 않는 것은 `feasible: false`로 걸러진 채 LLM에 전달되고, LLM은 걸러진 이유까지 함께 설명한다.

<details>
<summary>습공기선도 계산식</summary>

```
외기도입비   r     = (T_MA − T_RA) / (T_OA − T_RA)      … 현 운전 상태에서 고정
현열비 기울기 slope = SHF × 2501 / ((1 − SHF) × 1.006)
급기 상태점        x_SA = x_BF,  T_SA = T_RA − slope × (x_RA − x_SA)
실현가능 조건      T_SA ≥ T_SAmin  AND  T_SA < T_RA
```

시나리오 기준값 — `T_ADPT` 8.39℃ · 바이패스팩터 `BF` 0.383 · 현열비 `SHF` 0.6426
</details>

---

## 3. 구현에서 걸렸던 두 가지

포트폴리오용으로 남겨두는 실패 기록이다. 둘 다 **결과가 그럴듯해서 한동안 못 잡았던** 유형이다.

### 3.1 CLO 단위 변환 누락 — PMV가 통째로 +1.5 어긋남

ISO 7730의 착의량은 관례상 **CLO 단위**로 주어지지만, PMV 식에는 **m²·K/W**가 들어가야 한다.

```javascript
var icl = 0.5 * 0.155   // CLO → m²K/W. 0.155를 빼먹으면 PMV가 약 +1.5 어긋난다
```

`0.5`를 그대로 넣어도 계산은 정상 진행되고 값도 "쾌적 범위처럼 보이는" 숫자가 나온다. 실측 과냉각 상태(PMV −0.5)와 부호가 반대로 나오는 것을 보고서야 단위를 되짚었다.

### 3.2 현열비 기울기의 부호 방향

참고 스펙에 적힌 `slope` 정의를 그대로 옮겼더니 습공기선도 위의 공정선이 반대 방향으로 그려졌다. 선도에 실제로 찍어보고 나서야 스펙 쪽이 틀렸음을 확인하고 뒤집었다.

> **두 건의 공통점.** 계산은 에러 없이 끝났고 숫자도 그럴듯했다. **틀렸다는 신호는 코드가 아니라 물리(선도 위 위치, 실측과의 부호)에서 나왔다.** 도메인 검증 없이 수식만 옮기면 조용히 틀린다.

---

## 4. 화면 구성

| 뷰 | 내용 |
|---|---|
| **3D 시스템 뷰** | Three.js — 냉각탑 → 냉각수펌프 → 냉동기 → 냉수펌프 → 공조기 → VAV → 실 흐름을 파티클로 애니메이션. 설정점 변경이 캐스케이드로 전 장비에 전파되는 것을 시각화 |
| **습공기선도** | D3 — OA · MA · BF · SA · RA 상태점과 공정선. 최적화 후 신규 공정선(OA→MA'→BF→SA*→RA*)을 겹쳐 표시 |
| **PMV 패널** | ISO 7730 기준 PMV / PPD, 쾌적범위 대비 현재 위치 |
| **온톨로지 그래프** | Brick Schema 기반 장비·센서 관계망 (D3 force layout) |
| **AI 에이전트 대화** | 3단계 툴 파이프라인 실행 과정과 선택 근거를 대화로 표시 |

---

## 5. Brick Schema 온톨로지

건물 설비를 표준 스키마로 기술해, LLM이 "1층 공조기의 급기온도 센서"를 이름 문자열이 아니라 **타입과 관계로** 이해하게 했다.

| 항목 | 수 |
|---|---|
| 노드 | 90 (센서 57 · 장비 22 · 포인트 7 · 위치 4) |
| 관계 | 107 |

```
CT-01 → CWP-01/02 → CH-01 → CHWP-01/02 → AHU-01 → VAV-01~03 → RM1/RM2/RM3
(냉각탑)  (냉각수펌프)  (냉동기)  (냉수펌프)   (공조기)   (가변풍량박스)  (실)
```

주요 타입 — `brick:Air_Handling_Unit` · `brick:Chiller` · `brick:Variable_Air_Volume_Box` · `brick:Mixed_Air_Temperature_Sensor` · `brick:Damper_Position_Sensor` · `brick:CO2_Sensor` 등

---

## 6. 데이터

`HVAC operational dataset for final project (final).csv` — 실제 건물 BEMS 운전 데이터 **약 5.7만 행**. 데모 시나리오는 이 중 2022-06-13 09:00–12:00 구간(과냉각이 관측된 시간대)을 사용한다.

---

## 7. 실행 방법

```bash
npm install

# Groq API 키 설정 (서버리스 함수에서만 사용 — 클라이언트에 노출되지 않음)
echo "VITE_GROQ_API_KEY=your_key_here" > .env.local

npm run dev      # http://localhost:5173
npm run build    # 프로덕션 빌드
```

API 키는 `api/chat.js` (Vercel Serverless Function)에서만 읽어 Groq로 중계한다. 개발 모드에서는 `vite.config.js`의 `/api/chat` 프록시가 같은 역할을 한다. **키가 번들에 포함되지 않는 구조다.**

모델은 `llama-3.3-70b-versatile` (Groq). 무료 티어 TPM 한도(12,000) 때문에 `max_tokens`를 800 이하로 제한하고, 429 응답의 재시도 대기 시간을 파싱해 처리한다.

---

## 8. 저장소 구조

```
src/
├── App.jsx                      메인 — 3D 시스템 뷰 + 캐스케이드 제어 시뮬레이션 (841줄)
├── components/
│   ├── DemoPage.jsx             AI 에이전트 · 3단계 툴 파이프라인 (889줄)
│   ├── PsychroChart.jsx         습공기선도 렌더링 (D3)
│   ├── PMVPanel.jsx             ISO 7730 PMV/PPD 패널
│   └── OntologyGraph.jsx        Brick Schema 관계망 (D3 force)
└── data/
    ├── ontology_core.txt        LLM 컨텍스트용 온톨로지 요약
    ├── ontology_graph.json      시각화용 노드·링크 (90 / 107)
    ├── demo_scenario.json       실측 시나리오 (2022-06-13)
    └── pmv_results.json         PMV 계산 결과

api/chat.js                      Groq 프록시 (서버리스, 키 은닉)
CLAUDE.md                        AI 코딩 에이전트용 저장소 컨텍스트
```

---

## 9. 한계

- **데모 시나리오가 4개 레코드 구간 하나뿐이다.** 5.7만 행 전체를 대상으로 한 배치 최적화나 시계열 검증은 하지 않았다.
- **최적화 후 성능을 실측으로 검증하지 못했다.** 제안된 설정점이 실제로 PMV를 목표로 옮기는지는 물리식 상의 계산 결과이며, 실제 운전 적용 결과가 아니다.
- **외기도입비를 현 운전값으로 고정한다.** 외기냉방(economizer) 같은 도입비 조절 전략은 탐색 공간에 없다.
- **에너지 비용을 목적함수에 넣지 않았다.** 쾌적(PMV=0)만 목표로 하며, 실현 가능 후보 사이의 소비전력 차이는 비교 지표로 제시하지 않는다.

---

<div align="center">
<sub>성균관대학교 · 건축설비시스템 · 2026</sub>
</div>
