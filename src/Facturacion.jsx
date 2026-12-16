import { useState, useMemo } from "react";
import { db } from "./firebase";
import { collection, doc, runTransaction, updateDoc, onSnapshot } from "firebase/firestore";
import { useEffect } from "react";

/* Módulo de facturación: factura numerada (F-0001), con o sin IVA 19 %, con medio de pago.
   Recibe `ui` desde App.jsx (tema y componentes) para no importar App en círculo. */

export const IVA_PCT = 19;
export const MEDIOS = ["Efectivo", "Transferencia Bancolombia", "Nequi", "Tarjeta", "Otro"];

// Calcula subtotal, IVA y total. incluido = los valores digitados ya traen el IVA.
export function calcular(items, conIva, incluido) {
  const bruto = items.reduce((a, i) => a + (Number(i.cant) || 0) * (Number(i.valor) || 0), 0);
  if (!conIva) return { subtotal: bruto, iva: 0, total: bruto };
  if (incluido) { const subtotal = Math.round(bruto / (1 + IVA_PCT / 100)); return { subtotal, iva: bruto - subtotal, total: bruto }; }
  const iva = Math.round(bruto * IVA_PCT / 100);
  return { subtotal: bruto, iva, total: bruto + iva };
}
const pad = (n) => "F-" + String(n).padStart(4, "0");

// Número consecutivo atómico: config/facturas.n sube de 1 en 1 y crea la factura en la misma transacción.
async function crearFactura(data) {
  const cRef = doc(db, "config", "facturas"), fRef = doc(collection(db, "facturas"));
  return runTransaction(db, async (tx) => {
    const s = await tx.get(cRef);
    const n = (s.exists() ? Number(s.data().n) || 0 : 0) + 1;
    tx.set(cRef, { n }, { merge: true });
    tx.set(fRef, { ...data, n, numero: pad(n), createdAt: Date.now() });
    return pad(n);
  });
}

export default function Facturacion({ ui, duenos, mascotas, servicios, movs }) {
  const { T, money, hoy, H1, Card, Empty, Row, Pill, btnPrim, btnGhost, chip, chipOn } = ui;
  const [facturas, setFacturas] = useState([]);
  const [form, setForm] = useState(false), [ver, setVer] = useState(null);
  const [mes, setMes] = useState(hoy().slice(0, 7));
  useEffect(() => onSnapshot(collection(db, "facturas"), (s) => setFacturas(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.n - a.n))), []);

  const delMes = facturas.filter((f) => (f.fecha || "").slice(0, 7) === mes);
  const validas = delMes.filter((f) => f.estado !== "anulada");
  const suma = (k) => validas.reduce((a, f) => a + Number(f[k] || 0), 0);
  const meses = useMemo(() => { const s = new Set(facturas.map((f) => (f.fecha || "").slice(0, 7)).filter(Boolean)); s.add(hoy().slice(0, 7)); return [...s].sort().reverse(); }, [facturas]);
  const color = (e) => e === "pagada" ? T.ok : e === "anulada" ? T.danger : T.pend;

  return (
    <div>
      <Row between style={{ marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <H1>Facturación</H1>
        <Row style={{ gap: 8 }}>
          <select value={mes} onChange={(e) => setMes(e.target.value)} style={{ ...ui.inp, width: "auto" }}>{meses.map((m) => <option key={m} value={m}>{ui.nombreMes(m)}</option>)}</select>
          <button onClick={() => setForm(true)} style={btnPrim}>+ Nueva factura</button>
        </Row>
      </Row>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 16 }}>
        <ui.MiniStat label="Base (sin IVA)" value={money(suma("subtotal"))} color={T.cream} />
        <ui.MiniStat label="IVA 19 %" value={money(suma("iva"))} color={T.info} />
        <ui.MiniStat label="Total facturado" value={money(suma("total"))} color={T.tan} />
        <ui.MiniStat label="Pendiente de pago" value={money(validas.filter((f) => f.estado === "pendiente").reduce((a, f) => a + f.total, 0))} color={T.pend} />
      </div>
      <Card>
        {delMes.length === 0 ? <Empty texto="Sin facturas en este mes." /> : delMes.map((f) => (
          <Row key={f.id} between onClick={() => setVer(f)} style={{ padding: "11px 0", borderBottom: `1px solid ${T.line}`, cursor: "pointer", gap: 10, opacity: f.estado === "anulada" ? .5 : 1 }}>
            <div><b style={{ color: T.cream }}>{f.numero}</b> · {f.clienteNombre}<div style={{ fontSize: 12, color: T.dim }}>{f.fecha} · {f.medioPago || "—"} · {f.conIva ? "con IVA" : "sin IVA"}</div></div>
            <div style={{ textAlign: "right" }}><b>{money(f.total)}</b><div style={{ fontSize: 11.5, color: color(f.estado), fontWeight: 700 }}>{f.estado}</div></div>
          </Row>
        ))}
      </Card>
      {form && <FormFactura ui={ui} duenos={duenos} mascotas={mascotas} servicios={servicios} movs={movs} onClose={() => setForm(false)} onCreada={(f) => { setForm(false); }} />}
      {ver && <VerFactura ui={ui} f={facturas.find((x) => x.id === ver.id) || ver} duenos={duenos} onClose={() => setVer(null)} />}
    </div>
  );
}

function FormFactura({ ui, duenos, mascotas, movs, onClose }) {
  const { T, money, hoy, Modal, Label, Row, Grid2, inp, btnPrim, btnGhost, chip, chipOn, servInfo } = ui;
  const [duenoId, setDuenoId] = useState(""), [nombre, setNombre] = useState(""), [doc_, setDoc] = useState("");
  const [fecha, setFecha] = useState(hoy());
  const [items, setItems] = useState([{ desc: "", cant: 1, valor: "" }]);
  const [conIva, setConIva] = useState(true), [incluido, setIncluido] = useState(false);
  const [medio, setMedio] = useState("Transferencia Bancolombia"), [estado, setEstado] = useState("pagada");
  const [notas, setNotas] = useState(""), [g, setG] = useState(false);
  const [movIds, setMovIds] = useState([]);

  const dueno = duenos.find((d) => d.id === duenoId);
  const pendientes = useMemo(() => {
    if (!dueno) return [];
    const ids = mascotas.filter((m) => m.duenoId === dueno.id).map((m) => m.id);
    return movs.filter((m) => m.kind !== "abono" && m.estado !== "pagado" && ids.includes(m.mascotaId));
  }, [dueno, mascotas, movs]);
  const traer = () => {
    const nuevos = pendientes.map((m) => ({ desc: `${servInfo(m.tipoServicio).nombre} (${(mascotas.find((x) => x.id === m.mascotaId) || {}).nombre || ""}) ${m.fecha}`, cant: 1, valor: String(m.monto) }));
    setItems(nuevos.length ? nuevos : items); setMovIds(pendientes.map((m) => m.id));
  };
  const setItem = (i, k, v) => setItems((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const t = calcular(items, conIva, incluido);
  const validos = items.filter((i) => i.desc.trim() && Number(i.valor) > 0 && Number(i.cant) > 0);

  const guardar = async () => {
    const cli = dueno ? dueno.nombre : nombre.trim();
    if (!cli) return alert("Indica el cliente.");
    if (!validos.length) return alert("Agrega al menos un concepto con valor.");
    setG(true);
    try {
      const numero = await crearFactura({
        fecha, duenoId: duenoId || "", clienteNombre: cli, clienteTelefono: dueno ? dueno.telefono || "" : "", clienteDoc: doc_.trim(),
        items: validos.map((i) => ({ desc: i.desc.trim(), cant: Number(i.cant), valor: Number(i.valor) })),
        conIva, ivaIncluido: conIva && incluido, ivaPct: conIva ? IVA_PCT : 0, ...t, medioPago: medio, estado, notas: notas.trim(), movIds,
      });
      // Si la factura queda pagada, los servicios traídos pasan a «pagado» en el estado de cuenta del cliente.
      if (estado === "pagada") await Promise.all(movIds.map((id) => updateDoc(doc(db, "movimientos", id), { estado: "pagado", medioPago: medio }).catch(() => {})));
      alert("Factura " + numero + " creada."); onClose();
    } catch (e) { alert("Error: " + e.message); setG(false); }
  };

  return (
    <Modal title="Nueva factura" onClose={onClose}>
      <Label>Cliente</Label>
      <select value={duenoId} onChange={(e) => { setDuenoId(e.target.value); setMovIds([]); }} style={inp}><option value="">Otro (escribir nombre)…</option>{duenos.map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select>
      {!dueno && <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre o razón social" style={{ ...inp, marginTop: 8 }} />}
      <div style={{ height: 10 }} />
      <Grid2><div><Label>Fecha</Label><input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} style={inp} /></div><div><Label>CC / NIT (opcional)</Label><input value={doc_} onChange={(e) => setDoc(e.target.value)} style={inp} /></div></Grid2>

      <div style={{ height: 14 }} />
      <Row between><Label>Conceptos</Label>{pendientes.length > 0 && <button onClick={traer} style={{ ...btnGhost, padding: "5px 10px", fontSize: 12 }}>Traer {pendientes.length} servicio(s) pendiente(s)</button>}</Row>
      {items.map((it, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 54px 92px 26px", gap: 6, marginBottom: 6 }}>
          <input value={it.desc} onChange={(e) => setItem(i, "desc", e.target.value)} placeholder="Descripción" style={inp} />
          <input type="number" min="1" value={it.cant} onChange={(e) => setItem(i, "cant", e.target.value)} style={inp} />
          <input type="number" value={it.valor} onChange={(e) => setItem(i, "valor", e.target.value)} placeholder="Valor" style={inp} />
          <button onClick={() => setItems((p) => p.length > 1 ? p.filter((_, j) => j !== i) : p)} style={{ background: "none", border: "none", color: T.dim, cursor: "pointer" }}>✕</button>
        </div>
      ))}
      <button onClick={() => setItems((p) => [...p, { desc: "", cant: 1, valor: "" }])} style={{ ...btnGhost, padding: "6px 12px", fontSize: 12.5 }}>+ Concepto</button>

      <div style={{ height: 14 }} />
      <Label>IVA ({IVA_PCT} %)</Label>
      <Row style={{ gap: 8 }}>
        <button onClick={() => setConIva(true)} style={{ ...chip, ...(conIva ? chipOn : {}), flex: 1 }}>Cobra IVA</button>
        <button onClick={() => setConIva(false)} style={{ ...chip, ...(!conIva ? chipOn : {}), flex: 1 }}>No cobra IVA</button>
      </Row>
      {conIva && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: T.muted, marginTop: 8 }}><input type="checkbox" checked={incluido} onChange={(e) => setIncluido(e.target.checked)} /> Los valores digitados ya incluyen el IVA</label>}

      <div style={{ height: 14 }} />
      <Label>Medio de pago</Label>
      <Row style={{ gap: 6, flexWrap: "wrap" }}>{MEDIOS.map((m) => <button key={m} onClick={() => setMedio(m)} style={{ ...chip, ...(medio === m ? chipOn : {}), padding: "7px 10px", fontSize: 12.5 }}>{m}</button>)}</Row>
      <div style={{ height: 10 }} />
      <Label>Estado</Label>
      <Row style={{ gap: 8 }}>
        <button onClick={() => setEstado("pagada")} style={{ ...chip, ...(estado === "pagada" ? { background: T.okBg, borderColor: T.ok, color: T.ok } : {}), flex: 1 }}>✓ Pagada</button>
        <button onClick={() => setEstado("pendiente")} style={{ ...chip, ...(estado === "pendiente" ? { background: T.pendBg, borderColor: T.pend, color: T.pend } : {}), flex: 1 }}>⏳ Pendiente</button>
      </Row>
      <div style={{ height: 10 }} /><Label>Notas (opcional)</Label><input value={notas} onChange={(e) => setNotas(e.target.value)} style={inp} />

      <div style={{ marginTop: 16, background: T.surface2, borderRadius: 12, padding: "10px 14px", fontSize: 14 }}>
        <Row between><span>Subtotal</span><b>{money(t.subtotal)}</b></Row>
        <Row between><span>IVA {conIva ? IVA_PCT + " %" : "(no aplica)"}</span><b>{money(t.iva)}</b></Row>
        <Row between style={{ borderTop: `1px solid ${T.line2}`, marginTop: 6, paddingTop: 6, fontSize: 17 }}><b>Total</b><b style={{ color: T.tan }}>{money(t.total)}</b></Row>
      </div>
      <Row style={{ gap: 10, marginTop: 18 }}><button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Cancelar</button><button onClick={guardar} disabled={g} style={{ ...btnPrim, flex: 1 }}>{g ? "Guardando…" : "Emitir factura"}</button></Row>
    </Modal>
  );
}

function VerFactura({ ui, f, duenos, onClose }) {
  const { T, money, Modal, Row, btnPrim, btnGhost, waTel, PAGOS, TAGLINE, INSTAGRAM, logoCara, display } = ui;
  const tel = waTel(f.clienteTelefono || (duenos.find((d) => d.id === f.duenoId) || {}).telefono);
  const filas = (f.items || []).map((i) => `<tr><td>${i.desc}</td><td class="r">${i.cant}</td><td class="r">${money(i.valor)}</td><td class="r">${money(i.cant * i.valor)}</td></tr>`).join("");

  const imprimir = () => {
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${f.numero}</title><style>*{box-sizing:border-box;font-family:Arial}body{margin:0;padding:32px;color:#1c1712}.wrap{max-width:660px;margin:0 auto}.head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #d2772f;padding-bottom:14px}.brandwrap{display:flex;align-items:center;gap:12px}.brandwrap img{height:54px;width:54px;border-radius:11px;object-fit:cover}.brand{font-size:34px;font-weight:800;letter-spacing:3px}.brand small{display:block;font-size:11px;color:#d2772f;font-weight:700;letter-spacing:0}.meta{text-align:right;font-size:12px;color:#555;line-height:1.6}table{width:100%;border-collapse:collapse;font-size:13px;margin-top:16px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #eee}th{font-size:11px;text-transform:uppercase;color:#999}.r{text-align:right}.tot{margin-top:20px;margin-left:auto;width:300px;font-size:14px}.tot div{display:flex;justify-content:space-between;padding:5px 0}.tot .big{border-top:2px solid #1c1712;margin-top:6px;padding-top:10px;font-size:19px;font-weight:800}.pagos{margin-top:20px;padding:12px 14px;background:#faf3ea;border:1px solid #ecd9c2;border-radius:10px;font-size:13px;line-height:1.7}.anul{color:#c00;font-weight:800;font-size:22px;text-align:center;margin-top:10px}</style></head><body><div class="wrap"><div class="head"><div class="brandwrap"><img src="${logoCara}"/><div class="brand">ADOLF<small>${TAGLINE}</small></div></div><div class="meta"><b>Factura ${f.numero}</b><br>Fecha: ${f.fecha}<br>Estado: ${f.estado}</div></div>${f.estado === "anulada" ? '<div class="anul">ANULADA</div>' : ""}<p style="font-size:14px;margin-top:14px"><b>Cliente:</b> ${f.clienteNombre}${f.clienteDoc ? " · " + f.clienteDoc : ""}${f.clienteTelefono ? " · " + f.clienteTelefono : ""}</p><table><thead><tr><th>Concepto</th><th class="r">Cant.</th><th class="r">Valor</th><th class="r">Total</th></tr></thead><tbody>${filas}</tbody></table><div class="tot"><div><span>Subtotal</span><b>${money(f.subtotal)}</b></div><div><span>IVA ${f.conIva ? f.ivaPct + " %" : "(no aplica)"}</span><b>${money(f.iva)}</b></div><div class="big"><span>Total</span><span>${money(f.total)}</span></div></div><div class="pagos"><b>Medio de pago:</b> ${f.medioPago || "—"}${f.estado === "pendiente" ? "<br>" + PAGOS.map((p) => `${p.label}: <b>${p.valor}</b>`).join("<br>") : ""}</div>${f.notas ? `<p style="font-size:12px;color:#555">${f.notas}</p>` : ""}<p style="text-align:center;margin-top:24px;font-weight:800;letter-spacing:3px">ADOLF<br><span style="font-weight:400;font-size:11.5px;color:#c837ab;letter-spacing:0">Instagram · @${INSTAGRAM}</span></p></div><script>window.onload=function(){window.print()}<\/script></body></html>`;
    const w = window.open("", "_blank"); if (!w) return alert("Permite las ventanas emergentes."); w.document.write(html); w.document.close();
  };
  const texto = () => `🐾 *ADOLF* — Factura ${f.numero}\nCliente: ${f.clienteNombre}\n` + (f.items || []).map((i) => `• ${i.desc} x${i.cant}: ${money(i.cant * i.valor)}`).join("\n") + `\n\nSubtotal: ${money(f.subtotal)}\nIVA${f.conIva ? " " + f.ivaPct + " %" : " (no aplica)"}: ${money(f.iva)}\n*Total: ${money(f.total)}*\nMedio de pago: ${f.medioPago || "—"} (${f.estado})` + (f.estado === "pendiente" ? "\n\n*Medios de pago*\n" + PAGOS.map((p) => `${p.label}: ${p.valor}`).join("\n") : "\n\n¡Gracias! 🐾");

  // Anular no borra: la factura queda con su número, marcada «anulada». Si estaba pagada, sus servicios vuelven a pendiente.
  const anular = async () => {
    if (!confirm(`¿Anular la factura ${f.numero}?`)) return;
    await updateDoc(doc(db, "facturas", f.id), { estado: "anulada", anuladaAt: Date.now() });
    if (f.estado === "pagada") await Promise.all((f.movIds || []).map((id) => updateDoc(doc(db, "movimientos", id), { estado: "pendiente" }).catch(() => {})));
    onClose();
  };
  const marcarPagada = async () => {
    await updateDoc(doc(db, "facturas", f.id), { estado: "pagada", pagadaAt: Date.now() });
    await Promise.all((f.movIds || []).map((id) => updateDoc(doc(db, "movimientos", id), { estado: "pagado", medioPago: f.medioPago }).catch(() => {})));
  };

  return (
    <Modal title={`Factura ${f.numero}`} onClose={onClose}>
      <div style={{ fontSize: 13.5, lineHeight: 1.7 }}>
        <b style={{ color: T.cream }}>{f.clienteNombre}</b>{f.clienteDoc ? ` · ${f.clienteDoc}` : ""}<br /><span style={{ color: T.dim }}>{f.fecha} · {f.medioPago || "—"} · {f.estado}</span>
      </div>
      <div style={{ margin: "12px 0" }}>{(f.items || []).map((i, k) => <Row key={k} between style={{ padding: "5px 0", borderBottom: `1px solid ${T.line}`, fontSize: 13 }}><span>{i.desc} <span style={{ color: T.dim }}>x{i.cant}</span></span><b>{money(i.cant * i.valor)}</b></Row>)}</div>
      <Row between><span>Subtotal</span><b>{money(f.subtotal)}</b></Row>
      <Row between><span>IVA {f.conIva ? f.ivaPct + " %" : "(no aplica)"}</span><b>{money(f.iva)}</b></Row>
      <Row between style={{ borderTop: `1px solid ${T.line2}`, marginTop: 6, paddingTop: 6, fontSize: 18 }}><b>Total</b><b style={{ color: T.tan }}>{money(f.total)}</b></Row>
      <Row style={{ gap: 8, marginTop: 18, flexWrap: "wrap" }}>
        <button onClick={imprimir} style={{ ...btnPrim, flex: 1, minWidth: 120 }}>🖨️ Imprimir / PDF</button>
        <button onClick={() => window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto())}`, "_blank")} disabled={!tel} style={{ ...btnPrim, flex: 1, minWidth: 120, background: tel ? "linear-gradient(180deg,#3ed47e,#1faa5a)" : T.surface2, color: tel ? "#0e2412" : T.dim }}>💬 WhatsApp</button>
      </Row>
      {f.estado !== "anulada" && <Row style={{ gap: 8, marginTop: 10 }}>
        {f.estado === "pendiente" && <button onClick={marcarPagada} style={{ ...btnGhost, flex: 1 }}>✓ Marcar pagada</button>}
        <button onClick={anular} style={{ ...btnGhost, flex: 1, color: T.danger }}>Anular</button>
      </Row>}
    </Modal>
  );
}
