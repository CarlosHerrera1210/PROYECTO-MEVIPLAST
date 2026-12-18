import React, { useEffect, useRef, useState } from "react";
import { api } from "../comun/api.js";
import { Panel, PriorityBadge, ProgressBar, StatusBadge, orderVariant } from "../comun/componentes.jsx";
import { money, number, safeProductName, sanitizeText, shiftDay, shortDate, todayLocal } from "../comun/formato.js";
import { Icono } from "../comun/iconos.jsx";
import { StackedBarList, groupByLine } from "../comun/BarrasApiladas.jsx";
import { CancelOrderDialog, OrderDetail } from "./AdminOrders.jsx";

// Rediseño del Inicio: franja de bienvenida con lo urgente, tarjetas con ícono y color,
// avance de las órdenes en barras, «Requiere atención» y producción por línea.
export function Home({ data, role, token, navigate, lines = [], onEditOrder, onAssignOrder, onChangeStatus }) {
  // Clic en una orden de «Avance de órdenes»: su detalle en una ventana, como en Producción.
  // El administrador la gestiona ahí mismo (editar, asignar, cancelar); los demás roles solo la consultan.
  const [selectedId, setSelectedId] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  // Tarjetas por día (administrador y supervisor): producción, inventario terminado y ventas de un solo día.
  // Muestran hoy y empiezan desde cero cada día; con el selector se consulta cualquier día anterior.
  const showsDaily = role !== "operario";
  const [today, setToday] = useState(todayLocal);
  const todayRef = useRef(today);
  const [day, setDay] = useState(() => data.daily?.fecha || today);
  const [daily, setDaily] = useState(data.daily || null);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState("");
  const usedInitial = useRef(null);
  useEffect(() => {
    if (!showsDaily) return undefined;
    // Lo cargado con el Inicio (hoy, también al recargar tras un cambio) se usa una vez sin volver a pedirlo;
    // al regresar a hoy desde otro día se pide de nuevo, para ver lo registrado mientras tanto
    if (data.daily && data.daily.fecha === day && usedInitial.current !== data.daily) {
      usedInitial.current = data.daily;
      setDaily(data.daily);
      setDayError("");
      setDayLoading(false);
      return undefined;
    }
    let current = true;
    setDayLoading(true);
    setDayError("");
    api(`/api/reportes/diario?fecha=${encodeURIComponent(day)}`, token)
      .then((result) => { if (current && result) setDaily(result); })
      .catch((cause) => { if (current) setDayError(cause.message || "No se pudo cargar el resumen del día."); })
      .finally(() => { if (current) setDayLoading(false); });
    return () => { current = false; };
  }, [data.daily, day, showsDaily, token]);
  // Pasada la medianoche, si se estaba viendo «hoy», las tarjetas pasan al día nuevo y empiezan en cero
  useEffect(() => {
    if (!showsDaily) return undefined;
    const timer = setInterval(() => {
      const now = todayLocal();
      const previous = todayRef.current;
      if (now === previous) return;
      todayRef.current = now;
      setToday(now);
      setDay((current) => (current === previous ? now : current));
    }, 60000);
    return () => clearInterval(timer);
  }, [showsDaily]);
  const isToday = day === today;
  const dayText = isToday ? "hoy" : `el ${shortDate(day, true)}`;
  const shownDaily = daily && daily.fecha === day ? daily : null;
  const dailyLines = shownDaily
    ? groupByLine(
        shownDaily.produccion.porVariante.filter((row) => safeProductName(row.linea)),
        (row) => safeProductName(row.linea) + orderVariant(row),
        (row) => row.unidades,
      )
    : [];
  const dailyPending = dayError || (dayLoading ? "Cargando…" : "No se pudo cargar el resumen del día.");
  const plural = (count, one, many) => `${number(count)} ${count === 1 ? one : many}`;
  const selected = data.orders.find((order) => order.id === selectedId);
  const active = data.orders.filter((order) => ["pendiente", "en_proceso"].includes(order.estado));
  const produced = data.orders.reduce((sum, order) => sum + Number(order.cantidad_producida || 0), 0);
  // Unidades producidas por línea, de mayor a menor; cada barra se divide por variante (MEVI-120)
  const lineItems = groupByLine(
    data.orders.filter((order) => safeProductName(order.producto) && Number(order.cantidad_producida || 0) > 0),
    (order) => safeProductName(order.producto) + orderVariant(order),
    (order) => order.cantidad_producida,
  );
  const producedByLine = lineItems.map((item) => [item.etiqueta, item.valor]);
  const pending = active.filter((order) => order.estado === "pendiente").length;
  const inProgress = active.length - pending;
  const activeDetail = `${pending} ${pending === 1 ? "pendiente" : "pendientes"} · ${inProgress} en proceso`;
  const completed = data.orders.filter((order) => order.estado === "finalizado").length;
  const soldOut = data.inventory.filter((item) => Number(item.cantidad) === 0).length;
  const lowStock = Array.isArray(data.lowStock) ? data.lowStock : [];
  const topLine = producedByLine[0];
  const stats = role === "operario"
    ? [
        { label: "Mis tareas activas", value: active.length, icon: "tareas", tone: "azul", detail: activeDetail, split: [pending, inProgress] },
        { label: "Unidades producidas", value: number(produced), icon: "produccion", tone: "verde", detail: topLine ? `Más en ${topLine[0]}: ${number(topLine[1])}` : "Todavía no hay producción registrada" },
        { label: "Completadas", value: completed, icon: "ok", tone: "morado", detail: "Órdenes finalizadas" },
        { label: "Meta pendiente", value: number(active.reduce((sum, order) => sum + Number(order.cantidad) - Number(order.cantidad_producida || 0), 0)), icon: "reloj", tone: "rojo", detail: "Unidades por producir en tus tareas activas" },
      ]
    : [
        { label: "Órdenes activas", value: active.length, icon: "ordenes", tone: "azul", detail: activeDetail, split: [pending, inProgress] },
        // Producción del día: los avances registrados ese día
        { label: "Unidades producidas", value: shownDaily ? number(shownDaily.produccion.unidades) : "—", icon: "produccion", tone: "verde",
          detail: !shownDaily
            ? dailyPending
            : shownDaily.produccion.unidades
              ? `${plural(shownDaily.produccion.registros, "registro", "registros")} ${dayText} en ${plural(shownDaily.produccion.ordenes, "orden", "órdenes")}; lidera ${dailyLines[0]?.etiqueta || "—"}`
              : `Sin producción registrada ${dayText}` },
        // Inventario terminado del día: lo que entró (producción e ingresos), lo que salió y lo que quedó
        { label: "Inventario terminado", value: shownDaily ? number(shownDaily.inventario.entradas) : "—", icon: "inventario", tone: "morado",
          detail: shownDaily
            ? `Unidades que entraron ${dayText} · salieron ${number(shownDaily.inventario.salidas)} · ${isToday ? "quedan" : "quedaron"} ${number(shownDaily.inventario.existencias_cierre)}`
            : dailyPending },
        // CR-021: el supervisor no ve ventas; en su lugar, las órdenes finalizadas
        role === "admin"
          ? { label: "Ventas", value: shownDaily?.ventas ? money(shownDaily.ventas.total_vendido) : "—", icon: "ventas", tone: "rojo",
              detail: shownDaily?.ventas
                ? `${plural(shownDaily.ventas.numero_ventas, "venta", "ventas")} ${dayText} · ${plural(shownDaily.ventas.unidades, "unidad", "unidades")}`
                : dailyPending }
          : { label: "Completadas", value: completed, icon: "ok", tone: "rojo", detail: "Órdenes finalizadas" },
      ];
  // Accesos rápidos según el rol: solo llevan a vistas que ese rol ya tiene
  const actions = role === "operario"
    ? [["registrar", "Registrar producción", true], ["historial", "Mi historial", false]]
    : role === "supervisor"
      ? [["asignar", "Asignar tareas", true], ["reportes", "Ver reportes", false]]
      : [["produccion", "+ Nueva orden", false], ["ventas", "+ Registrar venta", false], ["reportes", "Ver reportes", true]];
  const summary = role === "operario"
    ? `Tienes ${active.length} ${active.length === 1 ? "tarea activa" : "tareas activas"}.`
    : `Hay ${pending} ${pending === 1 ? "orden pendiente" : "órdenes pendientes"}${lowStock.length ? ` y ${lowStock.length} ${lowStock.length === 1 ? "materia prima" : "materias primas"} en stock bajo` : ""}.`;
  return (
    <>
      <section className="home-hero" aria-label="Resumen del día">
        <div>
          <h2>{role === "operario" ? "Mi jornada" : "Resumen operativo"}</h2>
          <p>{summary}</p>
        </div>
        <div className="home-hero-actions">
          {actions.map(([view, label, main]) => (
            <button key={view} className={main ? "hero-action main" : "hero-action"} type="button" onClick={() => navigate(view)}>{label}</button>
          ))}
        </div>
      </section>
      {showsDaily && (
        <section className="day-picker" aria-label="Día de las tarjetas">
          <div className="day-picker-title">
            <strong>{isToday ? "Hoy" : shortDate(day, true)}</strong>
            <span>{isToday ? "Las tarjetas empiezan desde cero cada día." : "Producción, inventario y ventas de ese día."}</span>
          </div>
          <div className="day-picker-controls">
            <button className="text-action" type="button" onClick={() => setDay(shiftDay(day, -1))}>‹ Día anterior</button>
            <label className="day-picker-field">
              <span>Buscar día</span>
              <input
                type="date"
                value={day}
                max={today}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value) setDay(value > today ? today : value);
                }}
              />
            </label>
            <button className="text-action" type="button" disabled={day >= today} onClick={() => setDay(shiftDay(day, 1))}>Día siguiente ›</button>
            <button className="text-action" type="button" disabled={isToday} onClick={() => setDay(today)}>Hoy</button>
          </div>
          {dayLoading && <span className="day-picker-status" role="status">Cargando…</span>}
          {dayError && <span className="day-picker-status error" role="alert">{dayError}</span>}
        </section>
      )}
      <section className="stats-grid">
        {stats.map((stat) => (
          <article className={`stat-card tono-${stat.tone}`} key={stat.label}>
            <div className="stat-head"><span>{stat.label}</span><i className="stat-icon" aria-hidden="true"><Icono nombre={stat.icon} /></i></div>
            <strong>{stat.value}</strong>
            {stat.split && active.length > 0 && (
              <span className="stat-split" role="img" aria-label={activeDetail}>
                <span className="split-pending" style={{ width: `${(stat.split[0] * 100) / active.length}%` }} />
                <span className="split-progress" style={{ width: `${(stat.split[1] * 100) / active.length}%` }} />
              </span>
            )}
            <small>{stat.detail}</small>
          </article>
        ))}
      </section>
      <div className="dashboard-grid">
        <Panel title="Avance de órdenes" action={<button className="text-action" type="button" onClick={() => navigate(role === "operario" ? "historial" : "produccion")}>Ver todas</button>}>
          <p className="orders-hint">Haz clic en una orden para ver su detalle{role === "admin" ? ", editarla, asignarle operario o cancelarla" : ""}.</p>
          <ul className="order-progress-list">
            {data.orders.slice(0, 5).map((order) => {
              const goal = Number(order.cantidad) || 0;
              const done = Number(order.cantidad_producida) || 0;
              const progress = goal ? Math.min(Math.round((done * 100) / goal), 100) : 0;
              return (
                <li key={order.id}>
                  {/* Columnas fijas: producto | avance | prioridad | estado, para que todo quede alineado */}
                  <button className="order-progress-row" type="button" onClick={() => setSelectedId(order.id)}>
                    <span className="order-progress-info">
                      <strong>#{order.id} · {(safeProductName(order.producto) || "Producto no válido") + orderVariant(order)}</strong>
                      <span>{sanitizeText(order.responsable_nombre || "Sin asignar")} · {number(done)} / {number(goal)}</span>
                    </span>
                    <span className="order-cell"><ProgressBar value={progress} label={`Avance de la orden ${order.id}`} /></span>
                    <span className="order-cell"><PriorityBadge order={order} /></span>
                    <span className="order-cell"><StatusBadge status={order.estado} /></span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!data.orders.length && <p className="empty">Sin órdenes.</p>}
        </Panel>
        <Panel title="Requiere atención">
          <ul className="attention-list">
            {role !== "operario" && lowStock.length > 0 && (
              <li className="attention alert">
                <Icono nombre="alerta" />
                <div><strong>{lowStock.length === 1 ? "1 materia prima en stock bajo" : `${lowStock.length} materias primas en stock bajo`}</strong>
                  <span>{lowStock.slice(0, 2).map((item) => `${sanitizeText(item.nombre)}: ${number(item.cantidad)} de ${number(item.stock_minimo)} ${sanitizeText(item.unidad || "kg")}`).join(" · ")}</span></div>
              </li>
            )}
            {pending > 0 && (
              <li className="attention warning">
                <Icono nombre="reloj" />
                <div><strong>{pending} {pending === 1 ? "orden pendiente" : "órdenes pendientes"}</strong><span>{role === "operario" ? "Inícialas desde Mis tareas." : role === "supervisor" ? "Las que no tienen operario están en «Asignar tareas»." : "Esperan supervisor u operario."}</span></div>
              </li>
            )}
            {role === "operario" ? (
              <li className="attention ok">
                <Icono nombre="ok" />
                <div><strong>{completed} {completed === 1 ? "orden completada" : "órdenes completadas"}</strong><span>Tu historial de producción.</span></div>
              </li>
            ) : (
              <li className={soldOut ? "attention alert" : "attention ok"}>
                <Icono nombre={soldOut ? "alerta" : "ok"} />
                <div><strong>{soldOut ? `${soldOut} ${soldOut === 1 ? "producto agotado" : "productos agotados"}` : "Sin productos agotados"}</strong><span>Inventario actual.</span></div>
              </li>
            )}
          </ul>
        </Panel>
      </div>
      {showsDaily ? (
        shownDaily && (
          <Panel title={`Producción por línea ${dayText}`} className="home-lines">
            {dailyLines.length > 0
              ? <StackedBarList label={`Unidades producidas por línea ${dayText}`} format={number} unit="Unidades" items={dailyLines} />
              : <p className="empty">Sin producción registrada {dayText}.</p>}
          </Panel>
        )
      ) : producedByLine.length > 0 && (
        <Panel title="Producción por línea" className="home-lines">
          <StackedBarList label="Unidades producidas por línea" format={number} unit="Unidades" items={lineItems} />
        </Panel>
      )}
      {selected && (
        <OrderDetail
          order={selected}
          data={data}
          lines={lines}
          readOnly={role !== "admin"}
          onClose={() => setSelectedId(null)}
          onEditOrder={onEditOrder}
          onAssignOrder={onAssignOrder}
          onCancel={(order) => {
            setSelectedId(null);
            setCancelTarget(order);
          }}
        />
      )}
      {cancelTarget && (
        <CancelOrderDialog
          order={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onConfirm={() => {
            onChangeStatus(cancelTarget.id, "cancelado");
            setCancelTarget(null);
          }}
        />
      )}
    </>
  );
}
