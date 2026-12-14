from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import secrets
from typing import Optional
import mysql.connector
from mysql.connector import Error


DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "",
    "database": "inventory_system_db",
}


class ValidationError(Exception):
    """Error de validación en los datos ingresados desde el formulario o llamada."""


def get_connection():
    return mysql.connector.connect(**DB_CONFIG)


def validate_product_payload(sku: str, name: str, category_id: int, unit_price, stock_quantity: int, reorder_point: int):
    sku_clean = (sku or "").strip().upper()
    name_clean = (name or "").strip()

    if not sku_clean or len(sku_clean) > 30:
        raise ValidationError("El SKU es obligatorio y debe tener máximo 30 caracteres.")
    if not name_clean or len(name_clean) > 150:
        raise ValidationError("El nombre del producto es obligatorio y debe tener máximo 150 caracteres.")
    if not isinstance(category_id, int) or category_id <= 0:
        raise ValidationError("Debes seleccionar una categoría válida.")

    try:
        price_dec = Decimal(str(unit_price)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise ValidationError("El precio unitario debe ser un número válido.")

    if price_dec < Decimal("0.00"):
        raise ValidationError("El precio unitario no puede ser negativo.")

    if not isinstance(stock_quantity, int) or stock_quantity < 0:
        raise ValidationError("El stock inicial debe ser un entero mayor o igual a 0.")

    if not isinstance(reorder_point, int) or reorder_point < 0:
        raise ValidationError("El punto de reorden debe ser un entero mayor o igual a 0.")

    return sku_clean, name_clean, category_id, price_dec, stock_quantity, reorder_point


def create_product(sku: str, name: str, category_id: int, unit_price, stock_quantity: int = 0, reorder_point: int = 5):
    sku_clean, name_clean, cat_id, price_dec, stock_qty, reorder_pt = validate_product_payload(
        sku, name, category_id, unit_price, stock_quantity, reorder_point
    )

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT id FROM `categories` WHERE `id` = %s AND `is_active` = 1", (cat_id,))
        if not cursor.fetchone():
            raise ValidationError("La categoría indicada no existe o está inactiva.")

        cursor.execute(
            """
            INSERT INTO `products` (`category_id`, `sku`, `name`, `unit_price`, `stock_quantity`, `reorder_point`)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (cat_id, sku_clean, name_clean, price_dec, stock_qty, reorder_pt),
        )
        new_id = cursor.lastrowid

        if stock_qty > 0:
            cursor.execute(
                """
                INSERT INTO `inventory_movements`
                    (`product_id`, `movement_type`, `quantity`, `previous_stock`, `resulting_stock`, `notes`)
                VALUES (%s, 'IN', %s, 0, %s, 'Initial stock on product creation')
                """,
                (new_id, stock_qty, stock_qty),
            )

        conn.commit()
        return new_id
    except Error as err:
        conn.rollback()
        if err.errno == 1062:
            raise ValidationError(f"Ya existe un producto registrado con el SKU '{sku_clean}'.")
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def search_products(query: str = "", only_low_stock: bool = False):
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        sql = """
            SELECT
                p.id,
                p.sku,
                p.name AS product_name,
                p.category_id,
                c.name AS category_name,
                p.stock_quantity,
                p.reorder_point,
                p.unit_price,
                CASE
                    WHEN p.stock_quantity <= p.reorder_point THEN 'LOW_STOCK'
                    ELSE 'OK'
                END AS stock_status
            FROM `products` p
            INNER JOIN `categories` c ON p.category_id = c.id
            WHERE p.is_active = 1
        """
        params = []

        if query and query.strip():
            like_pattern = f"%{query.strip()}%"
            sql += " AND (p.name LIKE %s OR p.sku LIKE %s)"
            params.extend([like_pattern, like_pattern])

        if only_low_stock:
            sql += " AND p.stock_quantity <= p.reorder_point"

        sql += " ORDER BY p.id ASC"
        cursor.execute(sql, tuple(params))
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


def update_product(product_id: int, sku: str, name: str, category_id: int, unit_price, reorder_point: int):
    if not isinstance(product_id, int) or product_id <= 0:
        raise ValidationError("ID de producto inválido.")

    sku_clean, name_clean, cat_id, price_dec, _, reorder_pt = validate_product_payload(
        sku, name, category_id, unit_price, 0, reorder_point
    )

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT id FROM `categories` WHERE `id` = %s AND `is_active` = 1", (cat_id,))
        if not cursor.fetchone():
            raise ValidationError("La categoría indicada no existe o está inactiva.")

        cursor.execute(
            """
            UPDATE `products`
            SET `category_id` = %s,
                `sku` = %s,
                `name` = %s,
                `unit_price` = %s,
                `reorder_point` = %s
            WHERE `id` = %s AND `is_active` = 1
            """,
            (cat_id, sku_clean, name_clean, price_dec, reorder_pt, product_id),
        )
        if cursor.rowcount == 0:
            raise ValidationError("Producto no encontrado o inactivo.")

        conn.commit()
        return True
    except Error as err:
        conn.rollback()
        if err.errno == 1062:
            raise ValidationError(f"El SKU '{sku_clean}' ya está asignado a otro producto.")
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def soft_delete_product(product_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "UPDATE `products` SET `is_active` = 0 WHERE `id` = %s AND `is_active` = 1",
            (product_id,),
        )
        conn.commit()
        return cursor.rowcount > 0
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def register_stock_movement(product_id: int, movement_type: str, quantity: int, notes: str = ""):
    movement_type = (movement_type or "").strip().upper()
    if movement_type not in ("IN", "OUT", "ADJUSTMENT"):
        raise ValidationError("El tipo de movimiento debe ser IN, OUT o ADJUSTMENT.")
    if not isinstance(quantity, int) or quantity <= 0:
        raise ValidationError("La cantidad debe ser un número entero mayor a 0.")

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT id, name, stock_quantity, reorder_point
            FROM `products`
            WHERE `id` = %s AND `is_active` = 1
            FOR UPDATE
            """,
            (product_id,),
        )
        product = cursor.fetchone()
        if not product:
            raise ValidationError("Producto no encontrado o inactivo.")

        prev_stock = int(product["stock_quantity"])

        if movement_type == "IN":
            new_stock = prev_stock + quantity
        elif movement_type == "OUT":
            if quantity > prev_stock:
                raise ValidationError(
                    f"Stock insuficiente para '{product['name']}'. Disponible: {prev_stock}, solicitado: {quantity}."
                )
            new_stock = prev_stock - quantity
        else:
            new_stock = quantity

        cursor.execute(
            "UPDATE `products` SET `stock_quantity` = %s WHERE `id` = %s",
            (new_stock, product_id),
        )

        cursor.execute(
            """
            INSERT INTO `inventory_movements`
                (`product_id`, `movement_type`, `quantity`, `previous_stock`, `resulting_stock`, `notes`)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (product_id, movement_type, quantity, prev_stock, new_stock, (notes or "").strip() or None),
        )

        conn.commit()
        is_low_stock = new_stock <= int(product["reorder_point"])
        return {
            "product_id": product_id,
            "previous_stock": prev_stock,
            "resulting_stock": new_stock,
            "stock_status": "LOW_STOCK" if is_low_stock else "OK",
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()

def list_movements(limit: int = 30):
    safe_limit = max(1, min(int(limit), 200))
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT
                m.`id`,
                m.`product_id`,
                p.`sku`,
                p.`name` AS `product_name`,
                m.`movement_type`,
                m.`quantity`,
                m.`previous_stock`,
                m.`resulting_stock`,
                m.`notes`
            FROM `inventory_movements` AS m
            INNER JOIN `products` AS p ON p.`id` = m.`product_id`
            ORDER BY m.`id` DESC
            LIMIT %s
            """,
            (safe_limit,),
        )
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


_ACTIVE_SESSIONS: dict[str, dict] = {}

def hash_password(password: str, salt_hex: Optional[str] = None) -> str:
    salt = salt_hex or secrets.token_hex(8)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()
    return f"{salt}${digest}"


def verify_password(plain_password: str, stored_hash: str) -> bool:
    if not plain_password or not stored_hash or "$" not in stored_hash:
        return False
    salt, expected_digest = stored_hash.split("$", 1)
    computed_digest = hashlib.pbkdf2_hmac(
        "sha256",
        plain_password.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()
    return hmac.compare_digest(computed_digest, expected_digest)


def authenticate_user(username: str, password: str) -> Optional[dict]:
    clean_user = (username or "").strip()
    if not clean_user or not password:
        return None

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT `id`, `username`, `password_hash`, `role`, `is_active`
            FROM `users`
            WHERE `username` = %s
            LIMIT 1
            """,
            (clean_user,),
        )
        user = cursor.fetchone()
        if not user or not user.get("is_active"):
            return None
        if not verify_password(password, user.get("password_hash", "")):
            return None

        token = secrets.token_urlsafe(32)
        session_user = {
            "id": user["id"],
            "username": user["username"],
            "role": user["role"],
        }
        _ACTIVE_SESSIONS[token] = session_user
        return {"token": token, "user": session_user}
    finally:
        cursor.close()
        conn.close()


def get_session_user(token: str) -> Optional[dict]:
    if not token:
        return None
    return _ACTIVE_SESSIONS.get(token)


def list_categories():
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT `id`, `name`, `description`
            FROM `categories`
            WHERE `is_active` = 1
            ORDER BY `name` ASC
            """
        )
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()

def get_management_report():
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT
                p.`id`,
                p.`sku`,
                p.`name`,
                c.`name` AS `category_name`,
                p.`unit_price`,
                p.`stock_quantity`,
                p.`reorder_point`,
                GREATEST(p.`reorder_point` - p.`stock_quantity`, 0) AS `deficit`,
                CASE
                    WHEN p.`stock_quantity` <= p.`reorder_point` THEN 'LOW_STOCK'
                    ELSE 'OK'
                END AS `stock_status`,
                (p.`stock_quantity` * p.`unit_price`) AS `capital_value`
            FROM `products` AS p
            INNER JOIN `categories` AS c ON c.`id` = p.`category_id`
            WHERE p.`is_active` = 1
            ORDER BY `deficit` DESC, p.`stock_quantity` ASC, p.`name` ASC
            """
        )
        products = cursor.fetchall()

        cursor.execute(
            """
            SELECT
                p.`id` AS `product_id`,
                p.`sku`,
                p.`name` AS `product_name`,
                c.`name` AS `category_name`,
                COALESCE(SUM(CASE WHEN m.`movement_type` = 'IN' THEN m.`quantity` ELSE 0 END), 0) AS `total_in`,
                COALESCE(SUM(CASE WHEN m.`movement_type` = 'OUT' THEN m.`quantity` ELSE 0 END), 0) AS `total_out`,
                COALESCE(SUM(CASE WHEN m.`movement_type` = 'ADJUSTMENT' THEN m.`quantity` ELSE 0 END), 0) AS `total_adjustment`,
                COUNT(m.`id`) AS `movements_count`
            FROM `products` AS p
            INNER JOIN `categories` AS c ON c.`id` = p.`category_id`
            LEFT JOIN `inventory_movements` AS m ON m.`product_id` = p.`id`
            WHERE p.`is_active` = 1
            GROUP BY p.`id`, p.`sku`, p.`name`, c.`name`
            ORDER BY `total_out` DESC, `movements_count` DESC, p.`name` ASC
            """
        )
        rotation = cursor.fetchall()

        cursor.execute(
            """
            SELECT
                c.`id` AS `category_id`,
                c.`name` AS `category_name`,
                COUNT(p.`id`) AS `active_skus`,
                COALESCE(SUM(p.`stock_quantity`), 0) AS `total_units`,
                COALESCE(SUM(p.`stock_quantity` * p.`unit_price`), 0) AS `immobilized_capital`,
                COALESCE(SUM(CASE WHEN p.`stock_quantity` <= p.`reorder_point` THEN 1 ELSE 0 END), 0) AS `low_stock_skus`
            FROM `categories` AS c
            LEFT JOIN `products` AS p
                ON p.`category_id` = c.`id` AND p.`is_active` = 1
            WHERE c.`is_active` = 1
            GROUP BY c.`id`, c.`name`
            ORDER BY `immobilized_capital` DESC, c.`name` ASC
            """
        )
        categories_summary = cursor.fetchall()

        replenishment_queue = []
        for row in products:
            if row.get("stock_status") == "LOW_STOCK":
                deficit = int(row.get("deficit") or 0)
                reorder_point = int(row.get("reorder_point") or 0)
                suggested_order_qty = (deficit + reorder_point) if deficit > 0 else max(reorder_point, 1)
                replenishment_queue.append({
                    **row,
                    "deficit": deficit,
                    "reorder_point": reorder_point,
                    "suggested_order_qty": suggested_order_qty,
                })

        total_capital = sum(
            (Decimal(str(row.get("capital_value") or "0.00")) for row in products),
            Decimal("0.00"),
        )
        total_out_units = sum((int(row.get("total_out") or 0) for row in rotation), 0)

        return {
            "summary": {
                "active_products": len(products),
                "low_stock_count": len(replenishment_queue),
                "total_out_units": total_out_units,
                "total_immobilized_capital": str(total_capital),
            },
            "replenishment_priority": replenishment_queue,
            "rotation_by_product": rotation,
            "capital_by_category": categories_summary,
        }
    finally:
        cursor.close()
        conn.close()