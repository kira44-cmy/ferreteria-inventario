from inventory_service import (
    ValidationError,
    register_stock_movement,
    search_products,
)


def print_rows(title: str, rows: list[dict]):
    print(f"\n=== {title} ({len(rows)}) ===")
    for r in rows:
        alert = " [ALERTA STOCK BAJO]" if r["stock_status"] == "LOW_STOCK" else ""
        print(
            f"ID:{r['id']} | SKU:{r['sku']} | {r['product_name']} | "
            f"Cat:{r['category_name']} | Stock:{r['stock_quantity']}/{r['reorder_point']} | "
            f"${r['unit_price']} | {r['stock_status']}{alert}"
        )


if __name__ == "__main__":
    all_items = search_products()
    print_rows("Inventario completo", all_items)

    low_stock_items = search_products(only_low_stock=True)
    print_rows("Productos con stock bajo", low_stock_items)

    matches = search_products(query="Matcha")
    print_rows("Búsqueda 'Matcha'", matches)

    try:
        res_in = register_stock_movement(product_id=5, movement_type="IN", quantity=10, notes="Restock prueba")
        print("\nMovimiento IN exitoso:", res_in)

        register_stock_movement(product_id=5, movement_type="OUT", quantity=9999, notes="Salida excesiva")
    except ValidationError as e:
        print("\nValidación capturada correctamente:", e)