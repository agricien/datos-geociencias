/* datos.geociencias.net — motor del tablero. Lee datos/indice.json y un JSON por fuente
   (contrato en datos_geociencias_fuentes/CONTRATO.md). d3 7.9 (ISC) + Leaflet 1.9.4 (BSD-2). */
(function () {
  "use strict";
  const ORDEN_TEMAS = ["compras", "comercio", "construccion", "finanzas", "precios", "empleo", "servicios"];
  const TEMAS = { comercio: "Comercio exterior", compras: "Compras públicas", construccion: "Construcción",
    precios: "Precios", finanzas: "Finanzas y crédito", servicios: "Servicios", empleo: "Empleo", region: "Panamá y El Salvador" };
  const FREC = { diaria: 1, semanal: 7, quincenal: 15, mensual: 31, trimestral: 92, anual: 366 };
  const nf = new Intl.NumberFormat("es-CR", { maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat("es-CR", { maximumFractionDigits: 0 });
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const SERIES = () => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => css("--s" + i));
  const RAMPA = () => [1, 2, 3, 4, 5, 6, 7].map((i) => css("--q" + i));
  const geoCache = {};
  const tip = document.getElementById("tip");
  let mapas = [];

  const el = (tag, attrs, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "html") n.innerHTML = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const h of hijos.flat()) if (h != null) n.append(h.nodeType ? h : document.createTextNode(h));
    return n;
  };
  const fmt = (v, u) => (v == null || isNaN(v) ? "—" : (Math.abs(v) >= 1000 ? nf0 : nf).format(v) + (u ? " " + u : ""));
  const fecha = (s) => {
    if (!s) return "—";
    const d = new Date(s.length <= 10 ? s + "T12:00:00" : s);
    if (isNaN(d)) return s;
    return d.toLocaleDateString("es-CR", { day: "numeric", month: "short", year: "numeric" }) +
      (s.length > 10 ? " " + d.toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit" }) : "");
  };
  const mesCorto = (s) => { const d = new Date(String(s).slice(0, 10) + "T12:00:00"); return isNaN(d) ? s : d.toLocaleDateString("es-CR", { day: v_dia(s), month: "short" }) + " " + String(d.getFullYear()).slice(2); };
  const v_dia = (s) => (String(s).slice(8, 10) === "01" ? undefined : "numeric");
  const hoy = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  function mostrarTip(ev, html) {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
    if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  const ocultarTip = () => { tip.hidden = true; };

  async function json(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
  // d3 espera anillos en sentido horario; el GeoJSON RFC 7946 los trae al revés: se invierten si el área sale > hemisferio.
  function rebobinar(g) {
    for (const f of g.features) {
      const gm = f.geometry; if (!gm) continue;
      const polis = gm.type === "Polygon" ? [gm.coordinates] : gm.type === "MultiPolygon" ? gm.coordinates : [];
      for (const pol of polis) pol.forEach((anillo, i) => {
        const a = d3.geoArea({ type: "Polygon", coordinates: [anillo] });
        const exterior = i === 0;
        if ((exterior && a > 2 * Math.PI) || (!exterior && a < 2 * Math.PI)) anillo.reverse();
      });
    }
    return g;
  }
  async function geo(nombre) { if (!geoCache[nombre]) geoCache[nombre] = json("geo/" + nombre).then(rebobinar); return geoCache[nombre]; }

  /* ---------- tabla accesible de cualquier vista ---------- */
  function tablaDe(v) {
    let cols, filas;
    if (v.tipo === "tabla") { cols = v.columnas; filas = v.filas; }
    else if (v.tipo === "coropleta") { cols = ["Clave", "Nombre", v.unidad || "Valor"]; filas = (v._filas || []); }
    else if (v.tipo === "puntos") { cols = ["Fecha", "Lugar", "Detalle", "Categoría"]; filas = v.puntos.map((p) => [p.fecha || "", p.etiqueta || "", p.detalle || "", p.categoria || ""]); }
    else {
      const xs = [...new Set(v.series.flatMap((s) => s.puntos.map((p) => String(p[0]))))];
      cols = [v.x === "fecha" ? "Fecha" : "Categoría", ...v.series.map((s) => s.nombre)];
      const m = v.series.map((s) => new Map(s.puntos.map((p) => [String(p[0]), p[1]])));
      filas = xs.map((x) => [x, ...m.map((mm) => mm.get(x))]);
    }
    const t = el("table", {}, el("thead", {}, el("tr", {}, cols.map((c) => el("th", {}, c)))),
      el("tbody", {}, filas.slice(0, 500).map((f) => el("tr", {}, f.map((c) => typeof c === "number" ? el("td", { class: "n" }, fmt(c)) : el("td", {}, c == null ? "—" : String(c)))))));
    return el("div", { class: "tw" }, t);
  }

  /* ---------- coropleta (d3) ---------- */
  async function coropleta(cont, v) {
    const g = await geo(v.geo || "cantones.geojson");
    const clave = v.clave || "codigo";
    const val = (f) => { const x = v.valores[String(f.properties[clave])]; return typeof x === "number" ? x : null; };
    const nums = g.features.map(val).filter((x) => x != null);
    const W = 760, H = v.nivel === "pais" ? 420 : 470;
    const proy = v.nivel === "pais" ? d3.geoEqualEarth() : d3.geoMercator();
    const cr = ["canton", "provincia", "distrito"].includes(v.nivel || "canton");
    // Costa Rica continental (la Isla del Coco va en un recuadro aparte para no achicar el mapa)
    proy.fitExtent([[6, 6], [W - 6, H - 10]], cr ? { type: "MultiPoint", coordinates: [[-85.95, 8.03], [-82.55, 11.22]] } : g);
    const ruta = d3.geoPath(proy);
    const rampa = RAMPA();
    const divergente = v.escala === "divergente";
    let color, cortes;
    if (divergente) {
      // cortes simétricos robustos (un cantón atípico no aplana el resto)
      const abs = nums.map(Math.abs).sort(d3.ascending);
      const t1 = d3.quantile(abs, 0.3) || 0.5, t2 = Math.max(d3.quantile(abs, 0.75) || 1, t1 * 1.5);
      color = d3.scaleThreshold().domain([-t2, -t1, t1, t2]).range([css("--s8"), "#f0a3a3", css("--neutro"), rampa[2], rampa[5]]);
      cortes = color.domain();
    } else {
      const n = Math.min(5, new Set(nums).size || 1);
      color = d3.scaleQuantile().domain(nums).range(n >= 5 ? [rampa[0], rampa[2], rampa[3], rampa[4], rampa[6]] : rampa.slice(1, 1 + n));
      cortes = color.quantiles();
    }
    const svg = d3.select(cont).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", v.titulo).style("overflow", "hidden");
    const pid = "sd" + Math.random().toString(36).slice(2, 8);
    const pat = svg.append("defs").append("pattern").attr("id", pid).attr("width", 5).attr("height", 5).attr("patternUnits", "userSpaceOnUse").attr("patternTransform", "rotate(45)");
    pat.append("rect").attr("width", 5).attr("height", 5).attr("fill", css("--sup"));
    pat.append("rect").attr("width", 2).attr("height", 5).attr("fill", css("--vacio"));
    svg.append("g").selectAll("path").data(g.features).join("path").attr("d", ruta)
      .attr("fill", (f) => { const x = val(f); return x == null ? `url(#${pid})` : color(x); })
      .attr("stroke", css("--sup")).attr("stroke-width", 0.7)
      .on("mousemove", (ev, f) => { const x = val(f); d3.select(ev.currentTarget).attr("stroke", css("--texto")).attr("stroke-width", 1.6).raise();
        mostrarTip(ev, `<b>${f.properties.nombre || f.properties.name || f.properties[clave]}</b>${x == null ? "Sin dato" : fmt(x, v.unidad)}`); })
      .on("mouseleave", (ev) => { d3.select(ev.currentTarget).attr("stroke", css("--sup")).attr("stroke-width", 0.7); ocultarTip(); });
    // leyenda por clases
    const ley = el("div", { class: "leyenda" });
    const clases = color.range();
    const lim = [d3.min(nums), ...cortes, d3.max(nums)];
    clases.forEach((c, i) => {
      if (lim[i] == null || lim[i + 1] == null || (divergente && lim[i] > lim[i + 1])) return;
      const txt = divergente && i === 0 ? `menos de ${fmt(lim[1])}` : divergente && i === clases.length - 1 ? `más de ${fmt(lim[i])}` : `${fmt(lim[i])} – ${fmt(lim[i + 1])}`;
      ley.append(el("span", {}, el("i", { style: `background:${c}` }), txt + (divergente && i === 2 ? " (casi sin cambio)" : "")));
    });
    ley.append(el("span", {}, el("i", { class: "sd" }), "Sin dato"));
    cont.append(ley);
    v._filas = g.features.map((f) => [String(f.properties[clave]), f.properties.nombre || f.properties.name || "", val(f)])
      .sort((a, b) => (b[2] ?? -Infinity) - (a[2] ?? -Infinity));
  }

  /* ---------- puntos (Leaflet) ---------- */
  function puntos(cont, v) {
    const div = el("div", { class: "mapa" }); cont.append(div);
    const mapa = L.map(div, { scrollWheelZoom: false }).setView([9.75, -84.1], 7);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© colaboradores de OpenStreetMap" }).addTo(mapa);
    mapa.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const cats = [...new Set(v.puntos.map((p) => p.categoria || "—"))];
    const col = SERIES();
    const capa = L.featureGroup().addTo(mapa);
    const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    for (const p of v.puntos) {
      if (p.lat == null || p.lon == null) continue;
      const c = col[cats.indexOf(p.categoria || "—") % 8];
      L.circleMarker([p.lat, p.lon], { radius: 7, color: css("--sup"), weight: 2, fillColor: c, fillOpacity: p.aprox ? 0.75 : 0.95, dashArray: p.aprox ? "3 2" : null })
        .bindPopup(`<b>${esc(p.etiqueta)}</b><br>${esc(p.detalle)}${p.categoria ? "<br><i>" + esc(p.categoria) + "</i>" : ""}${p.aprox ? "<br><small>Ubicación aproximada (centroide)</small>" : ""}`)
        .addTo(capa);
    }
    if (capa.getLayers().length) mapa.fitBounds(capa.getBounds().pad(0.15), { maxZoom: 11 });
    if (cats.length > 1 || cats[0] !== "—") {
      const ley = el("div", { class: "leyenda" });
      cats.slice(0, 8).forEach((c, i) => ley.append(el("span", {}, el("i", { style: `background:${col[i]};border-radius:50%` }), c)));
      cont.append(ley);
    }
    mapas.push(mapa);
  }

  /* ---------- gráficos (d3) ---------- */
  function ejeX(v) {
    if (v.x === "fecha") return { tipo: "t", parse: (s) => new Date(String(s).slice(0, 10) + "T12:00:00") };
    if (v.x === "numero") return { tipo: "n", parse: (s) => +s };
    return { tipo: "c", parse: (s) => String(s) };
  }

  function linea(cont, v, area) {
    const W = 760, H = 320, m = { t: 12, r: v.series.length <= 4 ? 120 : 16, b: 28, l: 64 };
    const ex = ejeX(v), col = SERIES();
    const datos = v.series.map((s, i) => ({ nombre: s.nombre, c: col[i % 8], p: s.puntos.filter((p) => p[1] != null).map((p) => ({ x: ex.parse(p[0]), y: +p[1], raw: p[0] })) }));
    const todos = datos.flatMap((d) => d.p);
    const x = ex.tipo === "t" ? d3.scaleUtc().domain(d3.extent(todos, (d) => d.x)) : ex.tipo === "n" ? d3.scaleLinear().domain(d3.extent(todos, (d) => d.x)) : d3.scalePoint().domain([...new Set(todos.map((d) => d.x))]);
    x.range([m.l, W - m.r]);
    let ymin = d3.min(todos, (d) => d.y), ymax = d3.max(todos, (d) => d.y);
    if (area) { // apilada
      const xs = [...new Set(todos.map((d) => +d.x))].sort((a, b) => a - b);
      const sum = xs.map((t) => d3.sum(datos, (d) => (d.p.find((p) => +p.x === t) || {}).y || 0));
      ymin = 0; ymax = d3.max(sum);
    }
    const pad = (ymax - ymin) * 0.08 || 1;
    const y = d3.scaleLinear().domain([area || ymin >= 0 && ymin < (ymax - ymin) * 0.6 ? 0 : ymin - pad, ymax + pad]).nice().range([H - m.b, m.t]);
    const svg = d3.select(cont).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", v.titulo);
    svg.append("g").attr("class", "rej").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat((d) => nf.format(d)));
    svg.append("g").attr("class", "eje").attr("transform", `translate(0,${H - m.b})`).call(ex.tipo === "t" ? d3.axisBottom(x).ticks(6).tickFormat(d3.utcFormat("%b %Y")) : d3.axisBottom(x).ticks ? d3.axisBottom(x).ticks(6) : d3.axisBottom(x));
    if (area) {
      const xs = [...new Set(todos.map((d) => +d.x))].sort((a, b) => a - b);
      const filas = xs.map((t) => { const o = { x: new Date(t) }; datos.forEach((d) => { o[d.nombre] = (d.p.find((p) => +p.x === t) || {}).y || 0; }); return o; });
      const st = d3.stack().keys(datos.map((d) => d.nombre))(filas);
      svg.append("g").selectAll("path").data(st).join("path").attr("fill", (s, i) => datos[i].c).attr("stroke", css("--sup")).attr("stroke-width", 1)
        .attr("d", d3.area().x((d) => x(d.data.x)).y0((d) => y(d[0])).y1((d) => y(d[1])));
    } else {
      const ln = d3.line().x((d) => x(d.x)).y((d) => y(d.y)).curve(d3.curveMonotoneX);
      svg.append("g").selectAll("path").data(datos).join("path").attr("fill", "none").attr("stroke", (d) => d.c).attr("stroke-width", 2).attr("d", (d) => ln(d.p));
      datos.forEach((d) => { if (d.p.length < 25) svg.append("g").selectAll("circle").data(d.p).join("circle").attr("cx", (p) => x(p.x)).attr("cy", (p) => y(p.y)).attr("r", 3).attr("fill", d.c).attr("stroke", css("--sup")).attr("stroke-width", 1.5); });
    }
    // etiquetas al final (≤4 series)
    if (datos.length <= 4 && datos.length > 1 && !area) {
      const fin = datos.map((d) => ({ d, y: y(d.p[d.p.length - 1]?.y ?? 0) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < fin.length; i++) if (fin[i].y - fin[i - 1].y < 14) fin[i].y = fin[i - 1].y + 14;
      fin.forEach((f) => svg.append("text").attr("class", "lbl").attr("x", W - m.r + 6).attr("y", f.y + 4).text(f.d.nombre.length > 18 ? f.d.nombre.slice(0, 17) + "…" : f.d.nombre));
    }
    if (datos.length > 1 && (datos.length > 4 || area)) cont.append(leyenda(datos));
    // cruz + tooltip
    const cruz = svg.append("line").attr("stroke", css("--suave")).attr("y1", m.t).attr("y2", H - m.b).attr("opacity", 0);
    svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b).attr("fill", "transparent")
      .on("mousemove", (ev) => {
        const [px] = d3.pointer(ev);
        let cerca = null, dist = Infinity;
        for (const p of todos) { const dd = Math.abs(x(p.x) - px); if (dd < dist) { dist = dd; cerca = p; } }
        if (!cerca) return;
        cruz.attr("x1", x(cerca.x)).attr("x2", x(cerca.x)).attr("opacity", 0.6);
        const filas = datos.map((d) => { const q = d.p.find((p) => +p.x === +cerca.x); return q ? `<span style="color:${d.c}">●</span> ${d.nombre}: <b style="display:inline">${fmt(q.y, v.unidad)}</b>` : null; }).filter(Boolean);
        mostrarTip(ev, `<b>${ex.tipo === "t" ? fecha(String(cerca.raw).slice(0, 10)) : cerca.raw}</b>${filas.join("<br>")}`);
      })
      .on("mouseleave", () => { cruz.attr("opacity", 0); ocultarTip(); });
  }

  function leyenda(datos) {
    const ley = el("div", { class: "leyenda" });
    datos.slice(0, 12).forEach((d) => ley.append(el("span", {}, el("i", { style: `background:${d.c}` }), d.nombre)));
    return ley;
  }

  function barras(cont, v, horizontal, apiladas) {
    const col = SERIES();
    const cats = [...new Set(v.series.flatMap((s) => s.puntos.map((p) => String(p[0]))))];
    const datos = v.series.map((s, i) => ({ nombre: s.nombre, c: v.series.length === 1 ? col[0] : col[i % 8], m: new Map(s.puntos.map((p) => [String(p[0]), p[1] == null ? null : +p[1]])) }));
    const W = 760, m = { t: 10, r: 70, b: 30, l: horizontal ? Math.min(260, 12 + 6.6 * d3.max(cats, (c) => c.length)) : 56 };
    const H = horizontal ? Math.max(140, m.t + m.b + cats.length * (apiladas || datos.length === 1 ? 24 : 14 * datos.length + 8)) : 320;
    const tot = cats.map((c) => apiladas ? d3.sum(datos, (d) => d.m.get(c) || 0) : d3.max(datos, (d) => d.m.get(c) ?? 0));
    const minv = apiladas ? 0 : Math.min(0, d3.min(datos.flatMap((d) => cats.map((c) => d.m.get(c) ?? 0))));
    const val = d3.scaleLinear().domain([minv, d3.max(tot) || 1]).nice();
    const cat = d3.scaleBand().domain(cats).padding(0.25);
    const svg = d3.select(cont).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", v.titulo);
    if (horizontal) { val.range([m.l, W - m.r]); cat.range([m.t, H - m.b]); } else { val.range([H - m.b, m.t]); cat.range([m.l, W - m.r]); }
    const sub = d3.scaleBand().domain(datos.map((d) => d.nombre)).range([0, cat.bandwidth()]).padding(0.1);
    if (horizontal) {
      svg.append("g").attr("class", "rej").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(val).ticks(5).tickSize(-(H - m.t - m.b)).tickFormat((d) => nf.format(d)));
      svg.append("g").attr("class", "eje").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(cat).tickSize(0).tickPadding(6))
        .selectAll("text").text((t) => t.length > 38 ? t.slice(0, 37) + "…" : t).style("fill", css("--texto"));
    } else {
      svg.append("g").attr("class", "rej").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(val).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat((d) => nf.format(d)));
      const ax = svg.append("g").attr("class", "eje").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(cat).tickSize(0).tickPadding(6));
      const paso = Math.ceil(cats.length / 10);
      ax.selectAll("text").attr("opacity", (d, i) => (i % paso ? 0 : 1)).text((t) => (v.x === "fecha" ? mesCorto(t) : t.length > 14 ? t.slice(0, 13) + "…" : t));
    }
    const g = svg.append("g");
    const acum = new Map(cats.map((c) => [c, 0]));
    datos.forEach((d) => {
      for (const c of cats) {
        const y = d.m.get(c); if (y == null) continue;
        let a, b, pos, ancho;
        if (apiladas) { a = acum.get(c); b = a + y; acum.set(c, b); pos = cat(c); ancho = cat.bandwidth(); }
        else { a = 0; b = y; pos = cat(c) + (datos.length > 1 ? sub(d.nombre) : 0); ancho = datos.length > 1 ? sub.bandwidth() : cat.bandwidth(); }
        const r = horizontal
          ? g.append("rect").attr("x", val(Math.min(a, b))).attr("y", pos).attr("width", Math.max(1, Math.abs(val(b) - val(a)) - (apiladas ? 2 : 0))).attr("height", ancho)
          : g.append("rect").attr("x", pos).attr("y", val(Math.max(a, b))).attr("height", Math.max(1, Math.abs(val(a) - val(b)) - (apiladas ? 2 : 0))).attr("width", ancho);
        r.attr("fill", d.c).attr("rx", 3)
          .on("mousemove", (ev) => mostrarTip(ev, `<b>${v.x === "fecha" ? fecha(c) : c}</b>${datos.length > 1 ? d.nombre + ": " : ""}${fmt(y, v.unidad)}`))
          .on("mouseleave", ocultarTip);
      }
    });
    // etiquetas de valor sólo en barras horizontales simples
    if (horizontal && !apiladas && datos.length === 1) {
      cats.forEach((c) => { const y = datos[0].m.get(c); if (y == null) return; svg.append("text").attr("class", "lbl").attr("x", val(Math.max(0, y)) + 5).attr("y", cat(c) + cat.bandwidth() / 2 + 4).text(fmt(y)); });
    }
    if (datos.length > 1) cont.append(leyenda(datos));
  }

  function cascada(cont, v) {
    const s = v.series[0];
    let acc = 0;
    const tr = { tipo: "barras_h", series: [{ nombre: s.nombre, puntos: s.puntos }], x: "categoria", titulo: v.titulo, unidad: v.unidad };
    barras(cont, tr, true, false); acc;
  }

  function dispersion(cont, v) {
    const W = 760, H = 340, m = { t: 12, r: 16, b: 36, l: 64 }, col = SERIES();
    const pts = v.series.flatMap((s, i) => s.puntos.map((p) => ({ x: +p[0], y: +p[1], et: p[2] || "", c: col[i % 8], s: s.nombre })));
    const x = d3.scaleLinear().domain(d3.extent(pts, (d) => d.x)).nice().range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain(d3.extent(pts, (d) => d.y)).nice().range([H - m.b, m.t]);
    const svg = d3.select(cont).append("svg").attr("viewBox", `0 0 ${W} ${H}`);
    svg.append("g").attr("class", "rej").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)));
    svg.append("g").attr("class", "eje").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(6));
    svg.append("g").selectAll("circle").data(pts).join("circle").attr("cx", (d) => x(d.x)).attr("cy", (d) => y(d.y)).attr("r", 5).attr("fill", (d) => d.c).attr("stroke", css("--sup")).attr("stroke-width", 2)
      .on("mousemove", (ev, d) => mostrarTip(ev, `<b>${d.et || d.s}</b>${fmt(d.x)} · ${fmt(d.y)}`)).on("mouseleave", ocultarTip);
  }

  async function dibujarVista(cont, v) {
    cont.innerHTML = "";
    cont.append(el("h3", {}, v.titulo || ""));
    const lienzo = el("div", { class: "lienzo" }); cont.append(lienzo);
    try {
      switch (v.tipo) {
        case "coropleta": await coropleta(lienzo, v); break;
        case "puntos": puntos(lienzo, v); break;
        case "linea": linea(lienzo, v, false); break;
        case "area_apilada": linea(lienzo, v, true); break;
        case "barras_h": barras(lienzo, v, true, false); break;
        case "barras_v": case "histograma": barras(lienzo, v, false, false); break;
        case "barras_apiladas": barras(lienzo, v, v.horizontal !== false && v.x !== "fecha", true); break;
        case "cascada": cascada(lienzo, v); break;
        case "dispersion": dispersion(lienzo, v); break;
        case "tabla": lienzo.append(tablaDe(v)); break;
        default: lienzo.append(el("p", {}, "Vista no reconocida: " + v.tipo));
      }
    } catch (e) { console.error(e); lienzo.append(el("p", { class: "aviso" }, "No se pudo dibujar esta vista.")); }
    if (v.nota) cont.append(el("p", { class: "nota" }, v.nota));
    if (v.abela) cont.append(el("p", { class: "abela" }, "Por qué este gráfico: " + v.abela));
    if (v.tipo !== "tabla") {
      const det = el("details", { class: "vtabla" }, el("summary", {}, "Ver los datos en tabla"));
      det.addEventListener("toggle", () => { if (det.open && det.children.length === 1) det.append(tablaDe(v)); }, { once: false });
      cont.append(det);
    }
  }

  function proxima(d) {
    if (!d.proxima_actualizacion) return { txt: "—", vencida: false };
    const p = new Date(d.proxima_actualizacion + "T12:00:00");
    const venc = p < hoy();
    return { txt: fecha(d.proxima_actualizacion), vencida: venc };
  }

  function panel(d) {
    const sec = el("section", { class: "panel", id: d.id, "data-tema": d.tema });
    const pr = proxima(d);
    const estTxt = { ok: "Al día", parcial: "Parcial", sin_datos: "Sin datos" }[d.estado] || d.estado;
    sec.append(el("header", {},
      el("h2", {}, d.rank ? el("span", { class: "rk", title: "Posición en el ranking de importancia comercial" }, "#" + d.rank) : null, d.titulo),
      el("span", { class: "estado " + (pr.vencida && d.estado === "ok" ? "vencido" : d.estado) }, pr.vencida && d.estado === "ok" ? "Actualización pendiente" : estTxt)));
    if (d.subtitulo) sec.append(el("p", { class: "sub" }, d.subtitulo));
    sec.append(el("div", { class: "meta" },
      el("span", {}, "Fuente: ", el("a", { href: d.fuente_url, target: "_blank", rel: "noopener" }, d.institucion)),
      d.licencia ? el("span", {}, "Licencia: ", el("b", {}, d.licencia)) : null,
      el("span", {}, "Frecuencia: ", el("b", {}, d.frecuencia || "—")),
      el("span", {}, "Datos al: ", el("b", {}, fecha(d.fecha_dato))),
      d.publicado_fuente ? el("span", {}, "Publicado: ", el("b", {}, fecha(d.publicado_fuente))) : null,
      el("span", {}, "Descargado: ", el("b", {}, fecha(d.descargado))),
      el("span", { title: d.proxima_criterio || "" }, "Próxima actualización: ", el("b", {}, pr.txt), d.proxima_criterio ? " ⓘ" : "")));
    if (d.aviso) sec.append(el("p", { class: "aviso" }, d.aviso));
    if (d.kpis && d.kpis.length) {
      sec.append(el("div", { class: "kpis" }, d.kpis.map((k) => el("div", { class: "kpi", title: k.nota || "" },
        el("div", { class: "e" }, k.etiqueta),
        el("div", { class: "v" }, typeof k.valor === "number" ? fmt(k.valor, k.unidad) : String(k.valor ?? "—") + (k.unidad && typeof k.valor !== "number" ? " " + k.unidad : "")),
        k.variacion_pct != null ? el("div", { class: "d", style: `color:var(${k.variacion_pct >= 0 ? "--ok" : "--mal"})` }, (k.variacion_pct >= 0 ? "▲ " : "▼ ") + nf.format(Math.abs(k.variacion_pct)) + " %" + (k.nota ? " " + k.nota : "")) : (k.nota ? el("div", { class: "e" }, k.nota) : null)))));
    }
    const vistas = (d.vistas || []).filter(Boolean);
    if (vistas.length) {
      const zona = el("div", { class: "vista" });
      if (vistas.length > 1) {
        const tabs = el("div", { class: "tabs", role: "tablist" });
        vistas.forEach((v, i) => tabs.append(el("button", { role: "tab", "aria-selected": i === 0 ? "true" : "false",
          onclick: (ev) => { tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", "false")); ev.currentTarget.setAttribute("aria-selected", "true"); dibujarVista(zona, v); } },
          { coropleta: "🗺 ", puntos: "📍 " }[v.tipo] || "", v.pestana || v.titulo || v.tipo)));
        sec.append(tabs);
      }
      sec.append(zona);
      // dibujar al entrar en pantalla
      const io = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) { io.disconnect(); dibujarVista(zona, vistas[0]); } }, { rootMargin: "300px" });
      io.observe(zona);
    }
    return sec;
  }

  async function iniciar() {
    let ind;
    try { ind = await json("datos/indice.json"); } catch (e) { document.getElementById("paneles").append(el("p", { class: "aviso" }, "No se pudo leer el índice de datos.")); return; }
    const fuentes = (await Promise.all(ind.fuentes.map((f) => json("datos/" + f.archivo).catch(() => null)))).filter(Boolean);
    fuentes.forEach((d) => { d.pais = d.pais || "Costa Rica"; if (d.tema === "region") d.tema = "finanzas"; });
    fuentes.sort((a, b) => (a.estado === "sin_datos") - (b.estado === "sin_datos") || (a.rank ?? 99) - (b.rank ?? 99));
    const cont = document.getElementById("paneles");
    // un bloque por área temática, en el orden de importancia comercial
    const temas = ORDEN_TEMAS.filter((t) => fuentes.some((d) => d.tema === t)).concat([...new Set(fuentes.map((d) => d.tema))].filter((t) => !ORDEN_TEMAS.includes(t)));
    const bloques = {};
    temas.forEach((t) => {
      const b = el("div", { class: "bloque", "data-tema": t }, el("h2", { class: "area" }, TEMAS[t] || t));
      bloques[t] = b; cont.append(b);
    });
    fuentes.forEach((d) => bloques[d.tema].append(panel(d)));
    const paises = ["Costa Rica", "El Salvador", "Panamá"].filter((x) => fuentes.some((d) => d.pais === x));
    // resumen
    const resumen = document.getElementById("resumen");
    const pintarResumen = (vis) => {
      const ok = vis.filter((d) => d.estado !== "sin_datos").length;
      const pend = vis.filter((d) => d.proxima_actualizacion && new Date(d.proxima_actualizacion + "T12:00:00") < hoy()).length;
      const prox = vis.map((d) => d.proxima_actualizacion).filter((x) => x && new Date(x + "T12:00:00") >= hoy()).sort()[0];
      resumen.replaceChildren(
        el("div", { class: "r" }, el("b", {}, String(ok)), el("span", {}, "fuentes con datos de " + vis.length)),
        el("div", { class: "r" }, el("b", {}, fecha(ind.generado).split(" ").slice(0, 3).join(" ")), el("span", {}, "última corrida de descarga")),
        el("div", { class: "r" }, el("b", {}, prox ? fecha(prox) : "—"), el("span", {}, "próxima publicación esperada")),
        el("div", { class: "r" }, el("b", {}, String(pend)), el("span", {}, "fuentes con publicación atrasada")));
    };
    // filtros: país y área temática (se guardan en la dirección: #pais=…&area=…)
    const fil = document.getElementById("filtros");
    const estado = { pais: "*", area: "*" };
    const leerHash = () => { const q = new URLSearchParams(location.hash.slice(1)); estado.pais = q.get("pais") || "*"; estado.area = q.get("area") || "*"; };
    const fila = (titulo, clave, opciones, nombres) => {
      const f = el("div", { class: "fila", role: "group", "aria-label": titulo }, el("span", { class: "rot" }, titulo));
      [["*", clave === "pais" ? "Todos" : "Todas"], ...opciones.map((o) => [o, nombres[o] || o])].forEach(([v, n]) =>
        f.append(el("button", { "data-k": clave, "data-v": v, onclick: () => { estado[clave] = v; aplicar(true); } }, n)));
      return f;
    };
    const aplicar = (escribir) => {
      fil.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(estado[b.dataset.k] === b.dataset.v)));
      const vis = [];
      cont.querySelectorAll(".panel").forEach((p) => {
        const d = fuentes.find((x) => x.id === p.id);
        const ver = (estado.pais === "*" || d.pais === estado.pais) && (estado.area === "*" || d.tema === estado.area);
        p.hidden = !ver; if (ver) vis.push(d);
      });
      cont.querySelectorAll(".bloque").forEach((b) => { b.hidden = !b.querySelector(".panel:not([hidden])"); });
      // botones sin resultados para la otra dimensión, atenuados
      fil.querySelectorAll("button[data-k=area]").forEach((b) => { b.disabled = b.dataset.v !== "*" && !fuentes.some((d) => d.tema === b.dataset.v && (estado.pais === "*" || d.pais === estado.pais)); });
      fil.querySelectorAll("button[data-k=pais]").forEach((b) => { b.disabled = b.dataset.v !== "*" && !fuentes.some((d) => d.pais === b.dataset.v && (estado.area === "*" || d.tema === estado.area)); });
      document.querySelectorAll("#tPend tbody tr").forEach((tr) => { tr.hidden = estado.pais !== "*" && tr.dataset.pais !== estado.pais; });
      pintarResumen(vis);
      if (escribir) history.replaceState(null, "", "#" + new URLSearchParams(Object.entries(estado).filter(([, v]) => v !== "*")).toString());
      mapas.forEach((m) => setTimeout(() => m.invalidateSize(), 50));
    };
    fil.append(fila("País", "pais", paises, {}), fila("Área", "area", temas, TEMAS));
    // pendientes
    if (ind.pendientes && ind.pendientes.length) {
      const tb = document.querySelector("#tPend tbody");
      ind.pendientes.forEach((p) => tb.append(el("tr", { "data-pais": p.pais || "Costa Rica" }, el("td", { class: "n" }, p.rank ?? ""), el("td", {}, p.pais || "Costa Rica"), el("td", {}, p.titulo), el("td", {}, p.institucion), el("td", {}, p.motivo))));
      document.getElementById("pendientes").hidden = false;
    }
    leerHash(); aplicar(false);
    addEventListener("hashchange", () => { leerHash(); aplicar(false); });
    document.getElementById("generado").textContent = "Generado: " + fecha(ind.generado) + ". Las descargas se repiten a diario; cada panel guarda su propia fecha.";
  }
  document.addEventListener("DOMContentLoaded", iniciar);
})();
