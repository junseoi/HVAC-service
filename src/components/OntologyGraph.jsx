// BAS2Brick(Brick Schema) 온톨로지를 D3 force-directed graph로 시각화하는 패널
// ontology_graph.json(노드/엣지)을 읽어 줌/드래그/검색/상세정보 패널을 제공한다.
import { useEffect, useRef, useState } from "react"
import * as d3 from "d3"
import graphData from "../data/ontology_graph.json"

var GROUP_COLOR = {
  equipment: "#3fb950", // 초록
  sensor:    "#e3b341", // 노랑
  location:  "#ff7b72", // 빨강
  point:     "#58a6ff", // 파랑
}
var GROUP_LABEL = {
  equipment: "장비(Equipment)",
  sensor:    "센서(Sensor)",
  location:  "위치(Location)",
  point:     "포인트(Point)",
}
var RELATION_COLOR = {
  hasPoint: "#8b949e",
  feeds:    "#3fb950",
  isPartOf: "#58a6ff",
}

export default function OntologyGraph(props) {
  var height = props.height || 500
  var svgRef = useRef(null)
  var containerRef = useRef(null)
  var simRef = useRef(null)

  var s1 = useState(null);       var selected = s1[0];     var setSelected = s1[1]
  var s2 = useState("");          var query = s2[0];        var setQuery = s2[1]
  var s3 = useState({ w: 800 });  var size = s3[0];         var setSize = s3[1]

  // 컨테이너 너비에 맞춰 SVG 크기 추적
  useEffect(function () {
    var el = containerRef.current
    if (!el) return
    var ro = new ResizeObserver(function (entries) {
      var w = entries[0].contentRect.width
      setSize({ w: Math.max(320, w) })
    })
    ro.observe(el)
    return function () { ro.disconnect() }
  }, [])

  // D3 force simulation 초기화 (크기 변경 시 재구성)
  useEffect(function () {
    if (!svgRef.current) return
    var width = size.w

    // 매 렌더마다 새 데이터 객체를 사용해야 시뮬레이션이 노드를 직접 변형해도 원본이 안전함
    var nodes = graphData.nodes.map(function (n) { return Object.assign({}, n) })
    var nodeById = {}
    nodes.forEach(function (n) { nodeById[n.id] = n })
    var links = graphData.links
      .filter(function (l) { return nodeById[l.source] && nodeById[l.target] })
      .map(function (l) { return Object.assign({}, l) })

    var svg = d3.select(svgRef.current)
    svg.selectAll("*").remove()
    svg.attr("viewBox", [0, 0, width, height])

    var root = svg.append("g")

    // 줌/팬
    var zoom = d3.zoom()
      .scaleExtent([0.2, 4])
      .on("zoom", function (ev) { root.attr("transform", ev.transform) })
    svg.call(zoom)

    // 화살표 마커
    svg.append("defs").selectAll("marker")
      .data(["hasPoint", "feeds", "isPartOf"])
      .join("marker")
      .attr("id", function (d) { return "arrow-" + d })
      .attr("viewBox", "0 -5 10 10")
      .attr("refX", 18)
      .attr("refY", 0)
      .attr("markerWidth", 7)
      .attr("markerHeight", 7)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-5L10,0L0,5")
      .attr("fill", function (d) { return RELATION_COLOR[d] })

    var link = root.append("g")
      .selectAll("line")
      .data(links)
      .join("line")
      .attr("stroke", function (d) { return RELATION_COLOR[d.relation] || "#484f58" })
      .attr("stroke-opacity", 0.55)
      .attr("stroke-width", 1.4)
      .attr("marker-end", function (d) { return "url(#arrow-" + d.relation + ")" })

    var linkLabel = root.append("g")
      .selectAll("text")
      .data(links)
      .join("text")
      .text(function (d) { return d.relation })
      .attr("font-size", 8)
      .attr("font-family", "'Courier New', Courier, monospace")
      .attr("fill", function (d) { return RELATION_COLOR[d.relation] || "#8b949e" })
      .attr("opacity", 0.65)
      .attr("text-anchor", "middle")

    var drag = d3.drag()
      .on("start", function (ev, d) {
        if (!ev.active) simRef.current.alphaTarget(0.25).restart()
        d.fx = d.x; d.fy = d.y
      })
      .on("drag", function (ev, d) { d.fx = ev.x; d.fy = ev.y })
      .on("end", function (ev, d) {
        if (!ev.active) simRef.current.alphaTarget(0)
        d.fx = null; d.fy = null
      })

    var node = root.append("g")
      .selectAll("circle")
      .data(nodes)
      .join("circle")
      .attr("r", function (d) { return d.group === "equipment" ? 9 : 6 })
      .attr("fill", function (d) { return GROUP_COLOR[d.group] || "#8b949e" })
      .attr("stroke", "#0d1117")
      .attr("stroke-width", 1.5)
      .style("cursor", "pointer")
      .call(drag)
      .on("click", function (ev, d) { setSelected(d) })
      .on("mouseover", function (ev, d) { showLabel(d, true) })
      .on("mouseout", function (ev, d) { showLabel(d, false) })

    var nodeLabel = root.append("g")
      .selectAll("text")
      .data(nodes)
      .join("text")
      .text(function (d) { return d.id })
      .attr("font-size", 9)
      .attr("font-family", "'Courier New', Courier, monospace")
      .attr("fill", "#c9d1d9")
      .attr("dx", 11)
      .attr("dy", 3)
      .attr("opacity", function (d) { return d.group === "equipment" ? 0.85 : 0 })

    function showLabel(d, on) {
      nodeLabel.filter(function (n) { return n.id === d.id })
        .transition().duration(120).attr("opacity", on ? 1 : (d.group === "equipment" ? 0.85 : 0))
    }

    var sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id(function (d) { return d.id }).distance(60).strength(0.5))
      .force("charge", d3.forceManyBody().strength(-160))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force("collide", d3.forceCollide(16))
    simRef.current = sim

    sim.on("tick", function () {
      link
        .attr("x1", function (d) { return d.source.x })
        .attr("y1", function (d) { return d.source.y })
        .attr("x2", function (d) { return d.target.x })
        .attr("y2", function (d) { return d.target.y })
      linkLabel
        .attr("x", function (d) { return (d.source.x + d.target.x) / 2 })
        .attr("y", function (d) { return (d.source.y + d.target.y) / 2 })
      node
        .attr("cx", function (d) { return d.x })
        .attr("cy", function (d) { return d.y })
      nodeLabel
        .attr("x", function (d) { return d.x })
        .attr("y", function (d) { return d.y })
    })

    // 노드/엣지 DOM 요소를 검색·선택 효과에서 다시 쓰기 위해 보관
    svgRef.current.__sel = { node: node, link: link, nodes: nodes, nodeById: nodeById }

    return function () { sim.stop() }
  }, [size.w, height])

  // 검색어에 따라 노드 하이라이트
  useEffect(function () {
    var sel = svgRef.current && svgRef.current.__sel
    if (!sel) return
    var q = query.trim().toLowerCase()
    sel.node
      .attr("stroke", function (d) {
        if (q && d.id.toLowerCase().includes(q)) return "#f0f6fc"
        return "#0d1117"
      })
      .attr("stroke-width", function (d) {
        if (q && d.id.toLowerCase().includes(q)) return 3
        return 1.5
      })
      .attr("opacity", function (d) {
        if (!q) return 1
        return d.id.toLowerCase().includes(q) ? 1 : 0.25
      })
    sel.link.attr("opacity", function (d) {
      if (!q) return 1
      var sId = (d.source.id || d.source), tId = (d.target.id || d.target)
      return (sId.toLowerCase().includes(q) || tId.toLowerCase().includes(q)) ? 1 : 0.12
    })
  }, [query])

  // 선택된 노드와 연결된 노드 목록 계산
  var connections = []
  if (selected) {
    var byId = {}
    graphData.nodes.forEach(function (n) { byId[n.id] = n })
    graphData.links.forEach(function (l) {
      if (l.source === selected.id) {
        connections.push({ dir: "→", relation: l.relation, node: byId[l.target] || { id: l.target, group: "" } })
      } else if (l.target === selected.id) {
        connections.push({ dir: "←", relation: l.relation, node: byId[l.source] || { id: l.source, group: "" } })
      }
    })
  }

  return (
    <div ref={containerRef}>
      <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", marginBottom: "0.6rem", flexWrap: "wrap" }}>
        <input
          value={query}
          onChange={function (e) { setQuery(e.target.value) }}
          placeholder="노드명 검색 (예: AHU-01, VAV-03 ...)"
          style={{
            flex: "1 1 240px", background: "#0d1117", border: "1px solid #21262d", borderRadius: 6,
            color: "#c9d1d9", fontFamily: "'Courier New', Courier, monospace", fontSize: 12, padding: "0.4rem 0.6rem",
          }}
        />
        <div style={{ display: "flex", gap: "0.7rem", fontSize: 10, color: "#8b949e", flexWrap: "wrap" }}>
          {Object.keys(GROUP_COLOR).map(function (g) {
            return (
              <span key={g} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: GROUP_COLOR[g], display: "inline-block" }} />
                {GROUP_LABEL[g]}
              </span>
            )
          })}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: selected ? "1fr 240px" : "1fr", gap: "0.8rem" }}>
        <div style={{ background: "#0d1117", border: "1px solid #21262d", borderRadius: 8, overflow: "hidden" }}>
          <svg ref={svgRef} width="100%" height={height} style={{ display: "block" }} />
        </div>

        {selected && (
          <div style={{
            background: "#161b22", border: "1px solid #21262d", borderRadius: 8, padding: "0.8rem",
            fontSize: 11, color: "#c9d1d9", maxHeight: height, overflowY: "auto",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: "#f0f6fc" }}>{selected.id}</div>
                <div style={{ marginTop: 2, fontSize: 10, color: GROUP_COLOR[selected.group] }}>{selected.type}</div>
              </div>
              <button
                onClick={function () { setSelected(null) }}
                style={{ background: "none", border: "none", color: "#8b949e", cursor: "pointer", fontSize: 13, lineHeight: 1 }}
              >✕</button>
            </div>
            {selected.label && selected.label !== selected.id && (
              <div style={{ marginTop: 6, color: "#8b949e" }}>{selected.label}</div>
            )}
            <div style={{ marginTop: 10, fontSize: 9, letterSpacing: 1, color: "#484f58" }}>
              연결된 노드 ({connections.length})
            </div>
            <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 4 }}>
              {connections.map(function (c, i) {
                return (
                  <div key={i} style={{
                    display: "flex", alignItems: "center", gap: 6, padding: "0.3rem 0.4rem",
                    background: "#0d1117", border: "1px solid #21262d", borderRadius: 5, cursor: "pointer",
                  }}
                    onClick={function () { setSelected(c.node) }}
                  >
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: GROUP_COLOR[c.node.group] || "#484f58", flexShrink: 0 }} />
                    <span style={{ color: "#8b949e" }}>{c.dir}</span>
                    <span style={{ color: RELATION_COLOR[c.relation], fontSize: 9 }}>{c.relation}</span>
                    <span style={{ marginLeft: "auto", color: "#c9d1d9" }}>{c.node.id}</span>
                  </div>
                )
              })}
              {connections.length === 0 && (
                <div style={{ color: "#484f58" }}>연결된 노드가 없습니다.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
