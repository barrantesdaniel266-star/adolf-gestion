import { useState, useMemo, useEffect } from "react";
import { db } from "./firebase";
import { collection, doc, runTransaction, updateDoc, onSnapshot } from "firebase/firestore";
import { IVA_PCT, calcular } from "./Facturacion";

/* Módulo de cotizaciones: mismo criterio que Facturación (consecutivo C-0001 en transacción, IVA 19 % opcional,
   imprimir / WhatsApp). Sirve para cotizarle a un cliente nuevo o existente cuánto le queda un servicio.
   Una cotización no toca servicios ni cartera: solo es un documento con vigencia. */

const pad = (n) => "C-" + String(n).padStart(4, "0");
const VIGENCIA_DIAS = 15;
const sumarDias = (iso, d) => { const x = new Date(iso + "T00:00:00"); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

async function crearCotizacion(data) {
  const cRef = doc(db, "config", "cotizaciones"), qRef = doc(collection(db, "cotizaciones"));
  return runTransaction(db, async (tx) => {
    const s = await tx.get(cRef);
    const n = (s.exists() ? Number(s.data().n) || 0 : 0) + 1, numero = pad(n);
    tx.set(cRef, { n }, { merge: true });
    tx.set(qRef, { ...data, n, numero, estado: "vigente", createdAt: Date.now() });
    return numero;
  });
}

export default function Cotizacion({ ui, duenos, servicios }) {
  const { T, money, hoy, H1, Card, Empty, Row, btnPrim } = ui;
  const [cots, setCots] = useState([]), [form, setForm] = useState(false), [ver, setVer] = useState(null);
  useEffect(() => onSnapshot(collection(db, "cotizaciones"), (s) => setCots(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.n - a.n))), []);
  const vencida = (c) => c.estado === "vigente" && c.vence && c.vence < hoy();
  const estadoDe = (c) => (vencida(c) ? "vencida" : c.estado);
  const color = (e) => e === "aceptada" ? T.ok : e === "rechazada" || e === "anulada" ? T.danger : e === "vencida" ? T.dim : T.pend;
  const vigentes = cots.filter((c) => estadoDe(c) === "vigente");

  return (
    <div>
      <Row between style={{ marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <H1>Cotizaciones</H1>
        <button onClick={() => setForm(true)} style={btnPrim}>+ Nueva cotización</button>
      </Row>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 16 }}>
        <ui.MiniStat label="Vigentes" value={vigentes.length} color={T.pend} />
        <ui.MiniStat label="Valor vigente" value={money(vigentes.reduce((a, c) => a + Number(c.total || 0), 0))} color={T.tan} />
        <ui.MiniStat label="Aceptadas" value={cots.filter((c) => c.estado === "aceptada").length} color={T.ok} />
      </div>
      <Card>
        {cots.length === 0 ? <Empty texto="Aún no hay cotizaciones. Crea una para enviarle a quien está cotizando." /> : cots.map((c) => (
          <Row key={c.id} between onClick={() => setVer(c)} style={{ padding: "11px 0", borderBottom: `1px solid ${T.line}`, cursor: "pointer", gap: 10, opacity: c.estado === "anulada" ? .5 : 1 }}>
            <div><b style={{ color: T.cream }}>{c.numero}</b> · {c.clienteNombre}<div style={{ fontSize: 12, color: T.dim }}>{c.fecha} · vence {c.vence} · {c.conIva ? "con IVA" : "sin IVA"}</div></div>
            <div style={{ textAlign: "right" }}><b>{money(c.total)}</b><div style={{ fontSize: 11.5, color: color(estadoDe(c)), fontWeight: 700 }}>{estadoDe(c)}</div></div>
          </Row>
        ))}
      </Card>
      {form && <FormCotizacion ui={ui} duenos={duenos} servicios={servicios} onClose={() => setForm(false)} />}
      {ver && <VerCotizacion ui={ui} c={cots.find((x) => x.id === ver.id) || ver} estado={estadoDe(cots.find((x) => x.id === ver.id) || ver)} duenos={duenos} onClose={() => setVer(null)} />}
    </div>
  );
}

function FormCotizacion({ ui, duenos, servicios, onClose }) {
  const { T, money, hoy, Modal, Label, Row, Grid2, inp, btnPrim, btnGhost, chip, chipOn, SERVICIOS } = ui;
  const [duenoId, setDuenoId] = useState(""), [nombre, setNombre] = useState(""), [tel, setTel] = useState("");
  const [fecha, setFecha] = useState(hoy()), [dias, setDias] = useState(VIGENCIA_DIAS);
  const [items, setItems] = useState([{ tipo: "", desc: "", cant: 1, valor: "" }]);
  const [conIva, setConIva] = useState(false), [incluido, setIncluido] = useState(false);
  const [notas, setNotas] = useState(""), [g, setG] = useState(false);
  const dueno = duenos.find((d) => d.id === duenoId);

  // Precio sugerido = la tarifa más reciente registrada para ese servicio
  const sugerido = (tipo) => { const v = servicios.filter((s) => s.tipo === tipo && Number(s.valor) > 0).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0]; return v ? Number(v.valor) : ""; };
  const setItem = (i, k, v) => setItems((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const elegirServicio = (i, tipo) => {
    const inf = SERVICIOS.find((s) => s.id === tipo);
    setItems((p) => p.map((x, j) => (j === i ? { ...x, tipo, desc: inf ? `${inf.nombre} (por ${inf.unidad})` : "", valor: tipo ? sugerido(tipo) : "" } : x)));
  };
  const t = calcular(items, conIva, incluido);
  const validos = items.filter((i) => i.desc.trim() && Number(i.valor) > 0 && Number(i.cant) > 0);

  const guardar = async () => {
    const cli = dueno ? dueno.nombre : nombre.trim();
    if (!cli) return alert("Indica para quién es la cotización.");
    if (!validos.length) return alert("Agrega al menos un servicio con precio.");
    setG(true);
    try {
      const numero = await crearCotizacion({
        fecha, vence: sumarDias(fecha, Number(dias) || VIGENCIA_DIAS), duenoId: duenoId || "", clienteNombre: cli, clienteTelefono: dueno ? dueno.telefono || "" : tel.trim(),
        items: validos.map((i) => ({ desc: i.desc.trim(), cant: Number(i.cant), valor: Number(i.valor) })),
        conIva, ivaIncluido: conIva && incluido, ivaPct: conIva ? IVA_PCT : 0, ...t, notas: notas.trim(),
      });
      alert("Cotización " + numero + " creada."); onClose();
    } catch (e) { alert("Error: " + e.message); setG(false); }
  };

  return (
    <Modal title="Nueva cotización" onClose={onClose}>
      <Label>Cliente</Label>
      <select value={duenoId} onChange={(e) => setDuenoId(e.target.value)} style={inp}><option value="">Persona nueva (escribir nombre)…</option>{duenos.map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select>
      {!dueno && <Grid2><input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre" style={{ ...inp, marginTop: 8 }} /><input value={tel} onChange={(e) => setTel(e.target.value)} placeholder="WhatsApp (opcional)" style={{ ...inp, marginTop: 8 }} /></Grid2>}
      <div style={{ height: 10 }} />
      <Grid2><div><Label>Fecha</Label><input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} style={inp} /></div><div><Label>Vigencia (días)</Label><input type="number" min="1" value={dias} onChange={(e) => setDias(e.target.value)} style={inp} /></div></Grid2>

      <div style={{ height: 14 }} />
      <Label>Servicios y precios</Label>
      {items.map((it, i) => (
        <div key={i} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: `1px solid ${T.line}` }}>
          <Row style={{ gap: 6, marginBottom: 6 }}>
            <select value={it.tipo} onChange={(e) => elegirServicio(i, e.target.value)} style={inp}><option value="">Servicio…</option>{SERVICIOS.map((s) => <option key={s.id} value={s.id}>{s.icon} {s.nombre}</option>)}</select>
            <button onClick={() => setItems((p) => (p.length > 1 ? p.filter((_, j) => j !== i) : p))} style={{ background: "none", border: "none", color: T.dim, cursor: "pointer" }}>✕</button>
          </Row>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 60px 96px", gap: 6 }}>
            <input value={it.desc} onChange={(e) => setItem(i, "desc", e.target.value)} placeholder="Descripción (ej. Hotel 5 noches)" style={inp} />
            <input type="number" min="1" value={it.cant} onChange={(e) => setItem(i, "cant", e.target.value)} title="Cantidad" style={inp} />
            <input type="number" value={it.valor} onChange={(e) => setItem(i, "valor", e.target.value)} placeholder="Valor" style={inp} />
          </div>
        </div>
      ))}
      <button onClick={() => setItems((p) => [...p, { tipo: "", desc: "", cant: 1, valor: "" }])} style={{ ...btnGhost, padding: "6px 12px", fontSize: 12.5 }}>+ Otro servicio</button>
      <div style={{ fontSize: 11.5, color: T.dim, marginTop: 6 }}>La cantidad es horas, noches o sesiones según el servicio. El precio se sugiere de la última tarifa registrada; puedes cambiarlo.</div>

      <div style={{ height: 14 }} />
      <Label>IVA ({IVA_PCT} %)</Label>
      <Row style={{ gap: 8 }}>
        <button onClick={() => setConIva(true)} style={{ ...chip, ...(conIva ? chipOn : {}), flex: 1 }}>Cobra IVA</button>
        <button onClick={() => setConIva(false)} style={{ ...chip, ...(!conIva ? chipOn : {}), flex: 1 }}>No cobra IVA</button>
      </Row>
      {conIva && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: T.muted, marginTop: 8 }}><input type="checkbox" checked={incluido} onChange={(e) => setIncluido(e.target.checked)} /> Los valores digitados ya incluyen el IVA</label>}
      <div style={{ height: 10 }} /><Label>Notas (opcional)</Label><input value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="ej. incluye recogida y entrega" style={inp} />

      <div style={{ marginTop: 16, background: T.surface2, borderRadius: 12, padding: "10px 14px", fontSize: 14 }}>
        <Row between><span>Subtotal</span><b>{money(t.subtotal)}</b></Row>
        <Row between><span>IVA {conIva ? IVA_PCT + " %" : "(no aplica)"}</span><b>{money(t.iva)}</b></Row>
        <Row between style={{ borderTop: `1px solid ${T.line2}`, marginTop: 6, paddingTop: 6, fontSize: 17 }}><b>Total</b><b style={{ color: T.tan }}>{money(t.total)}</b></Row>
      </div>
      <Row style={{ gap: 10, marginTop: 18 }}><button onClick={onClose} style={{ ...btnGhost, flex: 1 }}>Cancelar</button><button onClick={guardar} disabled={g} style={{ ...btnPrim, flex: 1 }}>{g ? "Guardando…" : "Crear cotización"}</button></Row>
    </Modal>
  );
}

function VerCotizacion({ ui, c, estado, duenos, onClose }) {
  const { T, money, Modal, Row, btnPrim, btnGhost, waTel, PAGOS, TAGLINE, INSTAGRAM, logoCara } = ui;
  const tel = waTel(c.clienteTelefono || (duenos.find((d) => d.id === c.duenoId) || {}).telefono);
  const filas = (c.items || []).map((i) => `<tr><td>${esc(i.desc)}</td><td class="r">${esc(i.cant)}</td><td class="r">${esc(money(i.valor))}</td><td class="r">${esc(money(i.cant * i.valor))}</td></tr>`).join("");

  const imprimir = () => {
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(c.numero)}</title><style>*{box-sizing:border-box;font-family:Arial}body{margin:0;padding:32px;color:#1c1712}.wrap{max-width:660px;margin:0 auto}.head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #d2772f;padding-bottom:14px}.brandwrap{display:flex;align-items:center;gap:12px}.brandwrap img{height:54px;width:54px;border-radius:11px;object-fit:cover}.brand{font-size:34px;font-weight:800;letter-spacing:3px}.brand small{display:block;font-size:11px;color:#d2772f;font-weight:700;letter-spacing:0}.meta{text-align:right;font-size:12px;color:#555;line-height:1.6}table{width:100%;border-collapse:collapse;font-size:13px;margin-top:16px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #eee}th{font-size:11px;text-transform:uppercase;color:#999}.r{text-align:right}.tot{margin-top:20px;margin-left:auto;width:300px;font-size:14px}.tot div{display:flex;justify-content:space-between;padding:5px 0}.tot .big{border-top:2px solid #1c1712;margin-top:6px;padding-top:10px;font-size:19px;font-weight:800}.pagos{margin-top:20px;padding:12px 14px;background:#faf3ea;border:1px solid #ecd9c2;border-radius:10px;font-size:13px;line-height:1.7}</style></head><body><div class="wrap"><div class="head"><div class="brandwrap"><img src="${logoCara}"/><div class="brand">ADOLF<small>${esc(TAGLINE)}</small></div></div><div class="meta"><b>Cotización ${esc(c.numero)}</b><br>Fecha: ${esc(c.fecha)}<br>Válida hasta: ${esc(c.vence)}</div></div><p style="font-size:14px;margin-top:14px"><b>Para:</b> ${esc(c.clienteNombre)}${c.clienteTelefono ? " · " + esc(c.clienteTelefono) : ""}</p><table><thead><tr><th>Servicio</th><th class="r">Cant.</th><th class="r">Valor</th><th class="r">Total</th></tr></thead><tbody>${filas}</tbody></table><div class="tot"><div><span>Subtotal</span><b>${esc(money(c.subtotal))}</b></div><div><span>IVA ${c.conIva ? esc(c.ivaPct) + " %" : "(no aplica)"}</span><b>${esc(money(c.iva))}</b></div><div class="big"><span>Total</span><span>${esc(money(c.total))}</span></div></div>${c.notas ? `<p style="font-size:12px;color:#555">${esc(c.notas)}</p>` : ""}<div class="pagos"><b>Para reservar, medios de pago:</b><br>${PAGOS.map((p) => `${esc(p.label)}: <b>${esc(p.valor)}</b>`).join("<br>")}</div><p style="text-align:center;margin-top:24px;font-weight:800;letter-spacing:3px">ADOLF<br><span style="font-weight:400;font-size:11.5px;color:#c837ab;letter-spacing:0">Instagram · @${esc(INSTAGRAM)}</span></p></div><script>window.onload=function(){window.print()}<\/script></body></html>`;
    const w = window.open("", "_blank"); if (!w) return alert("Permite las ventanas emergentes."); w.document.write(html); w.document.close();
  };
  const texto = () => `🐾 *ADOLF* — Cotización ${c.numero}\nPara: ${c.clienteNombre}\n\n` + (c.items || []).map((i) => `• ${i.desc} x${i.cant}: ${money(i.cant * i.valor)}`).join("\n") + `\n\nSubtotal: ${money(c.subtotal)}\nIVA${c.conIva ? " " + c.ivaPct + " %" : " (no aplica)"}: ${money(c.iva)}\n*Total: ${money(c.total)}*\nVálida hasta ${c.vence}.` + (c.notas ? `\n${c.notas}` : "") + "\n\n*Medios de pago*\n" + PAGOS.map((p) => `${p.label}: ${p.valor}`).join("\n");
  const marcar = async (estado) => { await updateDoc(doc(db, "cotizaciones", c.id), { estado, [estado + "At"]: Date.now() }); };

  return (
    <Modal title={`Cotización ${c.numero}`} onClose={onClose}>
      <div style={{ fontSize: 13.5, lineHeight: 1.7 }}>
        <b style={{ color: T.cream }}>{c.clienteNombre}</b>{c.clienteTelefono ? ` · ${c.clienteTelefono}` : ""}<br /><span style={{ color: T.dim }}>{c.fecha} · vence {c.vence} · {estado}</span>
      </div>
      <div style={{ margin: "12px 0" }}>{(c.items || []).map((i, k) => <Row key={k} between style={{ padding: "5px 0", borderBottom: `1px solid ${T.line}`, fontSize: 13 }}><span>{i.desc} <span style={{ color: T.dim }}>x{i.cant}</span></span><b>{money(i.cant * i.valor)}</b></Row>)}</div>
      <Row between><span>Subtotal</span><b>{money(c.subtotal)}</b></Row>
      <Row between><span>IVA {c.conIva ? c.ivaPct + " %" : "(no aplica)"}</span><b>{money(c.iva)}</b></Row>
      <Row between style={{ borderTop: `1px solid ${T.line2}`, marginTop: 6, paddingTop: 6, fontSize: 18 }}><b>Total</b><b style={{ color: T.tan }}>{money(c.total)}</b></Row>
      <Row style={{ gap: 8, marginTop: 18, flexWrap: "wrap" }}>
        <button onClick={imprimir} style={{ ...btnPrim, flex: 1, minWidth: 120 }}>🖨️ Imprimir / PDF</button>
        <button onClick={() => window.open(tel ? `https://wa.me/${tel}?text=${encodeURIComponent(texto())}` : `https://wa.me/?text=${encodeURIComponent(texto())}`, "_blank")} style={{ ...btnPrim, flex: 1, minWidth: 120, background: "linear-gradient(180deg,#3ed47e,#1faa5a)", color: "#0e2412" }}>💬 WhatsApp</button>
      </Row>
      {(c.estado === "vigente") && <Row style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button onClick={() => marcar("aceptada")} style={{ ...btnGhost, flex: 1, color: T.ok }}>✓ Aceptada</button>
        <button onClick={() => marcar("rechazada")} style={{ ...btnGhost, flex: 1 }}>Rechazada</button>
        <button onClick={() => confirm(`¿Anular la cotización ${c.numero}?`) && marcar("anulada")} style={{ ...btnGhost, flex: 1, color: T.danger }}>Anular</button>
      </Row>}
    </Modal>
  );
}
