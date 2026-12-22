import { useState, useMemo } from "react";
import { db } from "./firebase";
import { collection, doc, addDoc, updateDoc, deleteDoc, writeBatch } from "firebase/firestore";

/* Agenda interactiva: calendario mensual + panel del día, filtros, formulario por pasos con
   calendario de rango (clic en el día inicial y clic en el final = todos los días en medio quedan marcados),
   atajos de fechas, varias mascotas a la vez y acciones rápidas por cita o por estadía completa.
   Recibe `ui` desde App.jsx (tema y componentes) para no importar App en círculo. */

const L = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;   // fecha local (no UTC)
const parse = (s) => new Date(s + "T00:00:00");
const addD = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return L(d); };
const hoyL = () => L(new Date());
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DIAS_CAB = ["L", "M", "X", "J", "V", "S", "D"];
const DIAS_LARGO = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MAX_DIAS = 60;
const bonita = (s) => { const d = parse(s); return `${DIAS_LARGO[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()].toLowerCase()}`; };
const corta = (s) => { const d = parse(s); return `${d.getDate()} ${MESES[d.getMonth()].slice(0, 3).toLowerCase()}`; };
const rangoDias = (a, b) => { const out = []; if (!a || !b || b < a) return out; for (let s = a; s <= b && out.length <= MAX_DIAS; s = addD(s, 1)) out.push(s); return out; };
const estDe = (c) => c.estado || "agendado";

/* ---------- Calendario reutilizable: mes + selección de rango por clic-clic ---------- */
function Calendario({ ui, mes, setMes, bloqueos = [], marcas = {}, seleccion, onPick, rango, hover, setHover }) {
  const { T } = ui;
  const y = mes.getFullYear(), m = mes.getMonth();
  const off = (new Date(y, m, 1).getDay() + 6) % 7;
  const celdas = [...Array(42)].map((_, i) => { const d = new Date(y, m, 1 - off + i); return { iso: L(d), d, fuera: d.getMonth() !== m }; });
  const hoy = hoyL();
  const bloqDia = (iso) => bloqueos.some((b) => b.fecha === iso && !b.hora);
  // rango a pintar: seleccionado, o vista previa mientras se elige el segundo día
  let a = rango?.desde, b = rango?.hasta;
  if (rango?.pendiente && hover) { a = hover < rango.desde ? hover : rango.desde; b = hover < rango.desde ? rango.desde : hover; }
  const nav = { background: T.surface2, border: `1px solid ${T.line2}`, color: T.text, borderRadius: 9, width: 34, height: 34, cursor: "pointer", fontSize: 15 };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, gap: 6 }}>
        <button onClick={() => setMes(new Date(y, m - 1, 1))} style={nav}>‹</button>
        <b style={{ fontFamily: ui.display, fontSize: 19, color: T.cream, letterSpacing: .5 }}>{MESES[m]} {y}</b>
        <button onClick={() => setMes(new Date(y, m + 1, 1))} style={nav}>›</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3, textAlign: "center", marginBottom: 3 }}>{DIAS_CAB.map((d) => <div key={d} style={{ fontSize: 10.5, color: T.dim, fontWeight: 700 }}>{d}</div>)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3 }} onMouseLeave={() => setHover && setHover("")}>
        {celdas.map(({ iso, d, fuera }) => {
          const enRango = a && b && iso >= a && iso <= b, extremo = iso === a || iso === b, sel = seleccion === iso, esHoy = iso === hoy, bq = bloqDia(iso), mk = marcas[iso];
          return (
            <button key={iso} onClick={() => onPick(iso)} onMouseEnter={() => setHover && setHover(iso)} style={{
              position: "relative", minHeight: ui.alto || 44, padding: "4px 2px", borderRadius: 9, cursor: "pointer", textAlign: "center",
              border: `1px solid ${extremo || sel ? T.rust : esHoy ? T.tan : enRango ? "#6a4620" : T.line}`,
              background: extremo ? T.rust : enRango ? "#4a2f17" : sel ? "#4a2f17" : fuera ? "transparent" : T.surface2,
              color: extremo ? "#241405" : fuera ? T.dim : T.cream, opacity: fuera ? .45 : 1,
            }}>
              <div style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.1, textDecoration: bq ? "line-through" : "none" }}>{d.getDate()}</div>
              {bq && <div style={{ fontSize: 9 }}>🔒</div>}
              {mk && !bq && <div style={{ display: "flex", justifyContent: "center", gap: 2, marginTop: 3, flexWrap: "wrap" }}>
                {mk.slice(0, 4).map((c, i) => <span key={i} style={{ width: 6, height: 6, borderRadius: 3, background: extremo ? "#241405" : c }} />)}
                {mk.length > 4 && <span style={{ fontSize: 8.5, fontWeight: 800, lineHeight: "6px" }}>+{mk.length - 4}</span>}
              </div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Formulario por pasos ---------- */
function FormCitaPro({ ui, mascotas, duenos, citas, bloqueos, inicial, onClose }) {
  const { T, Modal, Label, Row, inp, btnPrim, btnGhost, chip, chipOn, SERVICIOS, SLOTS_HORA, limitadoTarde, TOPE_TARDE, emojiMascota } = ui;
  const ini = inicial?.fecha || hoyL();
  const [pets, setPets] = useState(() => new Set(inicial?.mascotaId ? [inicial.mascotaId] : []));
  const [buscar, setBuscar] = useState("");
  const [tipo, setTipo] = useState(inicial?.tipo || "paseo");
  const [rango, setRango] = useState({ desde: ini, hasta: inicial?.hasta || ini, pendiente: false });
  const [hover, setHover] = useState("");
  const [mes, setMes] = useState(() => { const d = parse(ini); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [hora, setHora] = useState(""), [nota, setNota] = useState(""), [g, setG] = useState(false);

  const dueno = (id) => (duenos.find((d) => d.id === id) || {}).nombre || "";
  const q = buscar.trim().toLowerCase();
  const lista = mascotas.filter((m) => !q || (m.nombre || "").toLowerCase().includes(q) || dueno(m.duenoId).toLowerCase().includes(q));
  const alternar = (id) => setPets((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const todos = rangoDias(rango.desde, rango.hasta);
  const bloq = (d) => bloqueos.some((b) => b.fecha === d && !b.hora);
  const dias = todos.filter((d) => !bloq(d)), saltados = todos.length - dias.length;
  const total = dias.length * pets.size;
  const slots = SLOTS_HORA.filter((s) => !limitadoTarde(tipo) || s <= TOPE_TARDE);
  const bloqHoras = bloqueos.filter((b) => b.hora && todos.includes(b.fecha)).map((b) => b.hora);

  const elegir = (iso) => {
    setRango((r) => {
      if (!r.pendiente) return { desde: iso, hasta: iso, pendiente: true };                   // 1.er clic: día inicial
      return iso < r.desde ? { desde: iso, hasta: r.desde, pendiente: false } : { desde: r.desde, hasta: iso, pendiente: false };   // 2.º clic: día final
    });
  };
  const atajo = (a, b) => { setRango({ desde: a, hasta: b, pendiente: false }); const d = parse(a); setMes(new Date(d.getFullYear(), d.getMonth(), 1)); };
  const hoy = hoyL(), manana = addD(hoy, 1);
  const sab = (() => { const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7)); return L(d); })();
  const ATAJOS = [["Hoy", hoy, hoy], ["Mañana", manana, manana], ["Fin de semana", sab, addD(sab, 1)], ["Próx. 7 días", hoy, addD(hoy, 6)], ["Próx. 15 días", hoy, addD(hoy, 14)], ["Próx. 30 días", hoy, addD(hoy, 29)]];

  const guardar = async () => {
    if (!pets.size) return alert("Elige al menos una mascota.");
    if (!hora) return alert("Elige la hora.");
    if (!dias.length) return alert("Todos esos días están bloqueados.");
    if (todos.length > MAX_DIAS) return alert(`Máximo ${MAX_DIAS} días por vez.`);
    if (total > 1 && !confirm(`Se crearán ${total} citas. ¿Continuar?`)) return;
    setG(true);
    try {
      const multi = dias.length > 1;
      const b = writeBatch(db);
      [...pets].forEach((mascotaId, idxPet) => {
        const grupoId = multi ? `g${Date.now().toString(36)}_${idxPet}_${mascotaId.slice(0, 6)}` : "";
        dias.forEach((d) => b.set(doc(collection(db, "citas")), { mascotaId, tipoServicio: tipo, fecha: d, hora, nota: nota.trim(), estado: "agendado", facturado: false, createdAt: Date.now(), ...(multi ? { grupoId, grupoDesde: dias[0], grupoHasta: dias[dias.length - 1] } : {}) }));
      });
      await b.commit(); onClose();
    } catch (e) { alert("Error: " + e.message); setG(false); }
  };

  const Paso = ({ n, t, children }) => (
    <div style={{ marginBottom: 18 }}>
      <Row style={{ gap: 8, marginBottom: 8 }}><span style={{ width: 22, height: 22, borderRadius: 11, background: T.rust, color: "#241405", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center" }}>{n}</span><b style={{ color: T.cream, fontSize: 14.5 }}>{t}</b></Row>
      {children}
    </div>
  );
  const nombresSel = mascotas.filter((m) => pets.has(m.id)).map((m) => m.nombre).join(", ");

  return (
    <Modal title="Nueva cita" onClose={onClose}>
      <Paso n="1" t={`¿Para quién? ${pets.size ? `(${pets.size})` : ""}`}>
        <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="🔍 Buscar mascota o dueño…" style={{ ...inp, marginBottom: 8 }} />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 128, overflowY: "auto" }}>
          {lista.length === 0 && <span style={{ fontSize: 12.5, color: T.dim }}>Sin resultados.</span>}
          {lista.map((m) => <button key={m.id} onClick={() => alternar(m.id)} style={{ ...chip, ...(pets.has(m.id) ? chipOn : {}), padding: "7px 11px", fontSize: 12.5 }}>{pets.has(m.id) ? "✓ " : ""}{emojiMascota(m.tipo)} {m.nombre}{dueno(m.duenoId) ? <span style={{ opacity: .6, fontWeight: 500 }}> · {dueno(m.duenoId).split(" ")[0]}</span> : null}</button>)}
        </div>
        <div style={{ fontSize: 11.5, color: T.dim, marginTop: 5 }}>Puedes marcar varias mascotas para agendarlas juntas.</div>
      </Paso>

      <Paso n="2" t="Servicio">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(112px,1fr))", gap: 6 }}>
          {SERVICIOS.map((s) => <button key={s.id} onClick={() => { setTipo(s.id); setHora(""); }} style={{ ...chip, ...(tipo === s.id ? chipOn : {}), padding: "10px 6px", textAlign: "center", lineHeight: 1.25 }}><div style={{ fontSize: 22 }}>{s.icon}</div><div style={{ fontSize: 11.5 }}>{s.nombre}</div></button>)}
        </div>
      </Paso>

      <Paso n="3" t="Fechas">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {ATAJOS.map(([l, a, b]) => <button key={l} onClick={() => atajo(a, b)} style={{ ...chip, padding: "5px 10px", fontSize: 12 }}>{l}</button>)}
        </div>
        <Calendario ui={ui} mes={mes} setMes={setMes} bloqueos={bloqueos} rango={rango} onPick={elegir} hover={hover} setHover={setHover} />
        <div style={{ marginTop: 8, background: T.surface2, border: `1px dashed ${T.line2}`, borderRadius: 10, padding: "8px 11px", fontSize: 12.5, color: T.muted }}>
          {rango.pendiente
            ? <>👉 Ahora toca el <b style={{ color: T.tan }}>día final</b>, o toca el mismo día para agendar solo uno.</>
            : rango.desde === rango.hasta
              ? <>📅 <b style={{ color: T.cream }}>{bonita(rango.desde)}</b>. Para varios días, toca otro día para empezar un rango nuevo: primero el inicial, luego el final.</>
              : <>🗓️ <b style={{ color: T.cream }}>{corta(rango.desde)} → {corta(rango.hasta)}</b> · {dias.length} día{dias.length !== 1 ? "s" : ""} seguidos{saltados ? ` (${saltados} bloqueado${saltados !== 1 ? "s" : ""} se salta${saltados !== 1 ? "n" : ""})` : ""}</>}
        </div>
        {todos.length > MAX_DIAS && <div style={{ fontSize: 12, color: T.danger, marginTop: 6 }}>Máximo {MAX_DIAS} días por vez.</div>}
      </Paso>

      <Paso n="4" t={`Hora${dias.length > 1 ? " (la misma todos los días)" : ""}`}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(64px,1fr))", gap: 6 }}>
          {slots.map((s) => { const b = bloqHoras.includes(s), n = dias.length === 1 ? citas.filter((c) => c.fecha === dias[0] && c.hora === s && estDe(c) !== "rechazado").length : 0, on = hora === s;
            return <button key={s} disabled={b} onClick={() => setHora(s)} style={{ ...chip, ...(on ? chipOn : {}), padding: "8px 0", fontSize: 12.5, opacity: b ? .4 : 1, textDecoration: b ? "line-through" : "none", position: "relative" }}>{s}{n > 0 && <span style={{ position: "absolute", top: 1, right: 4, fontSize: 9, color: T.rustSoft }}>•{n}</span>}</button>; })}
        </div>
        {limitadoTarde(tipo) && <div style={{ fontSize: 11, color: T.dim, marginTop: 5 }}>Paseo y baño solo hasta las 6:00 PM.</div>}
      </Paso>

      <Paso n="5" t="Nota (opcional)"><input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="ej. recoger en casa, trae comida propia…" style={inp} /></Paso>

      <div style={{ position: "sticky", bottom: -4, background: T.card, borderTop: `1px solid ${T.line2}`, margin: "0 -4px", padding: "10px 4px 2px" }}>
        <div style={{ fontSize: 12.5, color: T.muted, marginBottom: 8, lineHeight: 1.5 }}>
          {pets.size ? <b style={{ color: T.cream }}>{nombresSel}</b> : "Sin mascota"} · {ui.servInfo(tipo).icon} {ui.servInfo(tipo).nombre} · {dias.length === 0 ? "sin fechas" : dias.length === 1 ? corta(dias[0]) : `${corta(dias[0])} → ${corta(dias[dias.length - 1])}`}{hora ? ` · ${hora}` : ""}
        </div>
        <Row style={{ gap: 10 }}><button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Cancelar</button><button onClick={guardar} disabled={g} style={{ ...btnPrim, flex: 2 }}>{g ? "Guardando…" : total > 1 ? `Agendar ${total} citas` : "Agendar"}</button></Row>
      </div>
    </Modal>
  );
}

/* ---------- Mover una cita (fecha y hora) ---------- */
function FormMover({ ui, cita, movs, onClose }) {
  const { T, Modal, Label, Row, inp, btnPrim, btnGhost, SLOTS_HORA } = ui;
  const [fecha, setFecha] = useState(cita.fecha), [hora, setHora] = useState(cita.hora || "09:00"), [g, setG] = useState(false);
  const guardar = async () => {
    setG(true);
    try {
      await updateDoc(doc(db, "citas", cita.id), { fecha, hora });
      for (const m of movs.filter((x) => x.citaId === cita.id)) await updateDoc(doc(db, "movimientos", m.id), { fecha });
      onClose();
    } catch (e) { alert("Error: " + e.message); setG(false); }
  };
  return (
    <Modal title="Mover cita" onClose={onClose}>
      <Label>Nueva fecha</Label><input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} style={inp} />
      <div style={{ height: 12 }} /><Label>Nueva hora</Label>
      <select value={hora} onChange={(e) => setHora(e.target.value)} style={inp}>{SLOTS_HORA.map((s) => <option key={s}>{s}</option>)}</select>
      <Row style={{ gap: 10, marginTop: 18 }}><button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Cancelar</button><button onClick={guardar} disabled={g || !fecha} style={{ ...btnPrim, flex: 1 }}>{g ? "Guardando…" : "Mover"}</button></Row>
    </Modal>
  );
}

/* ---------- Agenda ---------- */
export default function AgendaPro({ ui, mascotas, duenos, servicios, citas, movs, bloqueos = [] }) {
  const { T, display, H1, H2, Card, Row, btnPrim, btnGhost, btnSmall, xBtn, chip, chipOn, servInfo, FormBloqueo } = ui;
  const [mes, setMes] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [dia, setDia] = useState(hoyL());
  const [filtro, setFiltro] = useState("todas"), [buscar, setBuscar] = useState("");
  const [form, setForm] = useState(null), [mover, setMover] = useState(null), [bloqueo, setBloqueo] = useState(false);

  const nombreMascota = (id) => (mascotas.find((m) => m.id === id) || {}).nombre || "—";
  const duenoDe = (id) => { const m = mascotas.find((x) => x.id === id); return m ? (duenos.find((d) => d.id === m.duenoId) || {}).nombre || "" : ""; };
  const emo = (id) => ui.emojiMascota((mascotas.find((m) => m.id === id) || {}).tipo);
  const colorEstado = (e) => e === "completado" ? T.ok : e === "solicitado" ? T.rustSoft : e === "rechazado" ? T.danger : T.pend;
  const labelEstado = (e) => e === "completado" ? "Completado" : e === "solicitado" ? "Por confirmar" : e === "rechazado" ? "Rechazada" : "Agendado";

  const q = buscar.trim().toLowerCase();
  const pasa = (c) => {
    const e = estDe(c);
    if (filtro === "porconfirmar" && e !== "solicitado") return false;
    if (filtro === "agendadas" && e !== "agendado") return false;
    if (filtro === "completadas" && e !== "completado") return false;
    if (filtro === "todas" && e === "rechazado") return false;
    return !q || nombreMascota(c.mascotaId).toLowerCase().includes(q) || duenoDe(c.mascotaId).toLowerCase().includes(q);
  };
  const visibles = useMemo(() => citas.filter(pasa), [citas, filtro, q, mascotas, duenos]);
  const marcas = useMemo(() => { const m = {}; visibles.forEach((c) => { (m[c.fecha] = m[c.fecha] || []).push(colorEstado(estDe(c))); }); return m; }, [visibles]);
  const delDia = visibles.filter((c) => c.fecha === dia).sort((a, b) => (a.hora || "").localeCompare(b.hora || ""));
  const bloqDia = bloqueos.filter((b) => b.fecha === dia);
  const solicitudes = citas.filter((c) => estDe(c) === "solicitado").sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  const hoy = hoyL();
  const nHoy = citas.filter((c) => c.fecha === hoy && ["agendado", "solicitado"].includes(estDe(c))).length;
  const finSem = addD(hoy, 6);
  const nSemana = citas.filter((c) => c.fecha >= hoy && c.fecha <= finSem && ["agendado", "solicitado"].includes(estDe(c))).length;

  const irA = (iso) => { setDia(iso); const d = parse(iso); setMes(new Date(d.getFullYear(), d.getMonth(), 1)); };

  /* --- acciones (misma lógica de cobro que antes: completar = cargo automático) --- */
  const confirmar = (c) => updateDoc(doc(db, "citas", c.id), { estado: "agendado" });
  const rechazar = async (c) => { if (confirm("¿Rechazar esta solicitud? Se le avisará al cliente.")) await updateDoc(doc(db, "citas", c.id), { estado: "rechazado" }); };
  const tieneFactura = (c) => movs.find((x) => x.citaId === c.id && x.facturaId);
  const borrar = async (c, pregunta = true) => {
    const fac = tieneFactura(c);
    if (fac) return alert(`No puedes eliminar esta cita porque ya fue facturada (${fac.facturaNumero}). Anula la factura primero.`);
    if (pregunta && !confirm("¿Eliminar esta cita?")) return;
    for (const m of movs.filter((x) => x.citaId === c.id)) await deleteDoc(doc(db, "movimientos", m.id));
    await deleteDoc(doc(db, "citas", c.id));
  };
  const completar = async (c, avisar = true) => {
    const serv = servicios.find((s) => s.mascotaId === c.mascotaId && s.tipo === c.tipoServicio) || servicios.find((s) => s.mascotaId === c.mascotaId);
    if (serv && !movs.find((m) => m.citaId === c.id)) await addDoc(collection(db, "movimientos"), { kind: "cargo", citaId: c.id, mascotaId: c.mascotaId, servicioId: serv.id, tipoServicio: c.tipoServicio, modalidad: serv.modalidad, unidad: serv.unidad, fecha: c.fecha, cantidad: 1, monto: Number(serv.valor || 0), estado: "pendiente", notas: "Servicio agendado", createdAt: Date.now() });
    await updateDoc(doc(db, "citas", c.id), { estado: "completado", facturado: !!serv });
    if (!serv && avisar) alert("Cita completada. Aún no tiene tarifa, así que no se facturó: crea la tarifa en el perfil de la mascota.");
    return !!serv;
  };
  const revertir = async (c) => {
    const fac = tieneFactura(c);
    if (fac) return alert(`Este servicio ya está en la factura ${fac.facturaNumero}. Anula la factura primero para deshacer.`);
    for (const m of movs.filter((x) => x.citaId === c.id)) await deleteDoc(doc(db, "movimientos", m.id));
    await updateDoc(doc(db, "citas", c.id), { estado: "agendado", facturado: false });
  };
  const delGrupo = (c) => citas.filter((x) => x.grupoId && x.grupoId === c.grupoId).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const completarGrupo = async (c) => {
    const pend = delGrupo(c).filter((x) => estDe(x) === "agendado");
    if (!pend.length || !confirm(`¿Completar y facturar los ${pend.length} día(s) agendados de esta estadía (${corta(c.grupoDesde)} → ${corta(c.grupoHasta)})?`)) return;
    let sinTarifa = 0; for (const x of pend) if (!(await completar(x, false))) sinTarifa++;
    if (sinTarifa) alert(`${sinTarifa} día(s) quedaron sin facturar porque la mascota no tiene tarifa.`);
  };
  const eliminarGrupo = async (c) => {
    const pend = delGrupo(c).filter((x) => estDe(x) !== "completado");
    if (!pend.length || !confirm(`¿Eliminar los ${pend.length} día(s) pendientes de esta estadía? Los días ya completados se conservan.`)) return;
    for (const x of pend) await borrar(x, false);
  };
  const confirmarTodas = async () => { if (confirm(`¿Confirmar las ${solicitudes.length} solicitudes?`)) for (const c of solicitudes) await confirmar(c); };
  const quitarBloqueo = async (b) => { if (confirm("¿Quitar este bloqueo?")) await deleteDoc(doc(db, "bloqueos", b.id)); };

  const tile = (n, label, color, on) => <button onClick={on} style={{ flex: "1 1 110px", background: T.surface2, border: `1px solid ${T.line}`, borderRadius: 12, padding: "9px 10px", textAlign: "center", cursor: "pointer" }}><div style={{ fontSize: 22, fontWeight: 800, color }}>{n}</div><div style={{ fontSize: 10.5, color: T.dim, textTransform: "uppercase", letterSpacing: .5 }}>{label}</div></button>;
  const FILTROS = [["todas", "Todas"], ["porconfirmar", `🔔 Por confirmar${solicitudes.length ? ` (${solicitudes.length})` : ""}`], ["agendadas", "Agendadas"], ["completadas", "Completadas"]];

  return (
    <div style={{ animation: "pop .35s ease" }}>
      <Row between style={{ flexWrap: "wrap", gap: 8 }}>
        <H1>Agenda</H1>
        <Row style={{ gap: 8 }}><button onClick={() => setBloqueo(true)} style={btnGhost}>🔒 Bloquear</button><button onClick={() => setForm({ fecha: dia >= hoy ? dia : hoy })} style={btnPrim} disabled={mascotas.length === 0}>+ Nueva cita</button></Row>
      </Row>

      <Row style={{ gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        {tile(nHoy, "Hoy", T.pend, () => irA(hoy))}
        {tile(nSemana, "Próx. 7 días", T.tan, () => irA(hoy))}
        {tile(solicitudes.length, "Por confirmar", T.rustSoft, () => setFiltro("porconfirmar"))}
      </Row>

      {solicitudes.length > 0 && (
        <Card style={{ marginTop: 14, borderColor: T.rust }}>
          <Row between style={{ flexWrap: "wrap", gap: 8 }}><H2>🔔 {solicitudes.length} solicitud{solicitudes.length !== 1 ? "es" : ""} de clientes por confirmar</H2>{solicitudes.length > 1 && <button onClick={confirmarTodas} style={{ ...btnSmall, background: `linear-gradient(180deg,#86d18e,${T.ok})`, color: "#0e2412" }}>✓ Confirmar todas</button>}</Row>
          {solicitudes.map((c) => { const inf = servInfo(c.tipoServicio); return (
            <Row key={c.id} between style={{ padding: "9px 0", borderBottom: `1px solid ${T.line}`, gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13.5, cursor: "pointer" }} onClick={() => irA(c.fecha)}>{inf.icon} {nombreMascota(c.mascotaId)} · {inf.nombre}<div style={{ fontSize: 11.5, color: T.muted }}>{bonita(c.fecha)} · {c.hora}{c.nota ? ` · ${c.nota}` : ""}</div></div>
              <Row style={{ gap: 6 }}>
                <button onClick={() => confirmar(c)} style={{ ...btnSmall, background: `linear-gradient(180deg,#86d18e,${T.ok})`, color: "#0e2412" }}>✓ Confirmar</button>
                <button onClick={() => rechazar(c)} style={{ ...btnGhost, color: T.danger, borderColor: "#4a2a22", padding: "7px 10px", fontSize: 12.5 }}>Rechazar</button>
              </Row>
            </Row>
          ); })}
        </Card>
      )}

      <Row style={{ gap: 6, marginTop: 14, flexWrap: "wrap" }}>
        {FILTROS.map(([k, l]) => <button key={k} onClick={() => setFiltro(k)} style={{ ...chip, padding: "7px 11px", fontSize: 12.5, ...(filtro === k ? chipOn : {}) }}>{l}</button>)}
        <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="🔍 Buscar mascota o dueño…" style={{ ...ui.inp, flex: "1 1 180px", width: "auto", padding: "8px 11px", fontSize: 13 }} />
      </Row>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(310px,1fr))", gap: 14, marginTop: 14, alignItems: "start" }}>
        <Card>
          <Calendario ui={{ ...ui, alto: 52 }} mes={mes} setMes={setMes} bloqueos={bloqueos} marcas={marcas} seleccion={dia} onPick={irA} />
          <Row style={{ gap: 10, marginTop: 10, flexWrap: "wrap", fontSize: 10.5, color: T.dim }}>
            {[["agendado", T.pend], ["solicitado", T.rustSoft], ["completado", T.ok]].map(([e, c]) => <span key={e}><span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: c, marginRight: 4 }} />{labelEstado(e)}</span>)}
            <button onClick={() => irA(hoy)} style={{ ...chip, padding: "3px 9px", fontSize: 11, marginLeft: "auto" }}>Ir a hoy</button>
          </Row>
        </Card>

        <Card>
          <Row between style={{ gap: 8, flexWrap: "wrap" }}>
            <div><div style={{ fontFamily: display, fontSize: 21, fontWeight: 700, color: T.cream, textTransform: "capitalize" }}>{bonita(dia)}{dia === hoy ? " · hoy" : ""}</div><div style={{ fontSize: 12, color: T.dim }}>{delDia.length} cita{delDia.length !== 1 ? "s" : ""}</div></div>
            <button onClick={() => setForm({ fecha: dia })} style={btnSmall} disabled={mascotas.length === 0}>＋ Agendar aquí</button>
          </Row>
          {bloqDia.map((b) => <div key={b.id} style={{ background: "#3a1f1a", border: `1px solid ${T.danger}`, borderRadius: 9, padding: "6px 9px", marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}><span style={{ fontSize: 12, color: T.danger, fontWeight: 700 }}>🔒 {b.hora ? b.hora : "Día bloqueado"}{b.motivo ? ` · ${b.motivo}` : ""}</span><button onClick={() => quitarBloqueo(b)} style={xBtn}>✕</button></div>)}
          {delDia.length === 0 ? <div style={{ textAlign: "center", padding: "26px 0", color: T.dim, fontSize: 13 }}>Sin citas este día.<br /><button onClick={() => setForm({ fecha: dia })} style={{ ...btnGhost, marginTop: 10 }} disabled={mascotas.length === 0}>Agendar una</button></div> : delDia.map((c) => {
            const inf = servInfo(c.tipoServicio), est = estDe(c), g = c.grupoId ? delGrupo(c) : null, idx = g ? g.findIndex((x) => x.id === c.id) + 1 : 0;
            const mv = est === "completado" ? movs.find((x) => x.citaId === c.id) : null;
            return (
              <div key={c.id} style={{ background: T.surface2, border: est === "solicitado" ? `1px dashed ${T.rust}` : `1px solid ${T.line2}`, borderLeft: `4px solid ${colorEstado(est)}`, borderRadius: 12, padding: "10px 12px", marginTop: 10 }}>
                <Row between style={{ gap: 8, alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: T.tan }}>{c.hora || "--:--"} · {inf.icon} {inf.nombre}</div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: T.cream, textDecoration: est === "rechazado" ? "line-through" : "none" }}>{emo(c.mascotaId)} {nombreMascota(c.mascotaId)}</div>
                    <div style={{ fontSize: 11.5, color: T.muted }}>{duenoDe(c.mascotaId)}{c.nota ? ` · ${c.nota}` : ""}</div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 800, color: colorEstado(est), border: `1px solid ${colorEstado(est)}`, borderRadius: 7, padding: "2px 7px" }}>{labelEstado(est)}</span>
                    {g && <div style={{ fontSize: 10.5, color: T.tan, marginTop: 4 }}>🗓️ Día {idx} de {g.length}</div>}
                    {est === "completado" && c.facturado && <div style={{ fontSize: 10.5, marginTop: 3, color: mv && mv.facturaNumero ? T.ok : T.pend }}>{mv && mv.facturaNumero ? `🧾 ${mv.facturaNumero}` : "por facturar"}</div>}
                  </div>
                </Row>
                <Row style={{ gap: 6, marginTop: 9, flexWrap: "wrap" }}>
                  {est === "solicitado" && <><button onClick={() => confirmar(c)} style={{ ...btnSmall, background: `linear-gradient(180deg,#86d18e,${T.ok})`, color: "#0e2412" }}>✓ Confirmar</button><button onClick={() => rechazar(c)} style={{ ...btnGhost, color: T.danger, padding: "6px 10px", fontSize: 12 }}>Rechazar</button></>}
                  {est === "agendado" && <button onClick={() => completar(c)} style={{ ...btnSmall, background: `linear-gradient(180deg,#86d18e,${T.ok})`, color: "#0e2412" }}>✓ Completar y facturar</button>}
                  {est === "completado" && <button onClick={() => revertir(c)} style={{ ...btnGhost, padding: "6px 10px", fontSize: 12 }}>↩ Deshacer</button>}
                  {(est === "agendado" || est === "solicitado") && <button onClick={() => setMover(c)} style={{ ...btnGhost, padding: "6px 10px", fontSize: 12 }}>📅 Mover</button>}
                  {g && est === "agendado" && g.filter((x) => estDe(x) === "agendado").length > 1 && <button onClick={() => completarGrupo(c)} style={{ ...btnGhost, color: T.tan, borderColor: T.tan, padding: "6px 10px", fontSize: 12 }}>🗓️ Completar toda la estadía</button>}
                  {g && est !== "completado" && g.length > 1 && <button onClick={() => eliminarGrupo(c)} style={{ ...btnGhost, color: T.danger, padding: "6px 10px", fontSize: 12 }}>Eliminar estadía</button>}
                  {est !== "completado" && <button onClick={() => borrar(c)} title="Eliminar esta cita" style={{ ...xBtn, marginLeft: "auto", fontSize: 15 }}>🗑️</button>}
                </Row>
              </div>
            );
          })}
        </Card>
      </div>
      <p style={{ fontSize: 11.5, color: T.dim, marginTop: 12 }}>Toca un día del calendario para ver sus citas. En «Nueva cita» toca el día inicial y luego el final: todos los días en medio quedan agendados. Completar una cita crea el cobro automático y aparece en Facturación.</p>

      {form && <FormCitaPro ui={ui} mascotas={mascotas} duenos={duenos} citas={citas} bloqueos={bloqueos} inicial={form} onClose={() => setForm(null)} />}
      {mover && <FormMover ui={ui} cita={mover} movs={movs} onClose={() => setMover(null)} />}
      {bloqueo && <FormBloqueo bloqueos={bloqueos} onClose={() => setBloqueo(false)} />}
    </div>
  );
}
