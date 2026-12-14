const API_URL = "http://127.0.0.1:8000";
const SESSION_KEY = "ferrepos_session";

let currentProducts = [];
let allProductsCache = [];
let categoriesCache = [];
let feedbackTimer = null;
let currentSidebarView = "dashboard";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

function getCurrentRole() {
  const s = getSession();
  return s && s.user ? s.user.role : null;
}

function isAdmin() {
  return getCurrentRole() === "ADMIN";
}

function authHeaders(extra = {}) {
  const s = getSession();
  const headers = { ...extra };
  if (s && s.token) {
    headers["Authorization"] = `Bearer ${s.token}`;
  }
  return headers;
}

function showFeedback(msg, isError = false) {
  const el = document.getElementById("feedback");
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
  const dot = document.getElementById("api-dot");
  const label = document.getElementById("api-status-text");
  if (!dot || !label) return;
  if (online) {
    dot.classList.remove("offline");
    label.textContent = "API conectada (127.0.0.1:8000)";
  } else {
    dot.classList.add("offline");
    label.textContent = "Sin conexión con FastAPI";
  }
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

  if (role === "ADMIN") {
    document.body.classList.add("role-anim-admin");
  } else if (role === "OPERATOR") {
    document.body.classList.add("role-anim-operator");
  }
}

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
};

function setProductDrawerOpen(open) {
  const drawer = document.getElementById("new-product-drawer");
  if (!drawer) return;
  if (open && isAdmin()) {
    drawer.classList.remove("hidden");
    const skuInput = document.getElementById("prod-sku");
    if (skuInput) skuInput.focus();
  } else {
    drawer.classList.add("hidden");
  }
}

function setMovementDrawerOpen(open) {
  const drawer = document.getElementById("movement-drawer");
  if (!drawer) return;
  if (open) {
    drawer.classList.remove("hidden");
    const qtyInput = document.getElementById("mov-qty");
    if (qtyInput) qtyInput.focus();
  } else {
    drawer.classList.add("hidden");
  }
}

function setActiveSidebarView(viewName) {
  if (viewName === "management" && !isAdmin()) {
    viewName = "dashboard";
  }

  currentSidebarView = viewName;

  document.querySelectorAll(".sidebar-link").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-view") === viewName);
  });

  const meta = VIEW_META[viewName] || VIEW_META.dashboard;
  const titleEl = document.getElementById("view-title");
  const subtitleEl = document.getElementById("view-subtitle");
  if (titleEl) titleEl.textContent = meta.title;
  if (subtitleEl) subtitleEl.textContent = meta.subtitle;

  const btnNewProd = document.getElementById("btn-toggle-new-product");
  const btnApplyMov = document.getElementById("btn-toggle-apply-movement");
  const filterBar = document.getElementById("product-filter-bar");

  // "+ Nuevo Producto" SOLO aparece en la vista "products" y para ADMIN
  if (btnNewProd) {
    if (viewName === "products" && isAdmin()) {
      btnNewProd.classList.remove("hidden");
    } else {
      btnNewProd.classList.add("hidden");
    }
  }

  // "+ Aplicar Movimiento" SOLO aparece en la vista "movements"
  if (btnApplyMov) {
    if (viewName === "movements") {
      btnApplyMov.classList.remove("hidden");
    } else {
      btnApplyMov.classList.add("hidden");
    }
  }

  // Filtros desplegables de productos SOLO en la vista "products"
  if (filterBar) {
    if (viewName === "products") {
      filterBar.classList.remove("hidden");
    } else {
      filterBar.classList.add("hidden");
    }
  }

  // Al cambiar de vista, cerrar desplegables para mantener limpia la pantalla
  if (viewName !== "products") {
    setProductDrawerOpen(false);
  }
  if (viewName !== "movements") {
    setMovementDrawerOpen(false);
  }

  const kpiSec = document.getElementById("kpi-section");
  const catalogSec = document.getElementById("catalog-section");
  const movementsSec = document.getElementById("movements-section");
  const suppliersSec = document.getElementById("suppliers-section");
  const ordersSec = document.getElementById("purchase-orders-section");
  const mgmtSec = document.getElementById("management-section");

  if (kpiSec) kpiSec.style.display = viewName === "dashboard" ? "grid" : "none";
  if (catalogSec) {
    catalogSec.style.display = viewName === "dashboard" || viewName === "products" ? "block" : "none";
  }
  if (movementsSec) {
    movementsSec.style.display = viewName === "dashboard" || viewName === "movements" ? "block" : "none";
  }
  if (suppliersSec) {
    suppliersSec.classList.toggle("hidden", viewName !== "suppliers");
  }
  if (ordersSec) {
    ordersSec.classList.toggle("hidden", viewName !== "purchase-orders");
  }

  if (mgmtSec) {
    if ((viewName === "management" || viewName === "dashboard") && isAdmin()) {
      mgmtSec.classList.remove("hidden");
      mgmtSec.style.display = "block";
    } else {
      mgmtSec.style.display = "none";
    }
  }
}

function applyRoleUI() {
  const session = getSession();
  const loginCard = document.getElementById("login-card");
  const workspace = document.getElementById("app-workspace");
  const sessionBar = document.getElementById("session-bar");
  const editCard = document.getElementById("edit-card");
  const managementSection = document.getElementById("management-section");

  if (!session || !session.token) {
    document.body.classList.remove("logged-in");
    document.body.classList.remove("role-anim-admin", "role-anim-operator");
    if (loginCard) loginCard.style.display = "flex";
    if (workspace) workspace.style.display = "none";
    if (sessionBar) sessionBar.style.display = "none";
    if (managementSection) managementSection.classList.add("hidden");
    return;
  }

  document.body.classList.add("logged-in");
  if (loginCard) loginCard.style.display = "none";
  if (workspace) workspace.style.display = "grid";
  if (sessionBar) sessionBar.style.display = "inline-flex";

  const userLabel = document.getElementById("session-user-label");
  if (userLabel) {
    userLabel.textContent = `${session.user.username} (${session.user.role})`;
  }

  applyRoleExperience(session.user.role);

  document.querySelectorAll(".role-admin-only").forEach((el) => {
    if (isAdmin()) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });

  if (!isAdmin() && editCard) {
    editCard.style.display = "none";
  }

  setActiveSidebarView("dashboard");
}

async function handleUnauthorized(res) {
  if (res.status === 401) {
    clearSession();
    applyRoleUI();
    showFeedback("Tu sesión expiró o se reinició el servidor. Inicia sesión nuevamente.", true);
    return true;
  }
  return false;
}

function updateKPIs(products) {
  const totalRefs = products.length;
  const totalUnits = products.reduce((acc, p) => acc + Number(p.stock_quantity || 0), 0);
  const totalValue = products.reduce(
    (acc, p) => acc + Number(p.stock_quantity || 0) * Number(p.unit_price || 0),
    0
  );
  const lowCount = products.filter((p) => p.stock_status === "LOW_STOCK").length;

  document.getElementById("kpi-refs").textContent = totalRefs;
  document.getElementById("kpi-units").textContent = totalUnits.toLocaleString("es-CO");
  document.getElementById("kpi-value").textContent = `$${totalValue.toLocaleString("es-CO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  document.getElementById("kpi-low").textContent = lowCount;

  const lowCard = document.getElementById("kpi-low-card");
  if (lowCard) {
    if (lowCount > 0) {
      lowCard.classList.add("alert");
    } else {
      lowCard.classList.remove("alert");
    }
  }
}

async function loadCategories() {
  try {
    const res = await fetch(`${API_URL}/categories`, { headers: authHeaders() });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al cargar categorías");

    categoriesCache = json.data;
    const optionsHtml = categoriesCache
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join("");

    const prodCatSelect = document.getElementById("prod-cat");
    const editCatSelect = document.getElementById("edit-cat");
    const filterCatSelect = document.getElementById("filter-category-select");

    if (prodCatSelect) {
      prodCatSelect.innerHTML = `<option value="">Selecciona categoría...</option>${optionsHtml}`;
    }
    if (editCatSelect) editCatSelect.innerHTML = optionsHtml;
    if (filterCatSelect) {
      const prevCat = filterCatSelect.value;
      filterCatSelect.innerHTML = `<option value="">Todas las categorías</option>${optionsHtml}`;
      if (prevCat) filterCatSelect.value = prevCat;
    }
  } catch (err) {
    showFeedback(err.message, true);
  }
}

function populateMovementProductSelect(products) {
  const select = document.getElementById("mov-product-id");
  if (!select) return;
  const previousValue = select.value;

  const options = products
    .map(
      (p) =>
        `<option value="${p.id}">${escapeHtml(p.sku)} — ${escapeHtml(p.product_name)} (${escapeHtml(p.category_name ?? `Cat. ${p.category_id}`)}) · Stock: ${p.stock_quantity}</option>`
    )
    .join("");

  select.innerHTML = `<option value="">Selecciona un producto...</option>${options}`;
  if (previousValue && products.some((p) => String(p.id) === String(previousValue))) {
    select.value = previousValue;
  }
  updateStockPreview();
}

function updateStockPreview() {
  const previewBox = document.getElementById("stock-preview");
  const previewText = document.getElementById("stock-preview-text");
  const submitBtn = document.getElementById("btn-submit-movement");
  if (!previewBox || !previewText || !submitBtn) return;

  const productId = Number(document.getElementById("mov-product-id").value);
  const movType = document.getElementById("mov-type").value;
  const qty = Number(document.getElementById("mov-qty").value);

  const product = allProductsCache.find((p) => p.id === productId);
  if (!product) {
    previewBox.style.display = "none";
    submitBtn.disabled = false;
    return;
  }

  const currentStock = Number(product.stock_quantity);
  previewBox.style.display = "flex";

  if (!qty || qty <= 0 || !Number.isInteger(qty)) {
    previewText.textContent = `Stock actual: ${currentStock} und. Ingresa una cantidad entera positiva.`;
    previewText.style.color = "#cbd5e1";
    submitBtn.disabled = false;
    return;
  }

  let resulting = currentStock;
  if (movType === "IN") resulting = currentStock + qty;
  if (movType === "OUT") resulting = currentStock - qty;
  if (movType === "ADJUSTMENT") resulting = qty;

  if (movType === "OUT" && qty > currentStock) {
    previewText.textContent = `Stock insuficiente: disponible ${currentStock} und, intentas retirar ${qty} und.`;
    previewText.style.color = "#f87171";
    submitBtn.disabled = true;
  } else {
    const alertTag = resulting <= Number(product.reorder_point) ? " (quedará en STOCK BAJO)" : "";
    previewText.textContent = `Stock actual: ${currentStock} → Stock final estimado: ${resulting} und${alertTag}`;
    previewText.style.color = resulting <= Number(product.reorder_point) ? "#fbbf24" : "#4ade80";
    submitBtn.disabled = false;
  }
}

function applyClientProductFilters(rows) {
  let list = [...rows];
  const catVal = document.getElementById("filter-category-select")?.value || "";
  const priceOrder = document.getElementById("filter-price-order")?.value || "default";
  const stockMode = document.getElementById("filter-stock-mode")?.value || "all";

  if (catVal) {
    list = list.filter((p) => String(p.category_id) === String(catVal));
  }

  if (stockMode === "low") {
    list = list.filter((p) => p.stock_status === "LOW_STOCK");
  } else if (stockMode === "high") {
    list = [...list].sort((a, b) => Number(b.stock_quantity || 0) - Number(a.stock_quantity || 0));
  }

  if (priceOrder === "asc") {
    list.sort((a, b) => Number(a.unit_price || 0) - Number(b.unit_price || 0));
  } else if (priceOrder === "desc") {
    list.sort((a, b) => Number(b.unit_price || 0) - Number(a.unit_price || 0));
  }

  return list;
}

function renderProductsTable(rows) {
  const tbody = document.getElementById("products-tbody");
  tbody.innerHTML = "";

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">No se encontraron productos con los filtros actuales.</td></tr>`;
    return;
  }

  const adminMode = isAdmin();

  for (const p of rows) {
    const isLow = p.stock_status === "LOW_STOCK";
    const tr = document.createElement("tr");
    if (isLow) tr.classList.add("row-low");

    const adminButtons = adminMode
      ? `
          <button type="button" class="btn-sm btn-edit" onclick="startEdit(${p.id})">Editar</button>
          <button type="button" class="btn-sm btn-danger" onclick="deactivateProduct(${p.id})">Desactivar</button>
        `
      : "";

    tr.innerHTML = `
      <td>#${p.id}</td>
      <td><code>${escapeHtml(p.sku)}</code></td>
      <td><strong>${escapeHtml(p.product_name)}</strong></td>
      <td>${escapeHtml(p.category_name ?? `Cat. ${p.category_id}`)}</td>
      <td>$${Number(p.unit_price).toFixed(2)}</td>
      <td><strong>${p.stock_quantity}</strong></td>
      <td>${p.reorder_point}</td>
      <td><span class="badge ${isLow ? "badge-low" : "badge-ok"}">${isLow ? "STOCK BAJO" : "ÓPTIMO"}</span></td>
      <td>
        <div class="actions">
          <button type="button" class="btn-sm btn-move" onclick="quickMovement(${p.id})" title="Registrar entrada o salida">± Stock</button>
          ${adminButtons}
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  }
}

async function loadProducts() {
  const query = document.getElementById("search-query").value.trim();
  const onlyLow = document.getElementById("only-low-stock").checked;
  const params = new URLSearchParams({
    query,
    only_low_stock: onlyLow,
  });

  try {
    const res = await fetch(`${API_URL}/products?${params.toString()}`, {
      headers: authHeaders(),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al cargar productos");

    setApiStatus(true);
    if (!query && !onlyLow) {
      allProductsCache = json.data;
      populateMovementProductSelect(allProductsCache);
    } else if (allProductsCache.length === 0) {
      allProductsCache = json.data;
      populateMovementProductSelect(allProductsCache);
    }

    currentProducts = applyClientProductFilters(json.data);
    document.getElementById("prod-count").textContent = currentProducts.length;
    updateKPIs(currentProducts);
    renderProductsTable(currentProducts);
  } catch (err) {
    setApiStatus(false);
    showFeedback(err.message, true);
  }
}

function getMovementBadge(type) {
  if (type === "IN") return `<span class="badge badge-in">ENTRADA</span>`;
  if (type === "OUT") return `<span class="badge badge-out">SALIDA</span>`;
  return `<span class="badge badge-adj">AJUSTE</span>`;
}

async function loadMovements() {
  try {
    const res = await fetch(`${API_URL}/movements?limit=30`, {
      headers: authHeaders(),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al cargar movimientos");

    document.getElementById("mov-count").textContent = json.count;
    const tbody = document.getElementById("movements-tbody");
    tbody.innerHTML = "";

    if (json.data.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Aún no hay movimientos registrados.</td></tr>`;
      return;
    }

    for (const m of json.data) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>#${m.id}</td>
        <td><code>${escapeHtml(m.sku)}</code> — ${escapeHtml(m.product_name)}</td>
        <td>${getMovementBadge(m.movement_type)}</td>
        <td><strong>${m.quantity}</strong></td>
        <td>${m.previous_stock}</td>
        <td><strong>${m.resulting_stock}</strong></td>
        <td>${escapeHtml(m.notes || "-")}</td>
      `;
      tbody.appendChild(tr);
    }
  } catch (err) {
    showFeedback(err.message, true);
  }
}

function renderReplenishmentTable(rows) {
  const tbody = document.getElementById("mgmt-replenishment-body");
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No hay productos en alerta de reposición.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td>${escapeHtml(r.sku)}</td>
      <td>${escapeHtml(r.name)}</td>
      <td>${Number(r.stock_quantity)} / ${Number(r.reorder_point)}</td>
      <td><strong>${Number(r.deficit)}</strong></td>
      <td>${Number(r.suggested_order_qty)}</td>
    </tr>
  `
    )
    .join("");
}

function renderRotationTable(rows) {
  const tbody = document.getElementById("mgmt-rotation-body");
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Sin movimientos registrados.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td>${escapeHtml(r.sku)}</td>
      <td>${escapeHtml(r.product_name)}</td>
      <td>+${Number(r.total_in)}</td>
      <td>-${Number(r.total_out)}</td>
      <td>${Number(r.movements_count)}</td>
    </tr>
  `
    )
    .join("");
}

function renderCapitalTable(rows) {
  const tbody = document.getElementById("mgmt-capital-body");
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Sin categorías activas.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td>${escapeHtml(r.category_name)}</td>
      <td>${Number(r.active_skus)}</td>
      <td>${Number(r.total_units)}</td>
      <td>${Number(r.low_stock_skus)}</td>
      <td><strong>$${Number(r.immobilized_capital || 0).toFixed(2)}</strong></td>
    </tr>
  `
    )
    .join("");
}

async function loadManagementReport() {
  const section = document.getElementById("management-section");
  if (!section) return;

  if (!isAdmin()) {
    section.classList.add("hidden");
    return;
  }

  section.classList.remove("hidden");

  try {
    const res = await fetch(`${API_URL}/reports/management`, {
      headers: authHeaders(),
    });
    if (await handleUnauthorized(res)) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "No se pudo cargar el reporte de gerencia");

    renderReplenishmentTable(data.replenishment_priority || []);
    renderRotationTable(data.rotation_by_product || []);
    renderCapitalTable(data.capital_by_category || []);
  } catch (err) {
    showFeedback(err.message || "No se pudo cargar el reporte de gerencia", true);
  }
}

function quickMovement(id) {
  setActiveSidebarView("movements");
  setMovementDrawerOpen(true);
  const select = document.getElementById("mov-product-id");
  select.value = String(id);
  updateStockPreview();
  const qtyInput = document.getElementById("mov-qty");
  if (qtyInput) qtyInput.focus();
}

function startEdit(id) {
  if (!isAdmin()) return;
  const p = currentProducts.find((item) => item.id === id);
  if (!p) return;

  document.getElementById("edit-id").value = p.id;
  document.getElementById("edit-id-label").textContent = p.id;
  document.getElementById("edit-sku").value = p.sku;
  document.getElementById("edit-name").value = p.product_name;
  document.getElementById("edit-cat").value = p.category_id;
  document.getElementById("edit-price").value = p.unit_price;
  document.getElementById("edit-reorder").value = p.reorder_point;

  const card = document.getElementById("edit-card");
  card.style.display = "block";
  card.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeEdit() {
  document.getElementById("edit-card").style.display = "none";
  document.getElementById("edit-product-form").reset();
}

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = document.getElementById("login-username").value.trim();
  const password = document.getElementById("login-password").value;

  try {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "No se pudo iniciar sesión");

    saveSession({ token: json.token, user: json.user });
    e.target.reset();
    showFeedback(`Bienvenido a FERRETODO, ${json.user.username} (${json.user.role})`);
    await initWorkspace();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

document.getElementById("btn-logout").addEventListener("click", () => {
  clearSession();
  allProductsCache = [];
  currentProducts = [];
  renderReplenishmentTable([]);
  renderRotationTable([]);
  renderCapitalTable([]);
  applyRoleUI();
  showFeedback("Sesión cerrada correctamente.");
});

document.getElementById("btn-cancel-edit").addEventListener("click", closeEdit);

document.getElementById("edit-product-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number(document.getElementById("edit-id").value);
  const body = {
    sku: document.getElementById("edit-sku").value.trim().toUpperCase(),
    name: document.getElementById("edit-name").value.trim(),
    category_id: Number(document.getElementById("edit-cat").value),
    unit_price: Number(document.getElementById("edit-price").value),
    reorder_point: Number(document.getElementById("edit-reorder").value),
  };

  if (!body.sku || !body.name || body.category_id <= 0 || body.unit_price <= 0) {
    showFeedback("Verifica los datos del producto antes de guardar.", true);
    return;
  }

  try {
    const res = await fetch(`${API_URL}/products/${id}`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al actualizar producto");

    showFeedback(json.message);
    closeEdit();
    allProductsCache = [];
    await loadProducts();
    if (isAdmin()) await loadManagementReport();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

document.getElementById("movement-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const productId = Number(document.getElementById("mov-product-id").value);
  const movementType = document.getElementById("mov-type").value;
  const quantity = Number(document.getElementById("mov-qty").value);

  if (!productId || !Number.isInteger(quantity) || quantity <= 0) {
    showFeedback("Selecciona un producto válido y una cantidad entera mayor a 0.", true);
    return;
  }

  const body = {
    product_id: productId,
    movement_type: movementType,
    quantity,
    notes: document.getElementById("mov-notes").value.trim(),
  };

  try {
    const res = await fetch(`${API_URL}/movements`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al registrar movimiento");

    showFeedback(`${json.message}. Nuevo stock: ${json.data.resulting_stock}`);
    document.getElementById("mov-qty").value = "";
    document.getElementById("mov-notes").value = "";
    allProductsCache = [];
    await loadProducts();
    await loadMovements();
    if (isAdmin()) await loadManagementReport();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

document.getElementById("product-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    sku: document.getElementById("prod-sku").value.trim().toUpperCase(),
    name: document.getElementById("prod-name").value.trim(),
    category_id: Number(document.getElementById("prod-cat").value),
    unit_price: Number(document.getElementById("prod-price").value),
    stock_quantity: Number(document.getElementById("prod-stock").value),
    reorder_point: Number(document.getElementById("prod-reorder").value),
  };

  if (!body.sku || !body.name || body.category_id <= 0 || body.unit_price <= 0) {
    showFeedback("Completa correctamente SKU, nombre, categoría y un precio mayor a 0.", true);
    return;
  }

  try {
    const res = await fetch(`${API_URL}/products`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al crear producto");

    showFeedback(`${json.message} (ID #${json.id})`);
    e.target.reset();
    document.getElementById("prod-stock").value = "0";
    document.getElementById("prod-reorder").value = "5";
    setProductDrawerOpen(false);
    allProductsCache = [];
    await loadProducts();
    if (isAdmin()) await loadManagementReport();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

async function deactivateProduct(id) {
  if (!isAdmin()) return;
  if (!confirm(`¿Desactivar el producto #${id}?`)) return;

  try {
    const res = await fetch(`${API_URL}/products/${id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (await handleUnauthorized(res)) return;
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al desactivar producto");

    showFeedback(json.message);
    allProductsCache = [];
    await loadProducts();
    if (isAdmin()) await loadManagementReport();
  } catch (err) {
    showFeedback(err.message, true);
  }
}

document.getElementById("mov-product-id").addEventListener("change", updateStockPreview);
document.getElementById("mov-type").addEventListener("change", updateStockPreview);
document.getElementById("mov-qty").addEventListener("input", updateStockPreview);

document.getElementById("search-query").addEventListener("input", loadProducts);
document.getElementById("only-low-stock").addEventListener("change", loadProducts);
document.getElementById("btn-refresh").addEventListener("click", loadProducts);
document.getElementById("btn-refresh-mov").addEventListener("click", loadMovements);

const refreshMgmtBtn = document.getElementById("btn-refresh-management");
if (refreshMgmtBtn) {
  refreshMgmtBtn.addEventListener("click", loadManagementReport);
}

const togglePwdBtn = document.getElementById("toggle-login-password");
const pwdInput = document.getElementById("login-password");
if (togglePwdBtn && pwdInput) {
  togglePwdBtn.addEventListener("click", () => {
    pwdInput.type = pwdInput.type === "password" ? "text" : "password";
  });
}

document.querySelectorAll(".sidebar-link").forEach((btn) => {
  btn.addEventListener("click", () => {
    const view = btn.getAttribute("data-view");
    setActiveSidebarView(view);
  });
});

const toggleNewProdBtn = document.getElementById("btn-toggle-new-product");
if (toggleNewProdBtn) {
  toggleNewProdBtn.addEventListener("click", () => {
    const drawer = document.getElementById("new-product-drawer");
    const isHidden = drawer ? drawer.classList.contains("hidden") : true;
    setProductDrawerOpen(isHidden);
  });
}

const closeProdDrawerBtn = document.getElementById("btn-close-product-drawer");
if (closeProdDrawerBtn) {
  closeProdDrawerBtn.addEventListener("click", () => setProductDrawerOpen(false));
}

const toggleApplyMovBtn = document.getElementById("btn-toggle-apply-movement");
if (toggleApplyMovBtn) {
  toggleApplyMovBtn.addEventListener("click", () => {
    const drawer = document.getElementById("movement-drawer");
    const isHidden = drawer ? drawer.classList.contains("hidden") : true;
    setMovementDrawerOpen(isHidden);
  });
}

const closeMovDrawerBtn = document.getElementById("btn-close-movement-drawer");
if (closeMovDrawerBtn) {
  closeMovDrawerBtn.addEventListener("click", () => setMovementDrawerOpen(false));
}

document.querySelectorAll(".filter-pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.getAttribute("data-filter-toggle");
    const subpanel = document.getElementById(`filter-panel-${key}`);
    if (!subpanel) return;
    const willOpen = subpanel.classList.contains("hidden");
    subpanel.classList.toggle("hidden", !willOpen);
    btn.classList.toggle("active", willOpen);
  });
});

document.getElementById("filter-category-select")?.addEventListener("change", loadProducts);
document.getElementById("filter-price-order")?.addEventListener("change", loadProducts);
document.getElementById("filter-stock-mode")?.addEventListener("change", (e) => {
  const checkbox = document.getElementById("only-low-stock");
  if (checkbox) {
    checkbox.checked = e.target.value === "low";
  }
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
    if (isAdmin()) {
      await loadManagementReport();
    }
  }
}

initWorkspace();