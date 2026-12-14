from typing import Optional
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from inventory_service import (
    ValidationError,
    authenticate_user,
    create_product,
    get_management_report,
    get_session_user,
    list_categories,
    list_movements,
    register_stock_movement,
    search_products,
    soft_delete_product,
    update_product,
)

app = FastAPI(
    title="Inventory System API",
    description="API REST para gestión de inventario conectada a MySQL.",
    version="1.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Esquemas de entrada ---

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    password: str = Field(..., min_length=1)


class ProductCreate(BaseModel):
    sku: str = Field(..., min_length=1, max_length=30)
    name: str = Field(..., min_length=1, max_length=150)
    category_id: int = Field(..., gt=0)
    unit_price: float | str = Field(..., ge=0)
    stock_quantity: int = Field(default=0, ge=0)
    reorder_point: int = Field(default=5, ge=0)


class ProductUpdate(BaseModel):
    sku: str = Field(..., min_length=1, max_length=30)
    name: str = Field(..., min_length=1, max_length=150)
    category_id: int = Field(..., gt=0)
    unit_price: float | str = Field(..., ge=0)
    reorder_point: int = Field(default=5, ge=0)


class MovementCreate(BaseModel):
    product_id: int = Field(..., gt=0)
    movement_type: str = Field(..., description="IN, OUT o ADJUSTMENT")
    quantity: int = Field(..., gt=0)
    notes: Optional[str] = ""


# --- Dependencias de autenticación y roles ---

def get_current_user(authorization: Optional[str] = Header(default=None)):
    if not authorization:
        raise HTTPException(status_code=401, detail="Debes iniciar sesión para usar este recurso.")

    token = authorization.replace("Bearer ", "", 1).strip() if authorization.startswith("Bearer ") else authorization.strip()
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


# --- Rutas ---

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


@app.get("/categories")
def get_categories(_user: dict = Depends(require_roles("ADMIN", "OPERATOR"))):
    try:
        items = list_categories()
        return {"count": len(items), "data": items}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/products")
def list_products(
    query: str = Query(default="", description="Buscar por nombre o SKU"),
    only_low_stock: bool = Query(default=False, description="Filtrar solo stock bajo"),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    try:
        items = search_products(query=query, only_low_stock=only_low_stock)
        return {"count": len(items), "data": items}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/products", status_code=201)
def add_product(
    payload: ProductCreate,
    _user: dict = Depends(require_roles("ADMIN")),
):
    try:
        new_id = create_product(
            sku=payload.sku,
            name=payload.name,
            category_id=payload.category_id,
            unit_price=payload.unit_price,
            stock_quantity=payload.stock_quantity,
            reorder_point=payload.reorder_point,
        )
        return {"message": "Producto creado correctamente", "id": new_id}
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.put("/products/{product_id}")
def edit_product(
    product_id: int,
    payload: ProductUpdate,
    _user: dict = Depends(require_roles("ADMIN")),
):
    try:
        update_product(
            product_id=product_id,
            sku=payload.sku,
            name=payload.name,
            category_id=payload.category_id,
            unit_price=payload.unit_price,
            reorder_point=payload.reorder_point,
        )
        return {"message": "Producto actualizado correctamente", "id": product_id}
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.delete("/products/{product_id}")
def delete_product(
    product_id: int,
    _user: dict = Depends(require_roles("ADMIN")),
):
    try:
        deleted = soft_delete_product(product_id=product_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Producto no encontrado o ya inactivo.")
        return {"message": "Producto desactivado correctamente", "id": product_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/movements", status_code=201)
def create_movement(
    payload: MovementCreate,
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    try:
        result = register_stock_movement(
            product_id=payload.product_id,
            movement_type=payload.movement_type,
            quantity=payload.quantity,
            notes=payload.notes or "",
        )
        return {"message": "Movimiento registrado correctamente", "data": result}
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/movements")
def get_movements(
    limit: int = Query(default=30, ge=1, le=200),
    _user: dict = Depends(require_roles("ADMIN", "OPERATOR")),
):
    try:
        rows = list_movements(limit=limit)
        return {"count": len(rows), "data": rows}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/reports/management")
def management_report(_user: dict = Depends(require_roles("ADMIN"))):
    try:
        return get_management_report()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))