# Emonk GPS — MVP

Plataforma web multi-cliente y multi-fabricante para rastreo de vehículos.
Este MVP corre 100 % en el navegador con datos simulados para demos.

## Ejecutar

```bash
npm install
npm run dev
```

Abrir http://localhost:5173 y elegir un usuario de demo:

- **Admin Emonk** (administrador de plataforma): ve todos los clientes y países, crea clientes, ve proveedores.
- **Mariana López** (admin de cliente, Kavak México): autos financiados, inventario y pruebas de manejo en CDMX.
- **Martín Gómez** (admin de cliente, Andreani Argentina): última milla y troncales en el AMBA.
- **Camila Rojas** (admin de cliente, Blue Express Chile): última milla en Santiago y troncal a Valparaíso.
- Cada cliente tiene además un usuario operador (sin permisos para comandos críticos ni gestión de usuarios).

Los nombres de empresas son prospectos para el demo; personas, IDs fiscales, patentes e IMEI son ficticios.

Los cambios se guardan en `localStorage`; "Reset demo" en la barra lateral restaura los datos.

## Funcionalidades

- Clientes (empresas) y sus usuarios con roles.
- Registro de dispositivos: fabricante, modelo, IMEI, patente y **nombre visible (tag)**, etiquetas y datos del vehículo.
- Mapa en vivo con estado (en movimiento, detenido, sin conexión, reposo, apagado), filtro y búsqueda.
- Detalle: última ubicación, velocidad, rumbo, odómetro, voltaje, señal, datos crudos del proveedor.
- Historial: rangos rápidos o personalizados, recorrido, paradas, excesos de velocidad y reproducción.
- Alarmas por equipo y de toda la flota.
- Configuración: datos del vehículo, reglas (límite de velocidad, intervalo, umbral de parada) y
  **comandos remotos** según el catálogo del fabricante, con historial de envíos.

## Estructura

```
src/core/            Dominio y adaptadores de proveedores (TS puro, reutilizable en Lambda)
  domain.ts          Modelo canónico (WGS84, UTC, enums propios)
  providers/types.ts Interfaz GpsProviderAdapter
  providers/corefly  Adaptador real para la API 芯跃 v1.0.8 (firma, BD09, cuotas)
  providers/gt06     Definición de un segundo fabricante (TCP)
  providers/simulator Simulador determinístico usado por el demo
src/api/             Contrato ApiClient + MockApi (backend simulado con reglas multi-tenant)
src/app/             UI React
docs/ARCHITECTURE.md Arquitectura AWS serverless objetivo
```

Stack: React 19, Vite, TypeScript, Tailwind CSS 4, Leaflet (teselas OpenStreetMap).
