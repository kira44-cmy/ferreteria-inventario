# Sistema de Inventario para Ferretería

API REST y panel web para la gestión de inventario, control de existencias y trazabilidad de movimientos de entrada y salida de productos en una ferretería.

## Tecnologías

* **Backend:** Python 3, FastAPI, Uvicorn
* **Base de datos:** MySQL
* **Frontend:** HTML5, CSS3, JavaScript (Fetch API)
* **Control de versiones:** Git & GitHub

## Estructura del Proyecto

```text
inventory_system/
├── main.py                # Punto de entrada de la API (rutas FastAPI y CORS)
├── inventory_service.py   # Lógica de negocio y consultas a MySQL
├── demo_inventory.py      # Pruebas y datos de demostración
├── index.html             # Interfaz web principal
├── requirements.txt       # Dependencias del proyecto en Python
└── .gitignore             # Exclusiones de entorno y caché
```

## Funcionalidades Actuales

* Registro y consulta de productos con validación de categorías (`1` a `4`).
* Registro de movimientos de inventario (entradas y salidas) con historial.
* Actualización automática de stock y prevención de existencias negativas.
* Interfaz web conectada a los endpoints de la API mediante `fetch`.

## Instalación y Ejecución Local

1. **Clonar el repositorio:**
   ```bash
   git clone [https://github.com/kira44-cmy/ferreteria-inventario.git](https://github.com/kira44-cmy/ferreteria-inventario.git)
   cd ferreteria-inventario
   ```

2. **Crear y activar el entorno virtual (Windows PowerShell):**
   ```powershell
   python -m venv .venv
   ..\.venv\Scripts\Activate.ps1
   ```

3. **Instalar dependencias:**
   ```powershell
   pip install -r requirements.txt
   ```

4. **Ejecutar el servidor de desarrollo:**
   ```powershell
   uvicorn main:app --reload
   ```

5. **Abrir en el navegador:**
   * Documentación interactiva (Swagger UI): `http://127.0.0.1:8000/docs`
   * Interfaz web: abrir `index.html`

## Próximas Mejoras (Roadmap)

* Separación modular del frontend (`styles.css` y `app.js`) con búsqueda y filtros por categoría.
* Campos especializados para ferretería (SKU/código de barras, unidad de medida, precio de compra/venta y stock mínimo).
* Alertas visuales de bajo inventario y reportes de movimientos.
