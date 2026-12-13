const API_URL = "http://127.0.0.1:8000";
let currentProducts = [];
let feedbackTimer = null;

function showFeedback(msg, isError = false) {
  const el = document.getElementById("feedback");
  el.textContent = msg;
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
  if (online) {
    dot.classList.remove("offline");
    label.textContent = "API conectada (127.0.0.1:8000)";
  } else {
    dot.classList.add("offline");
    label.textContent = "Sin conexión con FastAPI";
  }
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
  if (lowCount > 0) {
    lowCard.classList.add("alert");
  } else {
    lowCard.classList.remove("alert");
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
    const res = await fetch(`${API_URL}/products?${params.toString()}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al cargar productos");

    setApiStatus(true);
    currentProducts = json.data;
    document.getElementById("prod-count").textContent = json.count;
    updateKPIs(currentProducts);

    const tbody = document.getElementById("products-tbody");
    tbody.innerHTML = "";

    if (currentProducts.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-state">No se encontraron productos con los filtros actuales.</td></tr>`;
      return;
    }

    for (const p of currentProducts) {
      const isLow = p.stock_status === "LOW_STOCK";
      const tr = document.createElement("tr");
      if (isLow) tr.classList.add("row-low");

      tr.innerHTML = `
        <td>#${p.id}</td>
        <td><code>${p.sku}</code></td>
        <td><strong>${p.product_name}</strong></td>
        <td>${p.category_name ?? `Cat. ${p.category_id}`}</td>
        <td>$${Number(p.unit_price).toFixed(2)}</td>
        <td><strong>${p.stock_quantity}</strong></td>
        <td>${p.reorder_point}</td>
        <td><span class="badge ${isLow ? "badge-low" : "badge-ok"}">${isLow ? "STOCK BAJO" : "ÓPTIMO"}</span></td>
        <td>
          <div class="actions">
            <button type="button" class="btn-sm btn-move" onclick="quickMovement(${p.id})" title="Registrar entrada o salida">± Stock</button>
            <button type="button" class="btn-sm btn-edit" onclick="startEdit(${p.id})">Editar</button>
            <button type="button" class="btn-sm btn-danger" onclick="deactivateProduct(${p.id})">Desactivar</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }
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
    const res = await fetch(`${API_URL}/movements?limit=30`);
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
        <td><code>${m.sku}</code> — ${m.product_name}</td>
        <td>${getMovementBadge(m.movement_type)}</td>
        <td><strong>${m.quantity}</strong></td>
        <td>${m.previous_stock}</td>
        <td><strong>${m.resulting_stock}</strong></td>
        <td>${m.notes || "-"}</td>
      `;
      tbody.appendChild(tr);
    }
  } catch (err) {
    showFeedback(err.message, true);
  }
}

function quickMovement(id) {
  const input = document.getElementById("mov-product-id");
  input.value = id;
  document.getElementById("mov-qty").focus();
  input.scrollIntoView({ behavior: "smooth", block: "center" });
}

function startEdit(id) {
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

document.getElementById("btn-cancel-edit").addEventListener("click", closeEdit);

document.getElementById("edit-product-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number(document.getElementById("edit-id").value);
  const body = {
    sku: document.getElementById("edit-sku").value.trim(),
    name: document.getElementById("edit-name").value.trim(),
    category_id: Number(document.getElementById("edit-cat").value),
    unit_price: Number(document.getElementById("edit-price").value),
    reorder_point: Number(document.getElementById("edit-reorder").value),
  };

  try {
    const res = await fetch(`${API_URL}/products/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al actualizar producto");

    showFeedback(json.message);
    closeEdit();
    loadProducts();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

document.getElementById("movement-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    product_id: Number(document.getElementById("mov-product-id").value),
    movement_type: document.getElementById("mov-type").value,
    quantity: Number(document.getElementById("mov-qty").value),
    notes: document.getElementById("mov-notes").value.trim(),
  };

  try {
    const res = await fetch(`${API_URL}/movements`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al registrar movimiento");

    showFeedback(`${json.message}. Nuevo stock: ${json.data.resulting_stock}`);
    document.getElementById("mov-qty").value = "";
    document.getElementById("mov-notes").value = "";
    loadProducts();
    loadMovements();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

document.getElementById("product-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    sku: document.getElementById("prod-sku").value.trim(),
    name: document.getElementById("prod-name").value.trim(),
    category_id: Number(document.getElementById("prod-cat").value),
    unit_price: Number(document.getElementById("prod-price").value),
    stock_quantity: Number(document.getElementById("prod-stock").value),
    reorder_point: Number(document.getElementById("prod-reorder").value),
  };

  try {
    const res = await fetch(`${API_URL}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al crear producto");

    showFeedback(`${json.message} (ID #${json.id})`);
    e.target.reset();
    document.getElementById("prod-stock").value = "0";
    document.getElementById("prod-reorder").value = "5";
    loadProducts();
  } catch (err) {
    showFeedback(err.message, true);
  }
});

async function deactivateProduct(id) {
  if (!confirm(`¿Desactivar el producto #${id}?`)) return;

  try {
    const res = await fetch(`${API_URL}/products/${id}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok) throw new Error(json.detail || "Error al desactivar producto");

    showFeedback(json.message);
    loadProducts();
  } catch (err) {
    showFeedback(err.message, true);
  }
}

document.getElementById("search-query").addEventListener("input", loadProducts);
document.getElementById("only-low-stock").addEventListener("change", loadProducts);
document.getElementById("btn-refresh").addEventListener("click", loadProducts);
document.getElementById("btn-refresh-mov").addEventListener("click", loadMovements);

loadProducts();
loadMovements();