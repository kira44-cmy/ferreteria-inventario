const API_URL = "http://127.0.0.1:8000";
const SESSION_KEY = "ferrepos_session";

let currentProducts = [];
let allProductsCache = [];
let categoriesCache = [];
let suppliersCache = [];
let usersCache = [];
let poDraftItems = [];
let feedbackTimer = null;
let currentSidebarView = "dashboard";

const VIEW_META = {
  dashboard: {
    title: "Dashboard · FERRETODO",
    subtitle: "Resumen general del inventario, movimientos y alertas de stock.",
  },
  products: {
    title: "Productos · FERRETODO",
    subtitle: "Filtra por categoría, precio o stock y despliega el alta de nuevos productos.",
  },
  movements: {
    title: "Movimientos · Kardex FERRETODO",
    subtitle: "Aplica entradas, salidas o ajustes y revisa el historial de movimientos.",
  },
  suppliers: {
    title: "Proveedores · FERRETODO",
    subtitle: "Directorio de proveedores y líneas ferreteras.",
  },
  "purchase-orders": {
    title: "Órdenes de Compra · FERRETODO",
    subtitle: "Control de órdenes de reposición y abastecimiento.",
  },
  management: {
    title: "Gerencia y Reposición · FERRETODO",
    subtitle: "Análisis de prioridad de compra, rotación y capital inmovilizado.",
  },
  users: {
    title: "Usuarios Internos · FERRETODO",
    subtitle: "Administración de cuentas ADMIN y OPERATOR del sistema.",
  },
  "audit-logs": {
    title: "Registro de Actividad · FERRETODO",
    subtitle: "Bitácora de accesos, movimientos, órdenes y cambios realizados en el sistema.",
  },
};

const $ = (id) => document.getElementById(id);

const escapeHtml = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function getSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const saveSession = (s) => sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
const clearSession = () => sessionStorage.removeItem(SESSION_KEY);
const isAdmin = () => getSession()?.user?.role === "ADMIN";

function authHeaders(extra = {}) {
  const token = getSession()?.token;
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

function showFeedback(msg, isError = false) {
  const el = $("feedback");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  el.className = isError ? "fb-err" : "fb-ok";
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    el.style.display = "none";
    el.className = "";
  }, 4500);
}

function setApiStatus(online) {
  const dot = $("api-dot");
  const label = $("api-status-text");
  if (!dot || !label) return;
  dot.classList.toggle("offline", !online);
  label.textContent = online ? "API conectada (127.0.0.1:8000)" : "Sin conexión con FastAPI";
}

async function handleUnauthorized(res) {
  if (res.status !== 401) return false;
  clearSession();
  applyRoleUI();
  showFeedback("Tu sesión expiró o se reinició el servidor. Inicia sesión nuevamente.", true);
  return true;
}

async function apiRequest(path, options = {}, { auth = true, fallbackMsg = "Error en la solicitud" } = {}) {
  const headers = auth ? authHeaders(options.headers || {}) : { ...(options.headers || {}) };
  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  if (auth && (await handleUnauthorized(res))) {
    throw new Error("Sesión no válida");
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.detail || fallbackMsg);
  return json;
}

async function checkApiHealth() {
  try {
    const res = await fetch(`${API_URL}/`);
    setApiStatus(res.ok);
  } catch {
    setApiStatus(false);
  }
}

function applyRoleExperience(role) {
  document.body.classList.add("ferre-theme");
  document.body.classList.remove("role-anim-admin", "role-anim-operator");
  void document.body.offsetWidth;
  if (role === "ADMIN") document.body.classList.add("role-anim-admin");
  else if (role === "OPERATOR") document.body.classList.add("role-anim-operator");
}

function setDrawerOpen(drawerId, open, focusId = null) {
  const drawer = $(drawerId);
  if (!drawer) return;
  drawer.classList.toggle("hidden", !open);
  drawer.style.display = open ? "block" : "none";
  if (open && focusId) $(focusId)?.focus();
}

function toggleTopActionBtn(btnId, shouldShow) {
  const btn = $(btnId);
  if (!btn) return;
  btn.classList.toggle("hidden", !shouldShow);
  btn.style.display = shouldShow ? "inline-flex" : "none";
}

function setActiveSidebarView(viewName) {
  if ((viewName === "management" || viewName === "users" || viewName === "audit-logs") && !isAdmin()) {
    viewName = "dashboard";
  }
  currentSidebarView = viewName;

  document.querySelectorAll(".sidebar-link").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-view") === viewName);
  });

  const meta = VIEW_META[viewName] || VIEW_META.dashboard;
  if ($("view-title")) $("view-title").textContent = meta.title;
  if ($("view-subtitle")) $("view-subtitle").textContent = meta.subtitle;

  toggleTopActionBtn("btn-toggle-new-product", viewName === "products" && isAdmin());
  toggleTopActionBtn("btn-toggle-apply-movement", viewName === "movements");
  toggleTopActionBtn("btn-toggle-new-supplier", viewName === "suppliers" && isAdmin());
  toggleTopActionBtn("btn-toggle-new-po", viewName === "purchase-orders");
  toggleTopActionBtn("btn-toggle-new-user", viewName === "users" && isAdmin());

  $("product-filter-bar")?.classList.toggle("hidden", viewName !== "products");

  if (viewName !== "products") setDrawerOpen("new-product-drawer", false);
  if (viewName !== "movements") setDrawerOpen("movement-drawer", false);
  if (viewName !== "suppliers") setDrawerOpen("supplier-drawer", false);
  if (viewName !== "users") setDrawerOpen("user-drawer", false);
  if (viewName !== "purchase-orders") {
    setDrawerOpen("po-drawer", false);
    setDrawerOpen("po-receive-panel", false);
  }

  if ($("kpi-section")) $("kpi-section").style.display = viewName === "dashboard" ? "grid" : "none";
  if ($("catalog-section")) {
    $("catalog-section").style.display = viewName === "dashboard" || viewName === "products" ? "block" : "none";
  }
  if ($("movements-section")) {
    $("movements-section").style.display = viewName === "dashboard" || viewName === "movements" ? "block" : "none";
  }

  const supSec = $("suppliers-section");
  if (supSec) {
    const showSup = viewName === "suppliers";
    supSec.classList.toggle("hidden", !showSup);
    supSec.style.display = showSup ? "block" : "none";
  }

  const poSec = $("purchase-orders-section");
  if (poSec) {
    const showPo = viewName === "purchase-orders";
    poSec.classList.toggle("hidden", !showPo);
    poSec.style.display = showPo ? "block" : "none";
  }

  const usrSec = $("users-section");
  if (usrSec) {
    const showUsr = viewName === "users" && isAdmin();
    usrSec.classList.toggle("hidden", !showUsr);
    usrSec.style.display = showUsr ? "block" : "none";
  }

  const audSec = $("audit-logs-section");
  if (audSec) {
    const showAud = viewName === "audit-logs" && isAdmin();
    audSec.classList.toggle("hidden", !showAud);
    audSec.style.display = showAud ? "block" : "none";
  }

  const mgmtSec = $("management-section");
  if (mgmtSec) {
    const showMgmt = (viewName === "management" || viewName === "dashboard") && isAdmin();
    mgmtSec.classList.toggle("hidden", !showMgmt);
    mgmtSec.style.display = showMgmt ? "block" : "none";
  }

  if (viewName === "suppliers") loadSuppliers();
  if (viewName === "purchase-orders") loadPurchaseOrders();
  if (viewName === "users" && isAdmin()) loadUsers();
  if (viewName === "audit-logs" && isAdmin()) loadAuditLogs();
}

function applyRoleUI() {
  const session = getSession();
  const hasSession = Boolean(session?.token);

  document.body.classList.toggle("logged-in", hasSession);
  if ($("login-card")) $("login-card").style.display = hasSession ? "none" : "flex";
  if ($("app-workspace")) $("app-workspace").style.display = hasSession ? "grid" : "none";
  if ($("session-bar")) $("session-bar").style.display = hasSession ? "inline-flex" : "none";

  if (!hasSession) {
    document.body.classList.remove("role-anim-admin", "role-anim-operator");
    $("management-section")?.classList.add("hidden");
    $("users-section")?.classList.add("hidden");
    $("audit-logs-section")?.classList.add("hidden");
    return;
  }

  if ($("session-user-label")) {
    $("session-user-label").textContent = `${session.user.username} (${session.user.role})`;
  }

  applyRoleExperience(session.user.role);
  document.querySelectorAll(".role-admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isAdmin());
  });

  if (!isAdmin() && $("edit-card")) $("edit-card").style.display = "none";
  setActiveSidebarView("dashboard");
}

function updateKPIs(products) {
  const totalUnits = products.reduce((acc, p) => acc + Number(p.stock_quantity || 0), 0);
  const totalValue = products.reduce(
    (acc, p) => acc + Number(p.stock_quantity || 0) * Number(p.unit_price || 0),
    0
  );
  const lowCount = products.filter((p) => p.stock_status === "LOW_STOCK").length;

  if ($("kpi-refs")) $("kpi-refs").textContent = products.length;
  if ($("kpi-units")) $("kpi-units").textContent = totalUnits.toLocaleString("es-CO");
  if ($("kpi-value")) {
    $("kpi-value").textContent = `$${totalValue.toLocaleString("es-CO", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if ($("kpi-low")) $("kpi-low").textContent = lowCount;
  $("kpi-low-card")?.classList.toggle("alert", lowCount > 0);
}

async function loadCategories() {
  try {
    const json = await apiRequest("/categories", {}, { fallbackMsg: "Error al cargar categorías" });
    categoriesCache = json.data || [];
    const optionsHtml = categoriesCache
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join("");

    if ($("prod-cat")) $("prod-cat").innerHTML = `<option value="">Selecciona categoría...</option>${optionsHtml}`;
    if ($("edit-cat")) $("edit-cat").innerHTML = optionsHtml;

    const filterCat = $("filter-category-select");
    if (filterCat) {
      const prev = filterCat.value;
      filterCat.innerHTML = `<option value="">Todas las categorías</option>${optionsHtml}`;
      if (prev) filterCat.value = prev;
    }
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

function populateProductSelects(products) {
  const movSelect = $("mov-product-id");
  const poSelect = $("po-product");
  const html =
    `<option value="">Selecciona un producto...</option>` +
    products
      .map(
        (p) =>
          `<option value="${p.id}" data-price="${Number(p.unit_price || 0)}">${escapeHtml(p.sku)} — ${escapeHtml(
            p.product_name
          )} · Stock: ${p.stock_quantity}</option>`
      )
      .join("");

  if (movSelect) {
    const prev = movSelect.value;
    movSelect.innerHTML = html;
    if (prev && products.some((p) => String(p.id) === String(prev))) movSelect.value = prev;
    updateStockPreview();
  }

  if (poSelect) {
    const prevPo = poSelect.value;
    poSelect.innerHTML = html;
    if (prevPo && products.some((p) => String(p.id) === String(prevPo))) poSelect.value = prevPo;
  }
}

function updateStockPreview() {
  const previewBox = $("stock-preview");
  const previewText = $("stock-preview-text");
  const submitBtn = $("btn-submit-movement");
  const productSelect = $("mov-product-id");
  if (!previewBox || !previewText || !submitBtn || !productSelect) return;

  const product = allProductsCache.find((p) => p.id === Number(productSelect.value));
  if (!product) {
    previewBox.style.display = "none";
    submitBtn.disabled = false;
    return;
  }

  const currentStock = Number(product.stock_quantity);
  const movType = $("mov-type")?.value || "IN";
  const qty = Number($("mov-qty")?.value);
  previewBox.style.display = "flex";

  if (!qty || qty <= 0 || !Number.isInteger(qty)) {
    previewText.textContent = `Stock actual: ${currentStock} und. Ingresa una cantidad entera positiva.`;
    previewText.style.color = "#cbd5e1";
    submitBtn.disabled = false;
    return;
  }

  const resulting =
    movType === "IN" ? currentStock + qty : movType === "OUT" ? currentStock - qty : qty;

  if (movType === "OUT" && qty > currentStock) {
    previewText.textContent = `Stock insuficiente: disponible ${currentStock} und, intentas retirar ${qty} und.`;
    previewText.style.color = "#f87171";
    submitBtn.disabled = true;
  } else {
    const lowWarning = resulting <= Number(product.reorder_point);
    previewText.textContent = `Stock actual: ${currentStock} → Stock final estimado: ${resulting} und${
      lowWarning ? " (quedará en STOCK BAJO)" : ""
    }`;
    previewText.style.color = lowWarning ? "#fbbf24" : "#4ade80";
    submitBtn.disabled = false;
  }
}

function applyClientProductFilters(rows) {
  let list = [...rows];
  const catVal = $("filter-category-select")?.value || "";
  const priceOrder = $("filter-price-order")?.value || "default";
  const stockMode = $("filter-stock-mode")?.value || "all";

  if (catVal) list = list.filter((p) => String(p.category_id) === String(catVal));
  if (stockMode === "low") list = list.filter((p) => p.stock_status === "LOW_STOCK");
  else if (stockMode === "high") {
    list.sort((a, b) => Number(b.stock_quantity || 0) - Number(a.stock_quantity || 0));
  }

  if (priceOrder === "asc") list.sort((a, b) => Number(a.unit_price || 0) - Number(b.unit_price || 0));
  else if (priceOrder === "desc") list.sort((a, b) => Number(b.unit_price || 0) - Number(a.unit_price || 0));

  return list;
}

function renderProductsTable(rows) {
  const tbody = $("products-tbody");
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">No se encontraron productos con los filtros actuales.</td></tr>`;
    return;
  }

  const adminMode = isAdmin();
  tbody.innerHTML = rows
    .map((p) => {
      const isLow = p.stock_status === "LOW_STOCK";
      const adminBtns = adminMode
        ? `<button type="button" class="btn-sm" onclick="startEdit(${p.id})">Editar</button>
          <button type="button" class="btn-sm btn-danger" onclick="deactivateProduct(${p.id})">Desactivar</button>`
        : "";

      return `<tr class="${isLow ? "row-low" : ""}">
        <td>#${p.id}</td>
        <td><code>${escapeHtml(p.sku)}</code></td>
        <td><strong>${escapeHtml(p.product_name)}</strong></td>
        <td>${escapeHtml(p.category_name ?? `Cat. ${p.category_id}`)}</td>
        <td>$${Number(p.unit_price).toFixed(2)}</td>
        <td><strong>${p.stock_quantity}</strong></td>
        <td>${p.reorder_point}</td>
        <td><span class="badge ${isLow ? "badge-low" : "badge-ok"}">${isLow ? "STOCK BAJO" : "ÓPTIMO"}</span></td>
        <td><div class="actions"><button type="button" class="btn-sm" onclick="quickMovement(${p.id})">± Stock</button>${adminBtns}</div></td>
      </tr>`;
    })
    .join("");
}

async function loadProducts() {
  const query = $("search-query")?.value.trim() || "";
  const onlyLow = Boolean($("only-low-stock")?.checked);
  const params = new URLSearchParams({ query, only_low_stock: onlyLow });

  try {
    const json = await apiRequest(`/products?${params.toString()}`, {}, { fallbackMsg: "Error al cargar productos" });
    setApiStatus(true);

    const data = json.data || [];
    if ((!query && !onlyLow) || allProductsCache.length === 0) {
      allProductsCache = data;
      populateProductSelects(allProductsCache);
    }

    currentProducts = applyClientProductFilters(data);
    if ($("prod-count")) $("prod-count").textContent = currentProducts.length;
    updateKPIs(currentProducts);
    renderProductsTable(currentProducts);
  } catch (err) {
    if (err.message !== "Sesión no válida") {
      setApiStatus(false);
      showFeedback(err.message, true);
    }
  }
}

const movementBadge = (type) =>
  type === "IN"
    ? `<span class="badge badge-in">ENTRADA</span>`
    : type === "OUT"
    ? `<span class="badge badge-out">SALIDA</span>`
    : `<span class="badge badge-adj">AJUSTE</span>`;

async function loadMovements() {
  try {
    const json = await apiRequest("/movements?limit=30", {}, { fallbackMsg: "Error al cargar movimientos" });
    const rows = json.data || [];
    if ($("mov-count")) $("mov-count").textContent = json.count ?? rows.length;
    const tbody = $("movements-tbody");
    if (!tbody) return;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Aún no hay movimientos registrados.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (m) => `<tr>
          <td>#${m.id}</td>
          <td><code>${escapeHtml(m.sku)}</code> - ${escapeHtml(m.product_name)}</td>
          <td>${movementBadge(m.movement_type)}</td>
          <td><strong>${m.quantity}</strong></td>
          <td>${m.previous_stock}</td>
          <td><strong>${m.resulting_stock}</strong></td>
          <td>${escapeHtml(m.notes || "-")}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

async function loadSuppliers() {
  const q = $("sup-search")?.value.trim() || "";
  try {
    const json = await apiRequest(
      `/suppliers?query=${encodeURIComponent(q)}`,
      {},
      { fallbackMsg: "Error al cargar proveedores" }
    );
    suppliersCache = json.data || [];
    if ($("sup-count")) $("sup-count").textContent = json.count ?? suppliersCache.length;

    const poSupSelect = $("po-supplier");
    if (poSupSelect) {
      const prev = poSupSelect.value;
      poSupSelect.innerHTML =
        `<option value="">Selecciona proveedor...</option>` +
        suppliersCache.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
      if (prev) poSupSelect.value = prev;
    }

    const tbody = $("suppliers-tbody");
    if (!tbody) return;
    if (!suppliersCache.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay proveedores registrados.</td></tr>`;
      return;
    }

    const adminMode = isAdmin();
    tbody.innerHTML = suppliersCache
      .map(
        (s) => `<tr>
          <td><strong>${escapeHtml(s.name)}</strong><div class="muted-small">${escapeHtml(s.tax_id || "")}</div></td>
          <td>${escapeHtml(s.product_line || "General ferretero")}</td>
          <td><div>${escapeHtml(s.contact_name || "-")}</div><small>${escapeHtml(s.phone || s.email || "")}</small></td>
          <td>${escapeHtml(s.payment_terms || "Contado")}</td>
          <td><strong>$${Number(s.total_purchased || 0).toFixed(2)}</strong> <small>(${s.orders_count ?? 0})</small></td>
          <td><span class="badge ${s.is_active ? "badge-ok" : "badge-low"}">${s.is_active ? "ACTIVO" : "INACTIVO"}</span></td>
          <td>${adminMode ? `<button type="button" class="btn-sm" onclick="editSupplier(${s.id})">Editar</button>` : "-"}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

function resetSupplierForm() {
  if ($("sup-id")) $("sup-id").value = "";
  $("supplier-form")?.reset();
  if ($("supplier-form-title")) $("supplier-form-title").textContent = "Nuevo Proveedor · FERRETODO";
}

function editSupplier(id) {
  const s = suppliersCache.find((x) => x.id === id);
  if (!s) return;
  if ($("sup-id")) $("sup-id").value = s.id;
  if ($("sup-name")) $("sup-name").value = s.name || "";
  if ($("sup-tax")) $("sup-tax").value = s.tax_id || "";
  if ($("sup-line")) $("sup-line").value = s.product_line || "";
  if ($("sup-contact")) $("sup-contact").value = s.contact_name || "";
  if ($("sup-phone")) $("sup-phone").value = s.phone || "";
  if ($("sup-email")) $("sup-email").value = s.email || "";
  if ($("sup-terms")) $("sup-terms").value = s.payment_terms || "";
  if ($("sup-address")) $("sup-address").value = s.address || "";
  if ($("supplier-form-title")) $("supplier-form-title").textContent = `Editar Proveedor #${s.id}`;
  setDrawerOpen("supplier-drawer", true, "sup-name");
}

const poStatusBadge = (st) => {
  if (st === "RECIBIDA") return `<span class="badge badge-ok">RECIBIDA</span>`;
  if (st === "RECIBIDA_PARCIAL") return `<span class="badge badge-in">PARCIAL</span>`;
  if (st === "ENVIADA") return `<span class="badge badge-adj">ENVIADA</span>`;
  if (st === "CANCELADA") return `<span class="badge badge-low">CANCELADA</span>`;
  return `<span class="badge badge-adj">PENDIENTE</span>`;
};

async function loadPurchaseOrders() {
  const status = $("po-status-filter")?.value || "ALL";
  try {
    const json = await apiRequest(
      `/purchase-orders?status=${encodeURIComponent(status)}`,
      {},
      { fallbackMsg: "Error al cargar órdenes de compra" }
    );
    const rows = json.data || [];
    if ($("po-count")) $("po-count").textContent = json.count ?? rows.length;
    const tbody = $("purchase-orders-tbody");
    if (!tbody) return;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay órdenes de compra registradas.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((o) => {
        const canReceive = o.status === "PENDIENTE" || o.status === "ENVIADA" || o.status === "RECIBIDA_PARCIAL";
        const canSend = o.status === "PENDIENTE";
        const canCancel = o.status === "PENDIENTE" || o.status === "ENVIADA";
        return `<tr>
          <td><code>${escapeHtml(o.order_number)}</code></td>
          <td><strong>${escapeHtml(o.supplier_name)}</strong></td>
          <td>${escapeHtml(o.expected_date || "-")}</td>
          <td>${o.units_received} / ${o.units_ordered}</td>
          <td><strong>$${Number(o.total_cost || 0).toFixed(2)}</strong></td>
          <td>${poStatusBadge(o.status)}</td>
          <td>
            <div class="actions">
              ${canSend ? `<button type="button" class="btn-sm" onclick="changePoStatus(${o.id}, 'ENVIADA')">Enviar</button>` : ""}
              ${canReceive ? `<button type="button" class="btn-sm" onclick="openReceivePo(${o.id})">Recibir</button>` : ""}
              ${canCancel ? `<button type="button" class="btn-sm btn-danger" onclick="changePoStatus(${o.id}, 'CANCELADA')">Cancelar</button>` : ""}
            </div>
          </td>
        </tr>`;
      })
      .join("");
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

function renderPoDraft() {
  const tbody = $("po-draft-tbody");
  if (!tbody) return;
  if (!poDraftItems.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">Agrega ítems o marca reposición automática de stock bajo.</td></tr>`;
    return;
  }
  tbody.innerHTML = poDraftItems
    .map(
      (item, idx) => `<tr>
        <td>${escapeHtml(item.label)}</td>
        <td>${item.quantity}</td>
        <td>$${Number(item.unit_cost).toFixed(2)}</td>
        <td><strong>$${(item.quantity * item.unit_cost).toFixed(2)}</strong></td>
        <td><button type="button" class="btn-sm btn-danger" onclick="removePoDraftItem(${idx})">Quitar</button></td>
      </tr>`
    )
    .join("");
}

function removePoDraftItem(idx) {
  poDraftItems.splice(idx, 1);
  renderPoDraft();
}

async function changePoStatus(orderId, status) {
  try {
    const json = await apiRequest(
      `/purchase-orders/${orderId}/status`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      },
      { fallbackMsg: "No se pudo actualizar el estado" }
    );
    showFeedback(json.message);
    await loadPurchaseOrders();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

async function openReceivePo(orderId) {
  try {
    const json = await apiRequest(`/purchase-orders/${orderId}`, {}, { fallbackMsg: "Error al cargar detalle de orden" });
    const { order, items } = json.data || {};
    if (!order) return;
    if ($("po-receive-id")) $("po-receive-id").value = order.id;
    if ($("po-receive-number")) $("po-receive-number").textContent = order.order_number;
    if ($("po-receive-tbody")) {
      $("po-receive-tbody").innerHTML = (items || [])
        .map(
          (it) => `<tr>
            <td><code>${escapeHtml(it.sku)}</code> — ${escapeHtml(it.product_name)}</td>
            <td>${it.quantity_ordered}</td>
            <td>${it.quantity_received}</td>
            <td><strong>${it.pending_qty}</strong></td>
            <td>
              <input type="number" class="po-rec-input" data-item-id="${it.id}" min="0" max="${it.pending_qty}" value="${it.pending_qty}" ${it.pending_qty <= 0 ? "disabled" : ""} style="width: 80px;" />
            </td>
          </tr>`
        )
        .join("");
    }
    setDrawerOpen("po-receive-panel", true);
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

function resetUserForm() {
  if ($("usr-id")) $("usr-id").value = "";
  $("user-form")?.reset();
  if ($("usr-username")) $("usr-username").disabled = false;
  if ($("usr-role")) $("usr-role").value = "OPERATOR";
  if ($("usr-active")) $("usr-active").value = "1";
  if ($("usr-password")) {
    $("usr-password").required = true;
    $("usr-password").placeholder = "Mínimo 4 caracteres";
  }
  if ($("usr-password-label")) $("usr-password-label").textContent = "Contraseña *";
  if ($("user-form-title")) $("user-form-title").textContent = "Nuevo Usuario · FERRETODO";
}

function editUserRow(userId) {
  if (!isAdmin()) return;
  const u = usersCache.find((x) => Number(x.id) === Number(userId));
  if (!u) return;
  if ($("usr-id")) $("usr-id").value = u.id;
  if ($("usr-username")) {
    $("usr-username").value = u.username || "";
    $("usr-username").disabled = true;
  }
  if ($("usr-fullname")) $("usr-fullname").value = u.full_name || "";
  if ($("usr-role")) $("usr-role").value = u.role || "OPERATOR";
  if ($("usr-active")) $("usr-active").value = u.is_active ? "1" : "0";
  if ($("usr-password")) {
    $("usr-password").value = "";
    $("usr-password").required = false;
    $("usr-password").placeholder = "Dejar vacío para mantener actual";
  }
  if ($("usr-password-label")) $("usr-password-label").textContent = "Nueva Contraseña (opcional)";
  if ($("user-form-title")) $("user-form-title").textContent = `Editar Usuario #${u.id}`;
  setDrawerOpen("user-drawer", true, "usr-fullname");
}

async function loadUsers() {
  if (!isAdmin()) return;
  const search = $("usr-search")?.value.trim() || "";
  const role = $("usr-role-filter")?.value || "ALL";
  const status = $("usr-status-filter")?.value || "ALL";
  const params = new URLSearchParams({ search, role, status });

  try {
    const json = await apiRequest(`/users?${params.toString()}`, {}, { fallbackMsg: "Error al cargar usuarios" });
    usersCache = json.data || [];
    if ($("usr-count")) $("usr-count").textContent = json.count ?? usersCache.length;

    const tbody = $("users-tbody");
    if (!tbody) return;
    if (!usersCache.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No se encontraron usuarios con esos filtros.</td></tr>`;
      return;
    }

    tbody.innerHTML = usersCache
      .map(
        (u) => `<tr>
          <td>#${u.id}</td>
          <td><strong>${escapeHtml(u.username)}</strong></td>
          <td>${escapeHtml(u.full_name || "-")}</td>
          <td><span class="badge ${u.role === "ADMIN" ? "badge-in" : "badge-adj"}">${escapeHtml(u.role)}</span></td>
          <td><span class="badge ${u.is_active ? "badge-ok" : "badge-low"}">${u.is_active ? "ACTIVO" : "INACTIVO"}</span></td>
          <td>${escapeHtml(u.last_login_at ? String(u.last_login_at).replace("T", " ").slice(0, 19) : "Nunca")}</td>
          <td><button type="button" class="btn-sm" onclick="editUserRow(${u.id})">Editar</button></td>
        </tr>`
      )
      .join("");
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

async function loadAuditLogs() {
  if (!isAdmin()) return;
  const search = $("audit-search")?.value.trim() || "";
  const action = $("audit-action-filter")?.value || "ALL";
  const params = new URLSearchParams({ search, action, limit: 100 });

  try {
    const json = await apiRequest(`/audit-logs?${params.toString()}`, {}, { fallbackMsg: "Error al cargar actividad" });
    const rows = json.data || [];
    if ($("audit-count")) $("audit-count").textContent = json.count ?? rows.length;

    const tbody = $("audit-logs-tbody");
    if (!tbody) return;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No hay registros de actividad con esos filtros.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (r) => `<tr>
          <td>${escapeHtml(r.created_at ? String(r.created_at).replace("T", " ").slice(0, 19) : "-")}</td>
          <td><strong>${escapeHtml(r.username || "sistema")}</strong></td>
          <td>${escapeHtml(r.role || "-")}</td>
          <td><span class="badge badge-adj">${escapeHtml(r.action)}</span></td>
          <td>${escapeHtml(r.entity ? `${r.entity}${r.entity_id ? ` #${r.entity_id}` : ""}` : "-")}</td>
          <td>${escapeHtml(r.details || "-")}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

function renderManagementTables(data = {}) {
  const rep = data.replenishment_priority || [];
  const rot = data.rotation_by_product || [];
  const cap = data.capital_by_category || [];

  const repBody = $("mgmt-replenishment-body");
  if (repBody) {
    repBody.innerHTML = rep.length
      ? rep
          .map(
            (r) => `<tr>
              <td>${escapeHtml(r.sku)}</td><td>${escapeHtml(r.name)}</td>
              <td>${Number(r.stock_quantity)} / ${Number(r.reorder_point)}</td>
              <td><strong>${Number(r.deficit)}</strong></td><td>${Number(r.suggested_order_qty)}</td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="5" class="empty-cell">No hay productos en alerta de reposición.</td></tr>';
  }

  const rotBody = $("mgmt-rotation-body");
  if (rotBody) {
    rotBody.innerHTML = rot.length
      ? rot
          .map(
            (r) => `<tr>
              <td>${escapeHtml(r.sku)}</td><td>${escapeHtml(r.product_name)}</td>
              <td>+${Number(r.total_in)}</td><td>-${Number(r.total_out)}</td><td>${Number(r.movements_count)}</td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="5" class="empty-cell">Sin movimientos registrados.</td></tr>';
  }

  const capBody = $("mgmt-capital-body");
  if (capBody) {
    capBody.innerHTML = cap.length
      ? cap
          .map(
            (r) => `<tr>
              <td>${escapeHtml(r.category_name)}</td><td>${Number(r.active_skus)}</td>
              <td>${Number(r.total_units)}</td><td>${Number(r.low_stock_skus)}</td>
              <td><strong>$${Number(r.immobilized_capital || 0).toFixed(2)}</strong></td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="5" class="empty-cell">Sin categorías activas.</td></tr>';
  }
}

async function loadManagementReport() {
  const section = $("management-section");
  if (!section) return;
  if (!isAdmin()) {
    section.classList.add("hidden");
    return;
  }
  section.classList.remove("hidden");

  try {
    const data = await apiRequest(
      "/reports/management",
      {},
      { fallbackMsg: "No se pudo cargar el reporte de gerencia" }
    );
    renderManagementTables(data);
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

async function refreshInventoryViews({ movements = false, orders = false } = {}) {
  allProductsCache = [];
  await loadProducts();
  if (movements) await loadMovements();
  if (orders) await loadPurchaseOrders();
  if (isAdmin()) await loadManagementReport();
}

function quickMovement(id) {
  setActiveSidebarView("movements");
  setDrawerOpen("movement-drawer", true, "mov-qty");
  if ($("mov-product-id")) $("mov-product-id").value = String(id);
  updateStockPreview();
}

function startEdit(id) {
  if (!isAdmin()) return;
  const p = currentProducts.find((item) => item.id === id);
  if (!p) return;

  if ($("edit-id")) $("edit-id").value = p.id;
  if ($("edit-id-label")) $("edit-id-label").textContent = p.id;
  if ($("edit-sku")) $("edit-sku").value = p.sku;
  if ($("edit-name")) $("edit-name").value = p.product_name;
  if ($("edit-cat")) $("edit-cat").value = p.category_id;
  if ($("edit-price")) $("edit-price").value = p.unit_price;
  if ($("edit-reorder")) $("edit-reorder").value = p.reorder_point;

  const card = $("edit-card");
  if (card) {
    card.style.display = "block";
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function closeEdit() {
  if ($("edit-card")) $("edit-card").style.display = "none";
  $("edit-product-form")?.reset();
}

function readProductPayload(prefix) {
  return {
    sku: $(`${prefix}-sku`)?.value.trim().toUpperCase() || "",
    name: $(`${prefix}-name`)?.value.trim() || "",
    category_id: Number($(`${prefix}-cat`)?.value || 0),
    unit_price: Number($(`${prefix}-price`)?.value || 0),
    reorder_point: Number($(`${prefix}-reorder`)?.value || 0),
  };
}

async function deactivateProduct(id) {
  if (!isAdmin() || !confirm(`¿Desactivar el producto #${id}?`)) return;
  try {
    const json = await apiRequest(
      `/products/${id}`,
      { method: "DELETE" },
      { fallbackMsg: "Error al desactivar producto" }
    );
    showFeedback(json.message);
    await refreshInventoryViews();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
}

window.startEdit = startEdit;
window.deactivateProduct = deactivateProduct;
window.quickMovement = quickMovement;
window.editSupplier = editSupplier;
window.changePoStatus = changePoStatus;
window.openReceivePo = openReceivePo;
window.editUserRow = editUserRow;
window.removePoDraftItem = removePoDraftItem;

$("login-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const json = await apiRequest(
      "/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: $("login-username")?.value.trim() || "",
          password: $("login-password")?.value || "",
        }),
      },
      { auth: false, fallbackMsg: "No se pudo iniciar sesión" }
    );
    saveSession({ token: json.token, user: json.user });
    e.target.reset();
    showFeedback(`Bienvenido a FERRETODO, ${json.user.username} (${json.user.role})`);
    await initWorkspace();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

$("btn-logout")?.addEventListener("click", () => {
  clearSession();
  allProductsCache = [];
  currentProducts = [];
  usersCache = [];
  renderManagementTables({});
  applyRoleUI();
  showFeedback("Sesión cerrada correctamente.");
});

$("btn-cancel-edit")?.addEventListener("click", closeEdit);

$("edit-product-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number($("edit-id")?.value || 0);
  const body = readProductPayload("edit");
  if (!body.sku || !body.name || body.category_id <= 0 || body.unit_price <= 0) {
    showFeedback("Verifica los datos del producto antes de guardar.", true);
    return;
  }

  try {
    const json = await apiRequest(
      `/products/${id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { fallbackMsg: "Error al actualizar producto" }
    );
    showFeedback(json.message);
    closeEdit();
    await refreshInventoryViews();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("movement-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const productId = Number($("mov-product-id")?.value || 0);
  const quantity = Number($("mov-qty")?.value || 0);
  if (!productId || !Number.isInteger(quantity) || quantity <= 0) {
    showFeedback("Selecciona un producto válido y una cantidad entera mayor a 0.", true);
    return;
  }

  try {
    const json = await apiRequest(
      "/movements",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: productId,
          movement_type: $("mov-type")?.value || "IN",
          quantity,
          notes: $("mov-notes")?.value.trim() || "",
        }),
      },
      { fallbackMsg: "Error al registrar movimiento" }
    );
    showFeedback(`${json.message}. Nuevo stock: ${json.data.resulting_stock}`);
    if ($("mov-qty")) $("mov-qty").value = "";
    if ($("mov-notes")) $("mov-notes").value = "";
    await refreshInventoryViews({ movements: true });
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("product-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    ...readProductPayload("prod"),
    stock_quantity: Number($("prod-stock")?.value || 0),
  };
  if (!body.sku || !body.name || body.category_id <= 0 || body.unit_price <= 0) {
    showFeedback("Completa correctamente SKU, nombre, categoría y un precio mayor a 0.", true);
    return;
  }

  try {
    const json = await apiRequest(
      "/products",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { fallbackMsg: "Error al crear producto" }
    );
    showFeedback(`${json.message} (ID #${json.id})`);
    e.target.reset();
    if ($("prod-stock")) $("prod-stock").value = "0";
    if ($("prod-reorder")) $("prod-reorder").value = "5";
    setDrawerOpen("new-product-drawer", false);
    await refreshInventoryViews();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("supplier-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number($("sup-id")?.value || 0);
  const payload = {
    name: $("sup-name")?.value.trim() || "",
    tax_id: $("sup-tax")?.value.trim() || null,
    product_line: $("sup-line")?.value.trim() || null,
    contact_name: $("sup-contact")?.value.trim() || null,
    phone: $("sup-phone")?.value.trim() || null,
    email: $("sup-email")?.value.trim() || null,
    payment_terms: $("sup-terms")?.value.trim() || null,
    address: $("sup-address")?.value.trim() || null,
    is_active: true,
  };
  try {
    const json = await apiRequest(
      id ? `/suppliers/${id}` : "/suppliers",
      {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      { fallbackMsg: "Error al guardar proveedor" }
    );
    showFeedback(json.message);
    resetSupplierForm();
    setDrawerOpen("supplier-drawer", false);
    await loadSuppliers();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("user-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;

  const id = Number($("usr-id")?.value || 0);
  const role = $("usr-role")?.value || "OPERATOR";
  const isActive = $("usr-active")?.value === "1";
  const fullName = $("usr-fullname")?.value.trim() || null;
  const passwordVal = $("usr-password")?.value || "";

  try {
    if (!id) {
      const username = $("usr-username")?.value.trim() || "";
      const json = await apiRequest(
        "/users",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username,
            full_name: fullName,
            password: passwordVal,
            role,
            is_active: isActive,
          }),
        },
        { fallbackMsg: "Error al crear usuario" }
      );
      showFeedback(json.message);
    } else {
      const payload = {
        full_name: fullName,
        role,
        is_active: isActive,
      };
      if (passwordVal && passwordVal.trim()) {
        payload.password = passwordVal.trim();
      }
      const json = await apiRequest(
        `/users/${id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        { fallbackMsg: "Error al actualizar usuario" }
      );
      showFeedback(json.message);
    }

    resetUserForm();
    setDrawerOpen("user-drawer", false);
    await loadUsers();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("po-product")?.addEventListener("change", (e) => {
  const opt = e.target.selectedOptions?.[0];
  if (opt && opt.dataset.price !== undefined && $("po-cost") && !$("po-cost").value) {
    $("po-cost").value = Number(opt.dataset.price).toFixed(2);
  }
});

$("btn-po-add-item")?.addEventListener("click", () => {
  const pid = Number($("po-product")?.value || 0);
  const qty = Number($("po-qty")?.value || 0);
  const cost = Number($("po-cost")?.value);
  if (!pid || !Number.isInteger(qty) || qty <= 0 || Number.isNaN(cost) || cost < 0) {
    showFeedback("Selecciona un producto, cantidad válida y costo unitario.", true);
    return;
  }
  const label = $("po-product")?.selectedOptions?.[0]?.textContent || `Producto #${pid}`;
  poDraftItems.push({ product_id: pid, label, quantity: qty, unit_cost: cost });
  renderPoDraft();
});

$("po-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const supplierId = Number($("po-supplier")?.value || 0);
  const autoLow = $("po-auto-low")?.checked || false;
  if (!supplierId) {
    showFeedback("Selecciona un proveedor para la orden de compra.", true);
    return;
  }
  if (!poDraftItems.length && !autoLow) {
    showFeedback("Agrega al menos un ítem o marca reposición automática de stock bajo.", true);
    return;
  }

  try {
    const json = await apiRequest(
      "/purchase-orders",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier_id: supplierId,
          expected_date: $("po-expected")?.value || null,
          notes: $("po-notes")?.value.trim() || null,
          auto_low_stock: autoLow,
          items: poDraftItems.map(({ product_id, quantity, unit_cost }) => ({ product_id, quantity, unit_cost })),
        }),
      },
      { fallbackMsg: "Error al crear orden de compra" }
    );
    showFeedback(`${json.message} (${json.data.order_number})`);
    poDraftItems = [];
    renderPoDraft();
    e.target.reset();
    setDrawerOpen("po-drawer", false);
    await loadPurchaseOrders();
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

$("po-receive-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const orderId = Number($("po-receive-id")?.value || 0);
  const items = Array.from(document.querySelectorAll(".po-rec-input")).map((inp) => ({
    item_id: Number(inp.getAttribute("data-item-id")),
    quantity: Math.max(0, Number.parseInt(inp.value, 10) || 0),
  }));

  try {
    const json = await apiRequest(
      `/purchase-orders/${orderId}/receive`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      },
      { fallbackMsg: "Error al registrar recepción" }
    );
    showFeedback(`${json.message} (${json.data.status})`);
    setDrawerOpen("po-receive-panel", false);
    await refreshInventoryViews({ movements: true, orders: true });
  } catch (err) {
    if (err.message !== "Sesión no válida") showFeedback(err.message, true);
  }
});

["mov-product-id", "mov-type", "mov-qty"].forEach((id) => {
  $(id)?.addEventListener(id === "mov-qty" ? "input" : "change", updateStockPreview);
});

$("search-query")?.addEventListener("input", loadProducts);
$("only-low-stock")?.addEventListener("change", loadProducts);
$("btn-refresh")?.addEventListener("click", loadProducts);
$("btn-refresh-mov")?.addEventListener("click", loadMovements);
$("btn-refresh-management")?.addEventListener("click", loadManagementReport);
$("btn-refresh-suppliers")?.addEventListener("click", loadSuppliers);
$("sup-search")?.addEventListener("input", loadSuppliers);
$("btn-refresh-po")?.addEventListener("click", loadPurchaseOrders);
$("po-status-filter")?.addEventListener("change", loadPurchaseOrders);

$("btn-refresh-users")?.addEventListener("click", loadUsers);
$("usr-search")?.addEventListener("input", loadUsers);
$("usr-role-filter")?.addEventListener("change", loadUsers);
$("usr-status-filter")?.addEventListener("change", loadUsers);

$("btn-refresh-audit")?.addEventListener("click", loadAuditLogs);
$("audit-search")?.addEventListener("input", loadAuditLogs);
$("audit-action-filter")?.addEventListener("change", loadAuditLogs);

$("toggle-login-password")?.addEventListener("click", () => {
  const input = $("login-password");
  if (input) input.type = input.type === "password" ? "text" : "password";
});

document.querySelectorAll(".sidebar-link").forEach((btn) => {
  btn.addEventListener("click", () => setActiveSidebarView(btn.getAttribute("data-view")));
});

$("btn-toggle-new-product")?.addEventListener("click", () => {
  const isHidden = $("new-product-drawer")?.classList.contains("hidden") ?? true;
  setDrawerOpen("new-product-drawer", isHidden, "prod-sku");
});

$("btn-close-product-drawer")?.addEventListener("click", () => setDrawerOpen("new-product-drawer", false));

$("btn-toggle-apply-movement")?.addEventListener("click", () => {
  const isHidden = $("movement-drawer")?.classList.contains("hidden") ?? true;
  setDrawerOpen("movement-drawer", isHidden, "mov-qty");
});

$("btn-close-movement-drawer")?.addEventListener("click", () => setDrawerOpen("movement-drawer", false));

$("btn-toggle-new-supplier")?.addEventListener("click", () => {
  resetSupplierForm();
  const isHidden = $("supplier-drawer")?.classList.contains("hidden") ?? true;
  setDrawerOpen("supplier-drawer", isHidden, "sup-name");
});

$("btn-close-supplier-drawer")?.addEventListener("click", () => {
  resetSupplierForm();
  setDrawerOpen("supplier-drawer", false);
});

$("btn-toggle-new-user")?.addEventListener("click", () => {
  resetUserForm();
  const isHidden = $("user-drawer")?.classList.contains("hidden") ?? true;
  setDrawerOpen("user-drawer", isHidden, "usr-username");
});

$("btn-close-user-drawer")?.addEventListener("click", () => {
  resetUserForm();
  setDrawerOpen("user-drawer", false);
});

$("btn-toggle-new-po")?.addEventListener("click", () => {
  const isHidden = $("po-drawer")?.classList.contains("hidden") ?? true;
  setDrawerOpen("po-drawer", isHidden, "po-supplier");
});

$("btn-close-po-drawer")?.addEventListener("click", () => setDrawerOpen("po-drawer", false));
$("btn-close-po-receive")?.addEventListener("click", () => setDrawerOpen("po-receive-panel", false));

document.querySelectorAll(".filter-pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const subpanel = $(`filter-panel-${btn.getAttribute("data-filter-toggle")}`);
    if (!subpanel) return;
    const willOpen = subpanel.classList.contains("hidden");
    subpanel.classList.toggle("hidden", !willOpen);
    btn.classList.toggle("active", willOpen);
  });
});

$("btn-clear-filters")?.addEventListener("click", () => {
  if ($("filter-category-select")) $("filter-category-select").value = "";
  if ($("filter-price-order")) $("filter-price-order").value = "default";
  if ($("filter-stock-mode")) $("filter-stock-mode").value = "all";
  if ($("only-low-stock")) $("only-low-stock").checked = false;
  if ($("search-query")) $("search-query").value = "";
  loadProducts();
});

$("filter-category-select")?.addEventListener("change", loadProducts);
$("filter-price-order")?.addEventListener("change", loadProducts);
$("filter-stock-mode")?.addEventListener("change", (e) => {
  if ($("only-low-stock")) $("only-low-stock").checked = e.target.value === "low";
  loadProducts();
});

async function initWorkspace() {
  document.body.classList.add("ferre-theme");
  applyRoleUI();
  await checkApiHealth();
  if (getSession()) {
    await loadCategories();
    await loadProducts();
    await loadMovements();
    await loadSuppliers();
    await loadPurchaseOrders();
    if (isAdmin()) {
      await loadManagementReport();
      await loadUsers();
      await loadAuditLogs();
    }
  }
}

initWorkspace();