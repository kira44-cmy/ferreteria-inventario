from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import logging
import os
import secrets
from typing import Optional
import mysql.connector
from mysql.connector import Error, pooling

logger = logging.getLogger("ferretodo.service")

DB_CONFIG = {
    "host": os.getenv("DB_HOST", "localhost"),
    "port": int(os.getenv("DB_PORT", "3306")),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASSWORD", ""),
    "database": os.getenv("DB_NAME", "inventory_system_db"),
}

_POOL: Optional[pooling.MySQLConnectionPool] = None


class ValidationError(Exception):
    """Error de validación en los datos ingresados desde el formulario o llamada."""


def _get_pool() -> pooling.MySQLConnectionPool:
    global _POOL
    if _POOL is None:
        _POOL = pooling.MySQLConnectionPool(
            pool_name="ferretodo_pool",
            pool_size=10,
            pool_reset_session=True,
            **DB_CONFIG,
        )
    return _POOL


def get_connection():
    try:
        return _get_pool().get_connection()
    except Error:
        return mysql.connector.connect(**DB_CONFIG)


def _to_decimal_money(value, field_name: str, allow_zero: bool = True) -> Decimal:
    try:
        dec = Decimal(str(value)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise ValidationError(f"{field_name} debe ser un número válido.")
    if allow_zero and dec < Decimal("0.00"):
        raise ValidationError(f"{field_name} no puede ser negativo.")
    if not allow_zero and dec <= Decimal("0.00"):
        raise ValidationError(f"{field_name} debe ser mayor a 0.")
    return dec


def validate_product_payload(
    sku: str,
    name: str,
    category_id: int,
    unit_price,
    stock_quantity: int,
    reorder_point: int,
):
    sku_clean = (sku or "").strip().upper()
    name_clean = (name or "").strip()

    if not sku_clean or len(sku_clean) > 30:
        raise ValidationError("El SKU es obligatorio y debe tener máximo 30 caracteres.")
    if not name_clean or len(name_clean) > 150:
        raise ValidationError("El nombre del producto es obligatorio y debe tener máximo 150 caracteres.")
    if not isinstance(category_id, int) or category_id <= 0:
        raise ValidationError("Debes seleccionar una categoría válida.")

    price_dec = _to_decimal_money(unit_price, "El precio unitario", allow_zero=True)

    if not isinstance(stock_quantity, int) or stock_quantity < 0:
        raise ValidationError("El stock inicial debe ser un entero mayor o igual a 0.")
    if not isinstance(reorder_point, int) or reorder_point < 0:
        raise ValidationError("El punto de reorden debe ser un entero mayor o igual a 0.")

    return sku_clean, name_clean, category_id, price_dec, stock_quantity, reorder_point


def create_product(
    sku: str,
    name: str,
    category_id: int,
    unit_price,
    stock_quantity: int = 0,
    reorder_point: int = 5,
    actor: Optional[dict] = None,
):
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
            actor_name = actor.get("username") if actor else "sistema"
            cursor.execute(
                """
                INSERT INTO `inventory_movements`
                    (`product_id`, `movement_type`, `quantity`, `previous_stock`, `resulting_stock`, `notes`)
                VALUES (%s, 'IN', %s, 0, %s, %s)
                """,
                (new_id, stock_qty, stock_qty, f"Stock inicial al crear producto (por {actor_name})"),
            )

        conn.commit()
        log_activity(
            action="PRODUCT_CREATED",
            user=actor,
            entity="product",
            entity_id=new_id,
            details=f"Creó producto {sku_clean} - '{name_clean}' (stock inicial: {stock_qty})",
        )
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


def update_product(
    product_id: int,
    sku: str,
    name: str,
    category_id: int,
    unit_price,
    reorder_point: int,
    actor: Optional[dict] = None,
):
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
        log_activity(
            action="PRODUCT_UPDATED",
            user=actor,
            entity="product",
            entity_id=product_id,
            details=f"Actualizó producto {sku_clean} - '{name_clean}' (precio: {price_dec}, reorden: {reorder_pt})",
        )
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


def soft_delete_product(product_id: int, actor: Optional[dict] = None):
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            "SELECT `id`, `sku`, `name` FROM `products` WHERE `id` = %s AND `is_active` = 1",
            (product_id,),
        )
        prod = cursor.fetchone()
        if not prod:
            return False

        cursor.execute(
            "UPDATE `products` SET `is_active` = 0 WHERE `id` = %s AND `is_active` = 1",
            (product_id,),
        )
        conn.commit()
        if cursor.rowcount > 0:
            log_activity(
                action="PRODUCT_DELETED",
                user=actor,
                entity="product",
                entity_id=product_id,
                details=f"Desactivó producto {prod['sku']} - '{prod['name']}'",
            )
            return True
        return False
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def register_stock_movement(
    product_id: int,
    movement_type: str,
    quantity: int,
    notes: str = "",
    actor: Optional[dict] = None,
):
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
            SELECT id, sku, name, stock_quantity, reorder_point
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

        clean_notes = (notes or "").strip() or None
        cursor.execute(
            """
            INSERT INTO `inventory_movements`
                (`product_id`, `movement_type`, `quantity`, `previous_stock`, `resulting_stock`, `notes`)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (product_id, movement_type, quantity, prev_stock, new_stock, clean_notes),
        )

        conn.commit()
        is_low_stock = new_stock <= int(product["reorder_point"])
        log_activity(
            action="STOCK_MOVEMENT",
            user=actor,
            entity="product",
            entity_id=product_id,
            details=(
                f"Movimiento {movement_type} en {product['sku']} ('{product['name']}'): "
                f"cant={quantity}, {prev_stock} -> {new_stock}"
                + (f" [{clean_notes}]" if clean_notes else "")
            ),
        )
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
            SELECT `id`, `username`, `full_name`, `password_hash`, `role`, `is_active`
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

        cursor.execute("UPDATE `users` SET `last_login_at` = NOW() WHERE `id` = %s", (user["id"],))
        conn.commit()

        token = secrets.token_urlsafe(32)
        session_user = {
            "id": user["id"],
            "username": user["username"],
            "full_name": user.get("full_name"),
            "role": user["role"],
        }
        _ACTIVE_SESSIONS[token] = session_user
        log_activity(
            action="LOGIN",
            user=session_user,
            entity="session",
            entity_id=session_user["id"],
            details=f"Inicio de sesión ({session_user['role']})",
        )
        return {"token": token, "user": session_user}
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def get_session_user(token: str) -> Optional[dict]:
    if not token:
        return None
    cached = _ACTIVE_SESSIONS.get(token)
    if not cached:
        return None

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            "SELECT `id`, `username`, `full_name`, `role`, `is_active` FROM `users` WHERE `id` = %s LIMIT 1",
            (cached["id"],),
        )
        db_user = cursor.fetchone()
        if not db_user or not db_user.get("is_active"):
            _ACTIVE_SESSIONS.pop(token, None)
            return None
        refreshed = {
            "id": db_user["id"],
            "username": db_user["username"],
            "full_name": db_user.get("full_name"),
            "role": db_user["role"],
        }
        _ACTIVE_SESSIONS[token] = refreshed
        return refreshed
    except Exception:
        return cached
    finally:
        cursor.close()
        conn.close()


def revoke_session_token(token: str) -> None:
    if token:
        _ACTIVE_SESSIONS.pop(token, None)


def log_activity(
    action: str,
    user: Optional[dict] = None,
    entity: Optional[str] = None,
    entity_id: Optional[str] = None,
    details: Optional[str] = None,
) -> None:
    """Registra un evento de auditoría en `audit_logs` y loguea si falla."""
    conn = None
    cursor = None
    try:
        conn = get_connection()
        cursor = conn.cursor()
        user_id = user.get("id") if user else None
        username = (user.get("username") if user else None) or "sistema"
        role = user.get("role") if user else None
        cursor.execute(
            """
            INSERT INTO `audit_logs`
                (`user_id`, `username`, `role`, `action`, `entity`, `entity_id`, `details`)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user_id,
                username,
                role,
                action,
                entity,
                str(entity_id) if entity_id is not None else None,
                details,
            ),
        )
        conn.commit()
    except Exception as exc:
        logger.warning("Fallo al escribir audit_logs (%s): %s", action, exc)
        if conn:
            conn.rollback()
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def list_audit_logs(
    search: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = 100,
) -> list[dict]:
    safe_limit = max(1, min(int(limit), 500))
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        query = """
            SELECT
                `id`,
                `user_id`,
                `username`,
                `role`,
                `action`,
                `entity`,
                `entity_id`,
                `details`,
                `created_at`
            FROM `audit_logs`
            WHERE 1=1
        """
        params: list = []

        if action and action.strip() and action.strip().upper() != "ALL":
            act = action.strip().upper()
            if act in ("PRODUCT", "MOVEMENT", "PURCHASE_ORDER", "USER"):
                query += " AND `action` LIKE %s"
                params.append(f"{act}%")
            else:
                query += " AND `action` = %s"
                params.append(act)

        if search and search.strip():
            like_val = f"%{search.strip()}%"
            query += " AND (`username` LIKE %s OR `details` LIKE %s OR `entity` LIKE %s)"
            params.extend([like_val, like_val, like_val])

        query += " ORDER BY `created_at` DESC, `id` DESC LIMIT %s"
        params.append(safe_limit)

        cursor.execute(query, tuple(params))
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


def list_users(
    search: Optional[str] = None,
    role: Optional[str] = None,
    status: Optional[str] = None,
) -> list[dict]:
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        query = """
            SELECT
                `id`,
                `username`,
                `full_name`,
                `role`,
                `is_active`,
                `created_at`,
                `last_login_at`
            FROM `users`
            WHERE 1=1
        """
        params: list = []

        if role and role.strip() and role.strip().upper() != "ALL":
            query += " AND `role` = %s"
            params.append(role.strip().upper())

        if status and status.strip() and status.strip().upper() != "ALL":
            st = status.strip().upper()
            if st in ("ACTIVE", "ACTIVO", "1", "TRUE"):
                query += " AND `is_active` = 1"
            elif st in ("INACTIVE", "INACTIVO", "0", "FALSE"):
                query += " AND `is_active` = 0"

        if search and search.strip():
            like_val = f"%{search.strip()}%"
            query += " AND (`username` LIKE %s OR COALESCE(`full_name`, '') LIKE %s)"
            params.extend([like_val, like_val])

        query += " ORDER BY `id` ASC"
        cursor.execute(query, tuple(params))
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


def create_user(
    username: str,
    password: str,
    role: str = "OPERATOR",
    full_name: Optional[str] = None,
    is_active: bool = True,
    actor: Optional[dict] = None,
) -> dict:
    clean_username = (username or "").strip()
    clean_role = (role or "OPERATOR").strip().upper()
    clean_name = (full_name or "").strip() or None

    if len(clean_username) < 3:
        raise ValidationError("El nombre de usuario debe tener al menos 3 caracteres.")
    if not password or len(password) < 4:
        raise ValidationError("La contraseña debe tener al menos 4 caracteres.")
    if clean_role not in ("ADMIN", "OPERATOR"):
        raise ValidationError("El rol debe ser ADMIN o OPERATOR.")

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT `id` FROM `users` WHERE `username` = %s LIMIT 1", (clean_username,))
        if cursor.fetchone():
            raise ValidationError("Ya existe un usuario con ese nombre.")

        password_hash = hash_password(password)
        active_int = 1 if is_active else 0

        cursor.execute(
            """
            INSERT INTO `users` (`username`, `full_name`, `password_hash`, `role`, `is_active`)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (clean_username, clean_name, password_hash, clean_role, active_int),
        )
        conn.commit()
        new_id = cursor.lastrowid

        cursor.execute(
            """
            SELECT `id`, `username`, `full_name`, `role`, `is_active`, `created_at`, `last_login_at`
            FROM `users`
            WHERE `id` = %s
            """,
            (new_id,),
        )
        created = cursor.fetchone()

        log_activity(
            action="USER_CREATED",
            user=actor,
            entity="user",
            entity_id=new_id,
            details=f"Creó usuario '{clean_username}' con rol {clean_role}",
        )
        return created
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def update_user(
    user_id: int,
    full_name: Optional[str] = None,
    role: Optional[str] = None,
    is_active: Optional[bool] = None,
    password: Optional[str] = None,
    actor: Optional[dict] = None,
) -> dict:
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            "SELECT `id`, `username`, `full_name`, `role`, `is_active` FROM `users` WHERE `id` = %s LIMIT 1",
            (user_id,),
        )
        existing = cursor.fetchone()
        if not existing:
            raise ValidationError("Usuario no encontrado.")

        updates: list[str] = []
        params: list = []
        changes: list[str] = []

        if full_name is not None:
            clean_name = full_name.strip() or None
            updates.append("`full_name` = %s")
            params.append(clean_name)
            changes.append("nombre")

        if role is not None:
            clean_role = role.strip().upper()
            if clean_role not in ("ADMIN", "OPERATOR"):
                raise ValidationError("El rol debe ser ADMIN o OPERATOR.")
            updates.append("`role` = %s")
            params.append(clean_role)
            changes.append(f"rol={clean_role}")

        if is_active is not None:
            active_int = 1 if is_active else 0
            if actor and actor.get("id") == user_id and active_int == 0:
                raise ValidationError("No puedes desactivar tu propio usuario activo.")
            updates.append("`is_active` = %s")
            params.append(active_int)
            changes.append("activo" if active_int else "inactivo")

        if password and password.strip():
            if len(password.strip()) < 4:
                raise ValidationError("La nueva contraseña debe tener al menos 4 caracteres.")
            updates.append("`password_hash` = %s")
            params.append(hash_password(password.strip()))
            changes.append("contraseña")

        if updates:
            params.append(user_id)
            cursor.execute(f"UPDATE `users` SET {', '.join(updates)} WHERE `id` = %s", tuple(params))
            conn.commit()

        cursor.execute(
            """
            SELECT `id`, `username`, `full_name`, `role`, `is_active`, `created_at`, `last_login_at`
            FROM `users`
            WHERE `id` = %s
            """,
            (user_id,),
        )
        updated = cursor.fetchone()

        log_activity(
            action="USER_UPDATED",
            user=actor,
            entity="user",
            entity_id=user_id,
            details=f"Actualizó usuario '{existing['username']}' ({', '.join(changes) or 'sin cambios'})",
        )
        return updated
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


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


def _clean_opt(val: Optional[str], max_len: int) -> Optional[str]:
    clean = (val or "").strip()
    if not clean:
        return None
    return clean[:max_len]


def list_suppliers(query: str = "", include_inactive: bool = False):
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        sql = """
            SELECT
                s.`id`,
                s.`name`,
                s.`tax_id`,
                s.`contact_name`,
                s.`phone`,
                s.`email`,
                s.`address`,
                s.`product_line`,
                s.`payment_terms`,
                s.`is_active`,
                COUNT(po.`id`) AS `orders_count`,
                COALESCE(SUM(CASE WHEN po.`status` <> 'CANCELADA' THEN po.`total_cost` ELSE 0 END), 0) AS `total_purchased`
            FROM `suppliers` AS s
            LEFT JOIN `purchase_orders` AS po ON po.`supplier_id` = s.`id`
            WHERE 1 = 1
        """
        params = []
        if not include_inactive:
            sql += " AND s.`is_active` = 1"
        if query and query.strip():
            like = f"%{query.strip()}%"
            sql += " AND (s.`name` LIKE %s OR s.`product_line` LIKE %s OR s.`contact_name` LIKE %s OR s.`email` LIKE %s)"
            params.extend([like, like, like, like])
        sql += " GROUP BY s.`id` ORDER BY s.`is_active` DESC, s.`name` ASC"
        cursor.execute(sql, tuple(params))
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


def create_supplier(
    name: str,
    tax_id: Optional[str] = None,
    contact_name: Optional[str] = None,
    phone: Optional[str] = None,
    email: Optional[str] = None,
    address: Optional[str] = None,
    product_line: Optional[str] = None,
    payment_terms: Optional[str] = None,
    is_active: bool = True,
    actor: Optional[dict] = None,
):
    clean_name = (name or "").strip()
    if not clean_name or len(clean_name) > 150:
        raise ValidationError("El nombre o razón social del proveedor es obligatorio (máx. 150 caracteres).")

    conn = get_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            """
            INSERT INTO `suppliers`
                (`name`, `tax_id`, `contact_name`, `phone`, `email`, `address`, `product_line`, `payment_terms`, `is_active`)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                clean_name,
                _clean_opt(tax_id, 40),
                _clean_opt(contact_name, 120),
                _clean_opt(phone, 40),
                _clean_opt(email, 120),
                _clean_opt(address, 200),
                _clean_opt(product_line, 150),
                _clean_opt(payment_terms, 100),
                1 if is_active else 0,
            ),
        )
        conn.commit()
        new_id = cursor.lastrowid
        log_activity(
            action="SUPPLIER_CREATED",
            user=actor,
            entity="supplier",
            entity_id=new_id,
            details=f"Creó proveedor '{clean_name}'",
        )
        return new_id
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def update_supplier(
    supplier_id: int,
    name: str,
    tax_id: Optional[str] = None,
    contact_name: Optional[str] = None,
    phone: Optional[str] = None,
    email: Optional[str] = None,
    address: Optional[str] = None,
    product_line: Optional[str] = None,
    payment_terms: Optional[str] = None,
    is_active: bool = True,
    actor: Optional[dict] = None,
):
    if not isinstance(supplier_id, int) or supplier_id <= 0:
        raise ValidationError("ID de proveedor inválido.")
    clean_name = (name or "").strip()
    if not clean_name or len(clean_name) > 150:
        raise ValidationError("El nombre o razón social del proveedor es obligatorio.")

    conn = get_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            """
            UPDATE `suppliers`
            SET `name` = %s,
                `tax_id` = %s,
                `contact_name` = %s,
                `phone` = %s,
                `email` = %s,
                `address` = %s,
                `product_line` = %s,
                `payment_terms` = %s,
                `is_active` = %s
            WHERE `id` = %s
            """,
            (
                clean_name,
                _clean_opt(tax_id, 40),
                _clean_opt(contact_name, 120),
                _clean_opt(phone, 40),
                _clean_opt(email, 120),
                _clean_opt(address, 200),
                _clean_opt(product_line, 150),
                _clean_opt(payment_terms, 100),
                1 if is_active else 0,
                supplier_id,
            ),
        )
        if cursor.rowcount == 0:
            raise ValidationError("Proveedor no encontrado.")
        conn.commit()
        log_activity(
            action="SUPPLIER_UPDATED",
            user=actor,
            entity="supplier",
            entity_id=supplier_id,
            details=f"Actualizó proveedor '{clean_name}' (activo={1 if is_active else 0})",
        )
        return True
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def list_purchase_orders(status: Optional[str] = None, supplier_id: Optional[int] = None, limit: int = 50):
    safe_limit = max(1, min(int(limit), 200))
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        sql = """
            SELECT
                po.`id`,
                po.`order_number`,
                po.`supplier_id`,
                s.`name` AS `supplier_name`,
                po.`expected_date`,
                po.`notes`,
                po.`status`,
                po.`total_cost`,
                po.`created_by`,
                po.`created_at`,
                COUNT(poi.`id`) AS `items_count`,
                COALESCE(SUM(poi.`quantity_ordered`), 0) AS `units_ordered`,
                COALESCE(SUM(poi.`quantity_received`), 0) AS `units_received`
            FROM `purchase_orders` AS po
            INNER JOIN `suppliers` AS s ON s.`id` = po.`supplier_id`
            LEFT JOIN `purchase_order_items` AS poi ON poi.`purchase_order_id` = po.`id`
            WHERE 1 = 1
        """
        params = []
        if status and status.strip().upper() != "ALL":
            sql += " AND po.`status` = %s"
            params.append(status.strip().upper())
        if supplier_id and int(supplier_id) > 0:
            sql += " AND po.`supplier_id` = %s"
            params.append(int(supplier_id))

        sql += " GROUP BY po.`id` ORDER BY po.`id` DESC LIMIT %s"
        params.append(safe_limit)
        cursor.execute(sql, tuple(params))
        return cursor.fetchall()
    finally:
        cursor.close()
        conn.close()


def get_purchase_order_detail(order_id: int):
    if not isinstance(order_id, int) or order_id <= 0:
        raise ValidationError("ID de orden inválido.")
    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            """
            SELECT
                po.`id`,
                po.`order_number`,
                po.`supplier_id`,
                s.`name` AS `supplier_name`,
                s.`phone` AS `supplier_phone`,
                s.`email` AS `supplier_email`,
                s.`payment_terms`,
                po.`expected_date`,
                po.`notes`,
                po.`status`,
                po.`total_cost`,
                po.`created_by`,
                po.`created_at`
            FROM `purchase_orders` AS po
            INNER JOIN `suppliers` AS s ON s.`id` = po.`supplier_id`
            WHERE po.`id` = %s
            """,
            (order_id,),
        )
        order = cursor.fetchone()
        if not order:
            raise ValidationError("Orden de compra no encontrada.")

        cursor.execute(
            """
            SELECT
                poi.`id`,
                poi.`product_id`,
                p.`sku`,
                p.`name` AS `product_name`,
                p.`stock_quantity` AS `current_stock`,
                poi.`quantity_ordered`,
                poi.`quantity_received`,
                GREATEST(poi.`quantity_ordered` - poi.`quantity_received`, 0) AS `pending_qty`,
                poi.`unit_cost`,
                (poi.`quantity_ordered` * poi.`unit_cost`) AS `line_total`
            FROM `purchase_order_items` AS poi
            INNER JOIN `products` AS p ON p.`id` = poi.`product_id`
            WHERE poi.`purchase_order_id` = %s
            ORDER BY poi.`id` ASC
            """,
            (order_id,),
        )
        items = cursor.fetchall()
        return {"order": order, "items": items}
    finally:
        cursor.close()
        conn.close()


def create_purchase_order(
    supplier_id: int,
    items: Optional[list[dict]] = None,
    expected_date: Optional[str] = None,
    notes: Optional[str] = None,
    created_by: Optional[str] = None,
    auto_low_stock: bool = False,
    actor: Optional[dict] = None,
):
    if not isinstance(supplier_id, int) or supplier_id <= 0:
        raise ValidationError("Debes seleccionar un proveedor válido.")

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT id, name FROM `suppliers` WHERE `id` = %s AND `is_active` = 1", (supplier_id,))
        supplier = cursor.fetchone()
        if not supplier:
            raise ValidationError("El proveedor seleccionado no existe o está inactivo.")

        normalized_items: list[tuple[int, int, Decimal]] = []
        if items:
            for raw in items:
                pid = int(raw.get("product_id", 0))
                qty = int(raw.get("quantity", 0))
                if pid <= 0 or qty <= 0:
                    raise ValidationError("Cada ítem debe tener un producto válido y cantidad mayor a 0.")
                cursor.execute("SELECT id, unit_price FROM `products` WHERE `id` = %s AND `is_active` = 1", (pid,))
                prod = cursor.fetchone()
                if not prod:
                    raise ValidationError(f"Producto #{pid} no encontrado o inactivo.")
                raw_cost = raw.get("unit_cost")
                cost = (
                    _to_decimal_money(raw_cost, "El costo unitario", allow_zero=True)
                    if raw_cost is not None
                    else Decimal(str(prod["unit_price"])).quantize(Decimal("0.01"))
                )
                normalized_items.append((pid, qty, cost))
        elif auto_low_stock:
            cursor.execute(
                """
                SELECT id, unit_price, stock_quantity, reorder_point
                FROM `products`
                WHERE `is_active` = 1 AND `stock_quantity` <= `reorder_point`
                ORDER BY (`reorder_point` - `stock_quantity`) DESC
                """
            )
            low_rows = cursor.fetchall()
            for r in low_rows:
                deficit = max(int(r["reorder_point"]) - int(r["stock_quantity"]), 1)
                suggested = deficit + max(int(r["reorder_point"]), 1)
                normalized_items.append((int(r["id"]), suggested, Decimal(str(r["unit_price"])).quantize(Decimal("0.01"))))

        if not normalized_items:
            raise ValidationError("Agrega al menos un producto o activa reposición automática para productos con stock bajo.")

        total_cost = sum((qty * cost for _, qty, cost in normalized_items), Decimal("0.00")).quantize(Decimal("0.01"))
        order_number = f"OC-{secrets.token_hex(3).upper()}"
        clean_date = (expected_date or "").strip() or None
        creator = created_by or (actor.get("username") if actor else None)

        cursor.execute(
            """
            INSERT INTO `purchase_orders`
                (`order_number`, `supplier_id`, `expected_date`, `notes`, `status`, `total_cost`, `created_by`)
            VALUES (%s, %s, %s, %s, 'PENDIENTE', %s, %s)
            """,
            (order_number, supplier_id, clean_date, (notes or "").strip() or None, total_cost, creator),
        )
        order_id = cursor.lastrowid

        for pid, qty, cost in normalized_items:
            cursor.execute(
                """
                INSERT INTO `purchase_order_items`
                    (`purchase_order_id`, `product_id`, `quantity_ordered`, `quantity_received`, `unit_cost`)
                VALUES (%s, %s, %s, 0, %s)
                """,
                (order_id, pid, qty, cost),
            )

        conn.commit()
        log_activity(
            action="PURCHASE_ORDER_CREATED",
            user=actor,
            entity="purchase_order",
            entity_id=order_id,
            details=f"Creó orden {order_number} para '{supplier['name']}' (total: {total_cost})",
        )
        return {"id": order_id, "order_number": order_number, "total_cost": str(total_cost)}
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def update_purchase_order_status(order_id: int, new_status: str, actor: Optional[dict] = None):
    status_clean = (new_status or "").strip().upper()
    if status_clean not in ("PENDIENTE", "ENVIADA", "CANCELADA"):
        raise ValidationError("Estado no permitido para cambio manual.")

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT id, order_number, status FROM `purchase_orders` WHERE `id` = %s FOR UPDATE", (order_id,))
        order = cursor.fetchone()
        if not order:
            raise ValidationError("Orden de compra no encontrada.")
        if order["status"] in ("RECIBIDA", "RECIBIDA_PARCIAL", "CANCELADA"):
            raise ValidationError(f"No se puede cambiar una orden en estado {order['status']}.")

        if status_clean == "CANCELADA":
            cursor.execute(
                "SELECT COALESCE(SUM(`quantity_received`), 0) AS rec FROM `purchase_order_items` WHERE `purchase_order_id` = %s",
                (order_id,),
            )
            rec_row = cursor.fetchone()
            if int((rec_row or {}).get("rec") or 0) > 0:
                raise ValidationError("No puedes cancelar una orden que ya tiene mercancía recibida.")

        cursor.execute("UPDATE `purchase_orders` SET `status` = %s WHERE `id` = %s", (status_clean, order_id))
        conn.commit()
        log_activity(
            action="PURCHASE_ORDER_STATUS",
            user=actor,
            entity="purchase_order",
            entity_id=order_id,
            details=f"Cambió orden {order['order_number']} de {order['status']} a {status_clean}",
        )
        return {"id": order_id, "status": status_clean}
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


def receive_purchase_order(order_id: int, receipts: list[dict], actor: Optional[dict] = None):
    if not isinstance(order_id, int) or order_id <= 0:
        raise ValidationError("ID de orden inválido.")
    if not receipts:
        raise ValidationError("Debes indicar cantidades recibidas para al menos un ítem.")

    conn = get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            "SELECT id, order_number, status FROM `purchase_orders` WHERE `id` = %s FOR UPDATE",
            (order_id,),
        )
        order = cursor.fetchone()
        if not order:
            raise ValidationError("Orden de compra no encontrada.")
        if order["status"] in ("RECIBIDA", "CANCELADA"):
            raise ValidationError(f"La orden {order['order_number']} ya está {order['status']}.")

        cursor.execute(
            "SELECT id, product_id, quantity_ordered, quantity_received FROM `purchase_order_items` WHERE `purchase_order_id` = %s FOR UPDATE",
            (order_id,),
        )
        items_by_id = {int(row["id"]): row for row in cursor.fetchall()}

        any_received_now = False
        total_received_units = 0
        for rec in receipts:
            item_id = int(rec.get("item_id", 0))
            qty_rec = int(rec.get("quantity", 0))
            if qty_rec == 0:
                continue
            if qty_rec < 0:
                raise ValidationError("La cantidad recibida no puede ser negativa.")
            item = items_by_id.get(item_id)
            if not item:
                raise ValidationError(f"Ítem #{item_id} no pertenece a esta orden.")

            pending = int(item["quantity_ordered"]) - int(item["quantity_received"])
            if qty_rec > pending:
                raise ValidationError(f"No puedes recibir {qty_rec} und; solo quedan {pending} pendientes.")

            any_received_now = True
            total_received_units += qty_rec
            new_received = int(item["quantity_received"]) + qty_rec
            cursor.execute(
                "UPDATE `purchase_order_items` SET `quantity_received` = %s WHERE `id` = %s",
                (new_received, item_id),
            )

            pid = int(item["product_id"])
            cursor.execute("SELECT id, stock_quantity FROM `products` WHERE `id` = %s FOR UPDATE", (pid,))
            prod = cursor.fetchone()
            prev_stock = int(prod["stock_quantity"])
            new_stock = prev_stock + qty_rec

            cursor.execute("UPDATE `products` SET `stock_quantity` = %s WHERE `id` = %s", (new_stock, pid))
            cursor.execute(
                """
                INSERT INTO `inventory_movements`
                    (`product_id`, `movement_type`, `quantity`, `previous_stock`, `resulting_stock`, `notes`)
                VALUES (%s, 'IN', %s, %s, %s, %s)
                """,
                (pid, qty_rec, prev_stock, new_stock, f"Recepción orden {order['order_number']}"),
            )

        if not any_received_now:
            raise ValidationError("Ingresa al menos una cantidad mayor a 0 para recibir.")

        cursor.execute(
            "SELECT quantity_ordered, quantity_received FROM `purchase_order_items` WHERE `purchase_order_id` = %s",
            (order_id,),
        )
        all_items = cursor.fetchall()
        all_complete = all(int(r["quantity_received"]) >= int(r["quantity_ordered"]) for r in all_items)
        final_status = "RECIBIDA" if all_complete else "RECIBIDA_PARCIAL"

        cursor.execute(
            "UPDATE `purchase_orders` SET `status` = %s WHERE `id` = %s",
            (final_status, order_id),
        )
        conn.commit()
        log_activity(
            action="PURCHASE_ORDER_RECEIVED",
            user=actor,
            entity="purchase_order",
            entity_id=order_id,
            details=f"Recibió {total_received_units} und en orden {order['order_number']} -> {final_status}",
        )
        return {"id": order_id, "order_number": order["order_number"], "status": final_status}
    except Exception:
        conn.rollback()
        raise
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