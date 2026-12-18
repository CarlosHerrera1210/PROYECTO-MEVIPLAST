import React, { useEffect, useState } from "react";
import { api, filtrosReporte, loadView, readSession } from "./comun/api.js";
import { orderVariant } from "./comun/componentes.jsx";
import { Icono, VIEW_ICONS } from "./comun/iconos.jsx";
import { finishedProductFamilies, movementTypeNames, roleViews, viewTitles } from "./comun/constantes.js";
import { money, number, packagesLabel, safeProductName, sanitizePayload, sanitizeText } from "./comun/formato.js";
import { blockNonNumericKeys, blockNonNumericPaste } from "./comun/validacion.js";
import { Advance } from "./vistas/Advance.jsx";
import { Assign } from "./vistas/Assign.jsx";
import { Audit } from "./vistas/Audit.jsx";
import { History } from "./vistas/History.jsx";
import { Profile } from "./vistas/Profile.jsx";
import { Home } from "./vistas/Home.jsx";
import { Inventory } from "./vistas/Inventory.jsx";
import { Materials } from "./vistas/Materials.jsx";
import { Operators } from "./vistas/Operators.jsx";
import { Production } from "./vistas/Production.jsx";
import { ReportDetail, Reports } from "./vistas/Reports.jsx";
import { SaleReceipt } from "./vistas/SaleReceipt.jsx";
import { Sales } from "./vistas/Sales.jsx";
import { Tasks } from "./vistas/Tasks.jsx";
import { Users } from "./vistas/Users.jsx";
import { Dialogo } from "./comun/Dialogo.jsx";

// Resumen para confirmar los registros que mueven inventario o dinero: quedan en el ledger y no se deshacen.
// Devuelve null para los formularios que guardan directo (órdenes, plantillas, usuarios, bobinas nuevas).
function irreversibleSummary(view, payload, data) {
  const units = (value) => number(Number(value) || 0);
  if (view === "materia" && payload.materia_prima_id) {
    const material = data.materials.find((item) => Number(item.id) === Number(payload.materia_prima_id));
    return {
      title: "Confirmar movimiento de materia prima",
      lines: [
        ["Bobina", sanitizeText(material?.nombre || `#${payload.materia_prima_id}`)],
        ["Movimiento", movementTypeNames[payload.tipo] + (payload.produccion_id ? ` (orden #${payload.produccion_id})` : "")],
        ["Cantidad", `${units(payload.cantidad)} kg`],
        // HU-010: costo y factura de la compra, si se escribieron
        ...(payload.costo ? [["Costo total", money(payload.costo)]] : []),
        ...(payload.factura ? [["Factura", sanitizeText(payload.factura)]] : []),
        ...(payload.observaciones ? [["Observaciones", sanitizeText(payload.observaciones)]] : []),
      ],
    };
  }
  if (view === "inventario" && payload.inventario_id) {
    const item = data.items.find((row) => Number(row.id) === Number(payload.inventario_id));
    return {
      title: "Confirmar salida manual",
      lines: [
        ["Producto", safeProductName(item?.producto) || `#${payload.inventario_id}`],
        ["Cantidad", `${units(payload.cantidad)} unidades (quedan ${units(Number(item?.cantidad || 0) - Number(payload.cantidad || 0))})`],
        ["Motivo", sanitizeText(payload.detalle ? `${payload.motivo}: ${payload.detalle}` : payload.motivo)],
      ],
    };
  }
  if (view === "inventario") {
    return {
      title: "Confirmar ingreso de inventario",
      lines: [
        ["Producto", sanitizeText(`${payload.familia} · ${payload.medida} · calibre ${payload.calibre} · ${payload.color}`)],
        ["Cantidad", `${units(payload.cantidad)} unidades`],
      ],
    };
  }
  if (view === "registrar") {
    const order = data.find((row) => Number(row.id) === Number(payload.id));
    const pending = order ? Number(order.cantidad) - Number(order.cantidad_producida || 0) : 0;
    return {
      title: "Confirmar registro de producción",
      lines: [
        ["Orden", order ? `#${order.id} · ${(safeProductName(order.producto) || "Producto no válido") + orderVariant(order)}` : `#${payload.id}`],
        ["Cantidad", `${units(payload.cantidad)} unidades (pendiente después: ${units(pending - Number(payload.cantidad || 0))})`],
        ...(payload.observaciones ? [["Observaciones", sanitizeText(payload.observaciones)]] : []),
      ],
    };
  }
  if (view === "ventas") {
    // CR-022: una línea del resumen por producto y el total de la venta
    const items = Array.isArray(payload.items) ? payload.items : [payload];
    const total = items.reduce((sum, item) => sum + (Number(item.cantidad_paquetes) || 0) * (Number(item.precio_paquete) || 0), 0);
    return {
      title: "Confirmar venta",
      lines: [
        ["Cliente", sanitizeText(payload.cliente)],
        ...items.map((sale, index) => {
          const item = data.inventory.find((row) => Number(row.id) === Number(sale.inventario_id));
          const packages = Number(sale.cantidad_paquetes) || 0;
          const perPackage = Number(sale.unidades_paquete) || 0;
          return [
            items.length > 1 ? `Producto ${index + 1}` : "Producto",
            `${safeProductName(item?.producto) || `#${sale.inventario_id}`} · ${packagesLabel({ cantidad_paquetes: packages, unidades_paquete: perPackage })} = ${number(packages * perPackage)} unidades · ${money(packages * (Number(sale.precio_paquete) || 0))}`,
          ];
        }),
        ["Total", money(total)],
      ],
    };
  }
  return null;
}

export default function DashboardApp() {
  // CR-028: «Mi perfil» cambia el nombre, el usuario y la contraseña; la sesión y el token se renuevan sin salir
  const [session, setSession] = useState(readSession);
  const [token, setToken] = useState(() => localStorage.getItem("meviplastToken"));
  const role = session && roleViews[session.role] ? session.role : null;
  const config = role ? roleViews[role] : null;
  const reportParams = new URLSearchParams(window.location.search);
  const requestedReport = reportParams.get("reporte");
  const requestedPeriod = reportParams.get("periodo");
  // CR-021: el reporte de ventas es solo del administrador
  // HU-023: el reporte de inventario muestra las existencias de hoy, sin periodo
  const isReportDetail =
    (requestedReport === "inventario" && ["Administrador", "Supervisor"].includes(role)) ||
    (["produccion", "ventas", "rendimiento"].includes(requestedReport) &&
    ["diario", "semanal", "mensual", "anual"].includes(requestedPeriod) &&
    (requestedReport === "ventas" ? role === "Administrador" : ["Administrador", "Supervisor"].includes(role)));
  const requestedView = window.location.hash.slice(1) || "inicio";
  const activeView = isReportDetail
    ? "reporte-detalle"
    : config?.views.some(([view]) => view === requestedView) || (config && requestedView === "perfil")
    ? requestedView
    : config?.views[0]?.[0] || "inicio";
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadedVersion, setLoadedVersion] = useState("");
  const [errorVersion, setErrorVersion] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // MEVI-118: en el celular, Esc también cierra el menú lateral
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [sidebarOpen]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [pendingSave, setPendingSave] = useState(null);
  // Líneas de producto terminado (RN-012); el administrador puede agregar otras (CR-020)
  const [lines, setLines] = useState(finishedProductFamilies);
  const requestVersion = `${activeView}:${reloadKey}`;

  useEffect(() => {
    if (!token || !config) {
      window.location.replace("/login.html");
      return;
    }
    document.body.dataset.role = role;
    document.title = `${role} | MEVIPLAST`;
  }, [config, role, token]);

  // En todos los campos numéricos del panel: sin «e», «+» ni «-» al escribir o pegar
  useEffect(() => {
    document.addEventListener("keydown", blockNonNumericKeys);
    document.addEventListener("paste", blockNonNumericPaste);
    return () => {
      document.removeEventListener("keydown", blockNonNumericKeys);
      document.removeEventListener("paste", blockNonNumericPaste);
    };
  }, []);

  useEffect(() => {
    if (!config || !token) return undefined;
    let current = true;
    setLoading(true);
    setError("");
    setErrorVersion("");
    loadView(activeView, config, token)
      .then((result) => {
        if (current) {
          setData(result);
          setLoadedVersion(requestVersion);
        }
      })
      .catch((cause) => {
        if (current) {
          setError(cause.message || "No se pudo cargar esta sección.");
          setErrorVersion(requestVersion);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => { current = false; };
  }, [activeView, config, reloadKey, requestVersion, token]);

  useEffect(() => {
    if (!config || !token || config.apiRole === "operario") return undefined;
    let current = true;
    api("/api/lineas", token)
      .then((result) => {
        if (current && Array.isArray(result) && result.length) setLines(result);
      })
      .catch(() => {});
    return () => { current = false; };
  }, [config, reloadKey, token]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const updateFromHash = () => setReloadKey((value) => value + 1);
    window.addEventListener("hashchange", updateFromHash);
    return () => window.removeEventListener("hashchange", updateFromHash);
  }, []);

  function navigate(view) {
    // Desde un reporte detallado hay que quitar ?reporte=…, que tiene prioridad sobre la vista
    if (window.location.search) window.location.assign(`/dashboard.html#${view}`);
    else window.location.hash = view;
    setSidebarOpen(false);
  }

  async function logout() {
    // HU-020: el servidor invalida el token; si no responde, igual se cierra la sesión en el navegador
    try {
      await fetch("/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    } catch {
      // sin conexión: el token vence solo a las 8 h
    }
    localStorage.removeItem("meviplastToken");
    localStorage.removeItem("meviplastSession");
    window.location.replace("/login.html");
  }

  // Descarga el reporte detallado del periodo en Excel (RF-028)
  async function downloadReportExcel() {
    try {
      const ruta = requestedReport === "rendimiento" ? "rendimiento/excel" : `${requestedReport}/detalle/excel`;
      const response = await fetch(`/api/reportes/${ruta}?periodo=${requestedPeriod}${filtrosReporte()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 401) {
        localStorage.removeItem("meviplastToken");
        localStorage.removeItem("meviplastSession");
        window.location.replace("/login.html");
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.mensaje || "No fue posible descargar el Excel.");
      }
      const fileName = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || "reporte.xlsx";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  // Un PDF (comprobante o reporte) se abre en otra pestaña, con el visor del navegador (imprimir y descargar).
  // La pestaña se abre en el mismo clic para que el navegador no la bloquee; el PDF llega después.
  async function openPdf(apiPath, title) {
    const tab = window.open("", "_blank");
    if (tab) {
      tab.document.title = title;
      tab.document.body.textContent = `Generando ${title.toLowerCase()}…`;
    }
    try {
      const response = await fetch(apiPath, { headers: { Authorization: `Bearer ${token}` } });
      if (response.status === 401) {
        tab?.close();
        localStorage.removeItem("meviplastToken");
        localStorage.removeItem("meviplastSession");
        window.location.replace("/login.html");
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.mensaje || "No fue posible generar el PDF.");
      }
      const url = URL.createObjectURL(await response.blob());
      if (tab) {
        tab.location.href = url;
      } else {
        // Si el navegador bloqueó la pestaña, se abre con un enlace
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener";
        link.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (cause) {
      tab?.close();
      setToast(cause.message);
    }
  }

  const openReceiptPdf = (id) => openPdf(`/api/ventas/${id}/comprobante/pdf`, "El comprobante de venta");

  // El reporte del periodo en PDF (RF-028)
  function openReportPdf() {
    const ruta = requestedReport === "rendimiento" ? "rendimiento/pdf" : `${requestedReport}/detalle/pdf`;
    return openPdf(`/api/reportes/${ruta}?periodo=${requestedPeriod}${filtrosReporte()}`, "El reporte");
  }

  async function openReceipt(id) {
    try {
      const venta = await api(`/api/ventas/${id}/comprobante`, token);
      if (venta) setReceipt(venta);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  async function submitForm(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = sanitizePayload(Object.fromEntries(new FormData(form)));
    const summary = irreversibleSummary(activeView, payload, data);
    if (summary) {
      setPendingSave({ form, payload, ...summary });
      return;
    }
    await save(form, payload);
  }

  // Formularios que arman su propio cuerpo (la venta con varias líneas, CR-022)
  async function submitPayload(form, rawPayload) {
    const payload = sanitizePayload(rawPayload);
    const summary = irreversibleSummary(activeView, payload, data);
    if (summary) {
      setPendingSave({ form, payload, ...summary });
      return;
    }
    await save(form, payload);
  }

  async function save(form, payload) {
    setSaving(true);
    let newSaleId = null;
    try {
      if (activeView === "usuarios") {
        await api("/api/usuarios", token, { method: "POST", body: JSON.stringify(payload) });
      } else if (activeView === "materia") {
        if (payload.materia_prima_id) {
          await api("/api/materia-prima/movimientos", token, {
            method: "POST",
            body: JSON.stringify(payload),
          });
        } else {
          await api("/api/materia-prima", token, {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
      } else if (activeView === "inventario") {
        if (payload.inventario_id) {
          const { inventario_id, ...salida } = payload;
          await api(`/api/inventario/${inventario_id}/salida`, token, {
            method: "POST",
            body: JSON.stringify(salida),
          });
        } else {
          await api("/api/inventario", token, {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
      } else if (activeView === "asignar") {
        await api("/api/produccion", token, { method: "POST", body: JSON.stringify(payload) });
      } else if (activeView === "produccion") {
        const { plantilla_id, ...order } = payload;
        await api("/api/produccion", token, {
          method: "POST",
          body: JSON.stringify(order),
        });
      } else if (activeView === "registrar") {
        const { id, ...advance } = payload;
        await api(`/api/produccion/${id}/avance`, token, {
          method: "POST",
          body: JSON.stringify(advance),
        });
      } else if (activeView === "ventas") {
        const venta = await api("/api/ventas", token, { method: "POST", body: JSON.stringify(payload) });
        newSaleId = venta?.id;
      }
      form.reset();
      setToast("Registro guardado correctamente.");
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
    } finally {
      setSaving(false);
    }
    if (newSaleId) await openReceipt(newSaleId);
  }

  // «+ Crear…» de los selectores (solo el administrador): se agrega a la lista sin recargar la vista,
  // para no perder lo que ya se escribió en el formulario
  async function createLine(nombre) {
    const linea = await api("/api/lineas", token, { method: "POST", body: JSON.stringify({ nombre }) });
    setLines((current) => (current.includes(linea.nombre) ? current : [...current, linea.nombre]));
    setToast(`Línea «${linea.nombre}» creada.`);
    return linea.nombre;
  }

  async function createMaterial(payload) {
    const material = await api("/api/materia-prima", token, { method: "POST", body: JSON.stringify(payload) });
    setData((current) => ({ ...current, materials: [material, ...(current?.materials || [])] }));
    setToast("Material creado.");
    return material;
  }

  async function updateOrderStatus(id, status) {
    try {
      await api(`/api/produccion/${id}/estado`, token, {
        method: "PUT",
        body: JSON.stringify({ estado: status }),
      });
      setToast("Estado actualizado.");
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  async function updateOrder(id, payload) {
    try {
      await api(`/api/produccion/${id}`, token, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setToast("Orden actualizada.");
      setReloadKey((value) => value + 1);
      return true;
    } catch (cause) {
      setToast(cause.message);
      return false;
    }
  }

  // Devuelve el mensaje de error (null si se asignó) para que una ventana lo muestre: el aviso flotante queda detrás
  async function assignOrder(id, responsableId) {
    try {
      await api(`/api/produccion/${id}/asignar`, token, {
        method: "PUT",
        body: JSON.stringify({ responsable_id: responsableId }),
      });
      setToast("Operario asignado a la orden.");
      setReloadKey((value) => value + 1);
      return null;
    } catch (cause) {
      setToast(cause.message);
      return cause.message || "No fue posible asignar la orden.";
    }
  }

  // CR-028: guarda la sesión renovada (token y datos del perfil) en el navegador y en el panel
  function renewSession(newToken, profile) {
    if (newToken) {
      localStorage.setItem("meviplastToken", newToken);
      setToken(newToken);
    }
    if (profile) {
      const next = { ...session, username: profile.usuario, name: profile.nombre };
      localStorage.setItem("meviplastSession", JSON.stringify(next));
      setSession(next);
    }
  }

  // Devuelven el mensaje de error para la tarjeta del perfil, o null si se guardó
  async function saveProfile(payload) {
    try {
      const result = await api("/api/auth/perfil", token, { method: "PUT", body: JSON.stringify(payload) });
      renewSession(result.token, result.usuario);
      // MEVI-117: el aviso solo dice «actualizados» si el servidor cambió algo
      setToast(result.cambios && !result.cambios.length ? "No había cambios para guardar." : "Datos actualizados.");
      setReloadKey((value) => value + 1);
      return null;
    } catch (cause) {
      return cause.message || "No fue posible guardar tus datos.";
    }
  }

  async function changePassword(payload) {
    try {
      const result = await api("/api/auth/perfil/password", token, { method: "PUT", body: JSON.stringify(payload) });
      renewSession(result.token);
      setToast("Contraseña actualizada.");
      return null;
    } catch (cause) {
      return cause.message || "No fue posible cambiar la contraseña.";
    }
  }

  // CR-026: consumo de materia prima desde Seguimiento (el supervisor ya no entra a Materias primas).
  // La ventana ya pidió la confirmación; devuelve el mensaje de error para mostrarlo en ella, o null
  async function registerConsumption(payload) {
    try {
      await api("/api/materia-prima/movimientos", token, {
        method: "POST",
        body: JSON.stringify(sanitizePayload(payload)),
      });
      setToast("Consumo registrado.");
      setReloadKey((value) => value + 1);
      return null;
    } catch (cause) {
      return cause.message || "No fue posible registrar el consumo.";
    }
  }

  async function saveProductionTemplate(payload) {
    try {
      await api("/api/produccion/plantillas", token, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setToast("Plantilla guardada.");
      setReloadKey((value) => value + 1);
      return true;
    } catch (cause) {
      setToast(cause.message);
      return false;
    }
  }

  async function deleteProductionTemplate(id) {
    try {
      await api(`/api/produccion/plantillas/${id}`, token, { method: "DELETE" });
      setToast("Plantilla eliminada.");
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  async function toggleUser(user) {
    try {
      await api(`/api/usuarios/${user.id}`, token, {
        method: "PUT",
        body: JSON.stringify({ activo: user.activo ? 0 : 1 }),
      });
      setToast("Estado actualizado.");
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  async function unlockUser(user) {
    try {
      await api(`/api/usuarios/${user.id}/desbloquear`, token, { method: "PUT" });
      setToast("Cuenta desbloqueada.");
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
    }
  }

  async function updateUserEmail(userId, correo) {
    try {
      await api(`/api/usuarios/${userId}`, token, {
        method: "PUT",
        body: JSON.stringify({ correo }),
      });
      setToast("Correo actualizado.");
      setReloadKey((value) => value + 1);
      return true;
    } catch (cause) {
      setToast(cause.message);
      return false;
    }
  }

  async function deleteUser() {
    if (!deleteTarget) return;
    try {
      await api(`/api/usuarios/${deleteTarget.id}`, token, { method: "DELETE" });
      setToast("Usuario eliminado correctamente.");
      setDeleteTarget(null);
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setToast(cause.message);
      setDeleteTarget(null);
    }
  }

  if (!config || !token) return null;
  const today = new Intl.DateTimeFormat("es-CO", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());
  const appRole = config.apiRole;
  const content = loading || (loadedVersion !== requestVersion && errorVersion !== requestVersion) ? (
    <section className="panel empty" role="status">Cargando información...</section>
  ) : error && errorVersion === requestVersion ? (
    <section className="panel empty" role="alert">
      <h2>No se pudo cargar esta sección</h2>
      <p>{error}</p>
      <button className="primary-action" type="button" onClick={() => setReloadKey((value) => value + 1)}>
        Reintentar
      </button>
    </section>
  ) : renderView({
    view: activeView,
    data,
    lines,
    role: appRole,
    username: session.username,
    token,
    navigate,
    submitForm,
    submitPayload,
    saving,
    toggleUser,
    unlockUser,
    updateUserEmail,
    requestDelete: (user) => {
      if (user.usuario === session.username) {
        setToast("No puedes eliminar tu propio usuario.");
        return;
      }
      setDeleteTarget(user);
    },
    updateOrderStatus,
    updateOrder,
    assignOrder,
    registerConsumption,
    saveProductionTemplate,
    deleteProductionTemplate,
    openReceipt,
    downloadReportExcel,
    openReportPdf,
    createLine,
    createMaterial,
    saveProfile,
    changePassword,
  });

  return (
    <>
      <div className="dashboard">
        {/* MEVI-118: en el celular, el fondo oscuro detrás del menú lo cierra al tocarlo */}
        {sidebarOpen && <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setSidebarOpen(false)} />}
        <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
          <a className="sidebar-brand" href="/dashboard.html">
            <img src="/assets/logo-meviplast.png" alt="" />
            <span>MEVIPLAST</span>
          </a>
          <p className="role-label">{role}</p>
          <nav className="side-nav" aria-label="Navegación principal">
            {config.views.map(([view, , label]) => (
              <a
                className={activeView === view ? "active" : ""}
                href={`/dashboard.html#${view}`}
                key={view}
                onClick={() => setSidebarOpen(false)}
              >
                {/* Rediseño: ícono de cada panel en lugar de la abreviatura (IN, US, MP…) */}
                <span className="nav-icon"><Icono nombre={VIEW_ICONS[view]} size={19} /></span>{label}
              </a>
            ))}
          </nav>
          <div className="sidebar-footer">
            <button type="button" onClick={() => setConfirmLogout(true)}>
              <Icono nombre="salir" size={18} />
              Cerrar sesión
            </button>
          </div>
        </aside>
        <section className="workspace">
          <header className="topbar">
            <div className="topbar-left">
              <button
                className="sidebar-toggle"
                type="button"
                aria-label={sidebarOpen ? "Cerrar menú" : "Abrir menú"}
                aria-expanded={sidebarOpen}
                onClick={() => setSidebarOpen((open) => !open)}
              >
                <Icono nombre="menu" size={22} />
              </button>
              <div><h1>{config.title}</h1><p>{today}</p></div>
            </div>
            <div className="topbar-welcome">
              <strong>Te damos la bienvenida, {sanitizeText(session.name || session.username, 80)}</strong>
              <span>{role}: {config.welcome}</span>
            </div>
            {/* CR-028: el avatar abre «Mi perfil» en cualquier rol */}
            <button className={`user-menu${activeView === "perfil" ? " active" : ""}`} type="button" onClick={() => navigate("perfil")} title="Mi perfil" aria-label={`Mi perfil: ${session.username}, ${role}`}>
              <span className="user-avatar" aria-hidden="true"><Icono nombre="usuario" size={20} /></span>
              <div><strong>{session.username}</strong><span>{role}</span></div>
            </button>
          </header>
          <main className="main-content" key={activeView}>{content}</main>
        </section>
      </div>
      <div className={`toast ${toast ? "show" : ""}`} role="status">{toast}</div>
      {deleteTarget && (
        <Dialogo onClose={() => setDeleteTarget(null)} labelledBy="delete-title">
            <div className="confirm-header">
              <div className="confirm-icon"><Icono nombre="alerta" size={22} /></div>
              <div>
                <h3 id="delete-title">Confirmar eliminación</h3>
                <p>¿Deseas eliminar al usuario <strong>{deleteTarget.usuario}</strong>?<br />Se eliminará del sistema y no podrá iniciar sesión.</p>
              </div>
            </div>
            <div className="confirm-actions">
              <button className="confirm-cancel" type="button" onClick={() => setDeleteTarget(null)}>Cancelar</button>
              <button className="confirm-delete" type="button" onClick={deleteUser}>Eliminar</button>
            </div>
          </Dialogo>
      )}
      {pendingSave && (
        <Dialogo onClose={() => setPendingSave(null)} labelledBy="save-title">
            <div className="confirm-header">
              <div className="confirm-icon"><Icono nombre="pregunta" size={22} /></div>
              <div>
                <h3 id="save-title">{pendingSave.title}</h3>
                <p>Revisa los datos antes de guardar. Este registro mueve el inventario y no se puede deshacer desde el panel.</p>
              </div>
            </div>
            <dl className="confirm-summary">
              {pendingSave.lines.map(([label, value]) => (
                <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>
              ))}
            </dl>
            <div className="confirm-actions">
              <button className="confirm-cancel" type="button" autoFocus onClick={() => setPendingSave(null)}>Revisar</button>
              <button
                className="confirm-delete"
                type="button"
                onClick={async () => {
                  const { form, payload } = pendingSave;
                  setPendingSave(null);
                  await save(form, payload);
                }}
              >
                Sí, guardar
              </button>
            </div>
          </Dialogo>
      )}
      {confirmLogout && (
        <Dialogo onClose={() => setConfirmLogout(false)} labelledBy="logout-title">
            <div className="confirm-header">
              <div className="confirm-icon"><Icono nombre="pregunta" size={22} /></div>
              <div>
                <h3 id="logout-title">Cerrar sesión</h3>
                <p>¿Deseas cerrar tu sesión?<br />Lo que no hayas guardado se perderá.</p>
              </div>
            </div>
            <div className="confirm-actions">
              <button className="confirm-cancel" type="button" autoFocus onClick={() => setConfirmLogout(false)}>Cancelar</button>
              <button className="confirm-delete" type="button" onClick={logout}>Cerrar sesión</button>
            </div>
          </Dialogo>
      )}
      {receipt && <SaleReceipt sale={receipt} onClose={() => setReceipt(null)} onOpenPdf={openReceiptPdf} />}
    </>
  );
}

function renderView({
  view,
  data,
  lines,
  role,
  username,
  token,
  navigate,
  submitForm,
  submitPayload,
  saving,
  toggleUser,
  unlockUser,
  updateUserEmail,
  requestDelete,
  updateOrderStatus,
  updateOrder,
  assignOrder,
  registerConsumption,
  saveProductionTemplate,
  deleteProductionTemplate,
  openReceipt,
  downloadReportExcel,
  openReportPdf,
  createLine,
  createMaterial,
  saveProfile,
  changePassword,
}) {
  if (view === "reporte-detalle") return <ReportDetail data={data} onExportExcel={downloadReportExcel} onOpenPdf={openReportPdf} onReceipt={openReceipt} />;
  if (view === "inicio") return <Home data={data} role={role} token={token} navigate={navigate} lines={lines} onEditOrder={updateOrder} onAssignOrder={assignOrder} onChangeStatus={updateOrderStatus} />;
  if (view === "usuarios") return <Users data={data} username={username} onSubmit={submitForm} saving={saving} onToggle={toggleUser} onUnlock={unlockUser} onUpdateEmail={updateUserEmail} onDelete={requestDelete} role={role} />;
  if (view === "materia") return <Materials data={data} role={role} onSubmit={submitForm} saving={saving} onCreateMaterial={createMaterial} />;
  if (view === "inventario") return <Inventory data={data} lines={lines} onSubmit={submitForm} saving={saving} />;
  if (view === "tareas") return <Tasks orders={data} onChangeStatus={updateOrderStatus} navigate={navigate} />;
  if (view === "historial") return <History orders={data} token={token} />;
  if (view === "produccion") return <Production data={data} lines={lines} role={role} view={view} onSubmit={submitForm} saving={saving} onChangeStatus={updateOrderStatus} onEditOrder={updateOrder} onAssignOrder={assignOrder} onSaveTemplate={saveProductionTemplate} onDeleteTemplate={deleteProductionTemplate} onCreateLine={createLine} onCreateMaterial={createMaterial} onConsume={registerConsumption} />;
  if (view === "asignar") return <Assign data={data} lines={lines} onSubmit={submitForm} saving={saving} onAssignOrder={assignOrder} />;
  if (view === "registrar") return <Advance data={data} onSubmit={submitForm} saving={saving} />;
  if (view === "operarios") return <Operators data={data} />;
  if (view === "ventas") return <Sales data={data} lines={lines} onSubmitSale={submitPayload} saving={saving} onReceipt={openReceipt} />;
  if (view === "reportes") return <Reports role={role} />;
  if (view === "perfil") return <Profile data={data} onSaveProfile={saveProfile} onChangePassword={changePassword} />;
  if (view === "auditoria") return <Audit token={token} />;
  return <section className="panel empty"><h2>{viewTitles[view] || "Sección"}</h2></section>;
}
