from typing import Optional
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from fastapi.middleware.cors import CORSMiddleware


from inventory_service import (
    ValidationError,
    create_product,
    register_stock_movement,
    search_products,
    soft_delete_product,
    update_product,
    list_movements,
)
app = FastAPI(
    title="Inventory System API",
    description="API REST para gestión de inventario conectada a MySQL.",
    version="1.0.0",   
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Esquemas de entrada (qué datos debe enviar quien llame a la API) ---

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
    reorder_point: int = Field(..., ge=0)


class MovementCreate(BaseModel):
    product_id: int = Field(..., gt=0)
    movement_type: str = Field(..., description="IN, OUT o ADJUSTMENT")
    quantity: int = Field(..., gt=0)
    notes: Optional[str] = ""


# --- Rutas (Endpoints) ---

@app.get("/")
def root():
    return {"status": "ok", "message": "Inventory System API funcionando"}


@app.get("/products")
def list_products(
    query: str = Query(default="", description="Buscar por nombre o SKU"),
    only_low_stock: bool = Query(default=False, description="Filtrar solo stock bajo"),
):
    try:
        items = search_products(query=query, only_low_stock=only_low_stock)
        return {"count": len(items), "data": items}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/products", status_code=201)
def add_product(payload: ProductCreate):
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
def edit_product(product_id: int, payload: ProductUpdate):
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
def delete_product(product_id: int):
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
def create_movement(payload: MovementCreate):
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
def get_movements(limit: int = Query(default=30, ge=1, le=200)):
    try:
        rows = list_movements(limit=limit)
        return {"count": len(rows), "data": rows}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))