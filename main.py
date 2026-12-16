from datetime import date
import os
from typing import Optional
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from inventory_service import (
    ValidationError,
    authenticate_user,
    create_product,
    create_purchase_order,
    create_supplier,
    create_user,
    get_management_report,
    get_purchase_order_detail,
    get_session_user,
    list_audit_logs,
    list_categories,
    list_movements,
    list_purchase_orders,
    list_suppliers,
    list_users,
    receive_purchase_order,
    register_stock_movement,
    revoke_session_token,
    search_products,
    soft_delete_product,
    update_product,
    update_purchase_order_status,
    update_supplier,
    update_user,
)

app = FastAPI(
    title="Inventory System API",
    description="API REST para gestión de inventario conectada a MySQL.",
    version="1.4.0",
)

_raw_origins = os.getenv(
    "CORS_ORIGINS",
    "http://127.0.0.1:5500,http://localhost:5500",
)
_allowed_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    password: str = Field(..., min_length=1)


class UserCreatePayload(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    full_name: Optional[str] = Field(default=None, max_length=120)
    password: str = Field(..., min_length=4, max_length=128)
    role: str = Field(default="OPERATOR", description="ADMIN o OPERATOR")
    is_active: bool = True


class UserUpdatePayload(BaseModel):
    full_name: Optional[str] = Field(default=None, max_length=120)
    password: Optional[str] = Field(default=None, max_length=128)
    role: Optional[str] = Field(default=None, description="ADMIN o OPERATOR")
    is_active: Optional[bool] = None


class ProductBase(BaseModel):
    sku: str = Field(..., min_length=1, max_length=30)
    name: str = Field(..., min_length=1, max_length=150)
    category_id: int = Field(..., gt=0)
    unit_price: float | str = Field(..., ge=0)
    reorder_point: int = Field(default=5, ge=0)


class ProductCreate(ProductBase):
    stock_quantity: int = Field(default=0, ge=0)


class ProductUpdate(ProductBase):
    pass


class MovementCreate(BaseModel):
    product_id: int = Field(..., gt=0)
    movement_type: str = Field(..., description="IN, OUT o ADJUSTMENT")
    quantity: int = Field(..., gt=0)
    notes: Optional[str] = ""


class SupplierPayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=150)
    tax_id: Optional[str] = Field(default=None, max_length=40)
    contact_name: Optional[str] = Field(default=None, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=40)
    email: Optional[str] = Field(default=None, max_length=120)
    address: Optional[str] = Field(default=None, max_length=200)
    product_line: Optional[str] = Field(default=None, max_length=150)
    payment_terms: Optional[str] = Field(default=None, max_length=100)
    is_active: bool = True


class PurchaseOrderItemInput(BaseModel):
    product_id: int = Field(..., gt=0)
    quantity: int = Field(..., gt=0)
    unit_cost: Optional[float | str] = None


class PurchaseOrderCreate(BaseModel):
    supplier_id: int = Field(..., gt=0)
    expected_date: Optional[str] = None
    notes: Optional[str] = None
    auto_low_stock: bool = False
    items: Optional[list[PurchaseOrderItemInput]] = None

    @field_validator("expected_date")
    @classmethod
    def _validate_date(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        date.fromisoformat(v.strip())
        return v.strip()


class PurchaseOrderStatusUpdate(BaseModel):
    status: str = Field(..., description="PENDIENTE, ENVIADA o CANCELADA")


class PurchaseOrderReceiptItem(BaseModel):
    item_id: int = Field(..., gt=0)
    quantity: int = Field(..., ge=0)


class PurchaseOrderReceiveRequest(BaseModel):
    items: list[PurchaseOrderReceiptItem] = Field(..., min_length=1)


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    token = (
        authorization.replace("Bearer ", "", 1).strip()
        if authorization.startswith("Bearer ")
        else authorization.strip()
    )
    return token or None


def get_current_user(authorization: Optional[str] = Header(default=None)):
    token = _extract_bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Debes iniciar sesión para usar este recurso.")

    user = get_session_user(token)
    if not user:
        raise HTTPException(status_code=401, detail="Sesión inválida o expirada.")
    return user


def require_roles(*allowed_roles: str):
    def _checker(current_user: dict = Depends(get_current_user)):
        if current_user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=403,
                detail=f"Acceso denegado para el rol {current_user['role']}.",
            )
        return current_user
    return _checker


def _run_service(fn):
    try:
        return fn()
    except HTTPException:
        raise
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Error interno del servidor.")


@app.get("/")
def root():
    return {"status": "ok", "message": "Inventory System API funcionando"}


@app.post("/auth/login")
def login(payload: LoginRequest):
    session = authenticate_user(payload.username, payload.password)
    if not session:
        raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos.")
    return {
        "message": "Inicio de sesión exitoso",
        "token": session["token"],
        "user": session["user"],
    }


@app.post("/auth/logout")
def logout(authorization: Optional[str] = Header(default=None)):
    token = _extract_bearer_token(authorization)
    revoke_session_token(token or "")
    return {"message": "Sesión cerrada"}


@app.get("/users")
def get_users(
    search: Optional[str] = Query(default=None),
    role: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    _user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        rows = list_users(search=search, role=role, status=status)
        return {"count": len(rows), "data": rows}
    return _run_service(_op)


@app.post("/users", status_code=201)
def add_user(
    payload: UserCreatePayload,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        created = create_user(
            username=payload.username,
            password=payload.password,
            role=payload.role,
            full_name=payload.full_name,
            is_active=payload.is_active,
            actor=current_user,
        )
        return {"message": "Usuario creado correctamente", "data": created}
    return _run_service(_op)


@app.put("/users/{user_id}")
def edit_user(
    user_id: int,
    payload: UserUpdatePayload,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        updated = update_user(
            user_id=user_id,
            full_name=payload.full_name,
            role=payload.role,
            is_active=payload.is_active,
            password=payload.password,
            actor=current_user,
        )
        return {"message": "Usuario actualizado correctamente", "data": updated}
    return _run_service(_op)


@app.get("/audit-logs")
def get_audit_logs(
    search: Optional[str] = Query(default=None),
    action: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    _user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        rows = list_audit_logs(search=search, action=action, limit=limit)
        return {"count": len(rows), "data": rows}
    return _run_service(_op)


@app.get("/categories")
def get_categories(_user: dict = Depends(require_roles("ADMIN", "OPERATOR"))):
    def _op():
        items = list_categories()
        return {"count": len(items), "data": items}
    return _run_service(_op)


@app.get("/products")
def list_products(
    query: str = Query(default="", description="Buscar por nombre o SKU"),
    only_low_stock: bool = Query(default=False, description="Filtrar solo stock bajo"),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        items = search_products(query=query, only_low_stock=only_low_stock)
        return {"count": len(items), "data": items}
    return _run_service(_op)


@app.post("/products", status_code=201)
def add_product(
    payload: ProductCreate,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        new_id = create_product(
            sku=payload.sku,
            name=payload.name,
            category_id=payload.category_id,
            unit_price=payload.unit_price,
            stock_quantity=payload.stock_quantity,
            reorder_point=payload.reorder_point,
            actor=current_user,
        )
        return {"message": "Producto creado correctamente", "id": new_id}
    return _run_service(_op)


@app.put("/products/{product_id}")
def edit_product(
    product_id: int,
    payload: ProductUpdate,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        update_product(
            product_id=product_id,
            sku=payload.sku,
            name=payload.name,
            category_id=payload.category_id,
            unit_price=payload.unit_price,
            reorder_point=payload.reorder_point,
            actor=current_user,
        )
        return {"message": "Producto actualizado correctamente", "id": product_id}
    return _run_service(_op)


@app.delete("/products/{product_id}")
def delete_product(
    product_id: int,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        deleted = soft_delete_product(product_id=product_id, actor=current_user)
        if not deleted:
            raise HTTPException(status_code=404, detail="Producto no encontrado o ya inactivo.")
        return {"message": "Producto desactivado correctamente", "id": product_id}
    return _run_service(_op)


@app.post("/movements", status_code=201)
def create_movement(
    payload: MovementCreate,
    current_user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        result = register_stock_movement(
            product_id=payload.product_id,
            movement_type=payload.movement_type,
            quantity=payload.quantity,
            notes=payload.notes or "",
            actor=current_user,
        )
        return {"message": "Movimiento registrado correctamente", "data": result}
    return _run_service(_op)


@app.get("/movements")
def get_movements(
    limit: int = Query(default=30, ge=1, le=200),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        rows = list_movements(limit=limit)
        return {"count": len(rows), "data": rows}
    return _run_service(_op)


@app.get("/suppliers")
def get_suppliers(
    query: str = Query(default=""),
    include_inactive: bool = Query(default=False),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        rows = list_suppliers(query=query, include_inactive=include_inactive)
        return {"count": len(rows), "data": rows}
    return _run_service(_op)


@app.post("/suppliers", status_code=201)
def add_supplier(
    payload: SupplierPayload,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        new_id = create_supplier(**payload.model_dump(), actor=current_user)
        return {"message": "Proveedor creado correctamente", "id": new_id}
    return _run_service(_op)


@app.put("/suppliers/{supplier_id}")
def edit_supplier(
    supplier_id: int,
    payload: SupplierPayload,
    current_user: dict = Depends(require_roles("ADMIN")),
):
    def _op():
        update_supplier(supplier_id=supplier_id, **payload.model_dump(), actor=current_user)
        return {"message": "Proveedor actualizado correctamente", "id": supplier_id}
    return _run_service(_op)


@app.get("/purchase-orders")
def get_purchase_orders(
    status: Optional[str] = Query(default=None),
    supplier_id: Optional[int] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        rows = list_purchase_orders(status=status, supplier_id=supplier_id, limit=limit)
        return {"count": len(rows), "data": rows}
    return _run_service(_op)


@app.get("/purchase-orders/{order_id}")
def get_purchase_order(
    order_id: int,
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        detail = get_purchase_order_detail(order_id=order_id)
        return {"data": detail}
    return _run_service(_op)


@app.post("/purchase-orders", status_code=201)
def add_purchase_order(
    payload: PurchaseOrderCreate,
    current_user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        items_dict = [item.model_dump() for item in payload.items] if payload.items else None
        created = create_purchase_order(
            supplier_id=payload.supplier_id,
            items=items_dict,
            expected_date=payload.expected_date,
            notes=payload.notes,
            created_by=current_user.get("username"),
            auto_low_stock=payload.auto_low_stock,
            actor=current_user,
        )
        return {"message": "Orden de compra creada correctamente", "data": created}
    return _run_service(_op)


@app.patch("/purchase-orders/{order_id}/status")
def patch_purchase_order_status(
    order_id: int,
    payload: PurchaseOrderStatusUpdate,
    current_user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        updated = update_purchase_order_status(
            order_id=order_id,
            new_status=payload.status,
            actor=current_user,
        )
        return {"message": "Estado de orden actualizado", "data": updated}
    return _run_service(_op)


@app.post("/purchase-orders/{order_id}/receive")
def receive_order_merchandise(
    order_id: int,
    payload: PurchaseOrderReceiveRequest,
    current_user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    def _op():
        result = receive_purchase_order(
            order_id=order_id,
            receipts=[item.model_dump() for item in payload.items],
            actor=current_user,
        )
        return {"message": "Recepción registrada e inventario actualizado", "data": result}
    return _run_service(_op)


@app.get("/reports/management")
def management_report(_user: dict = Depends(require_roles("ADMIN"))):
    return _run_service(get_management_report)