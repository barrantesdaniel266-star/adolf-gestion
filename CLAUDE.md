# ADOLF: gestión de servicios para mascotas

React 18 + Vite 5 + Firebase Firestore, desplegado en Vercel. Repo: `barrantesdaniel266-star/adolf-gestion`. Proyecto Firebase: `adolf-gestion` (`.firebaserc`).

## Comandos
- `npm run dev` / `npm run build` (en PowerShell con política estricta usar `npm.cmd`).

## Estructura
- `src/App.jsx`: pantalla de login, pestañas, resumen/dashboard de mascotas, clientes, bienvenida, servicios, por cobrar, administración y portal de clientes (`/c/:id`).
- `src/AgendaPro.jsx`: calendario mensual interactivo, panel del día, formulario por pasos con rango clic-clic, varias mascotas en lote (`grupoId`) y cobro automático al completar.
- `src/Facturacion.jsx`: facturación numerada (`F-0001` en transacción `config/facturas.n`), IVA 19 % opcional (incluido o sumado), medios de pago, filtro por rango y bloqueo de servicios ya facturados.
- `src/Cotizacion.jsx`: cotizaciones numeradas (`C-0001` en transacción `config/cotizaciones.n`), vigencia de 15 días, precio sugerido desde última tarifa registrada e IVA 19 % opcional.
- `src/firebase.js`: configuración del cliente Firebase con variables `VITE_FIREBASE_*`.
- `public/`: PWA (`manifest.webmanifest`, `sw.js`, iconos PNG).

## Colecciones Firestore usadas
`duenos`, `mascotas`, `servicios`, `movimientos` (`kind`: `cargo` | `abono`), `citas` (varios días = mismo `grupoId`), `salud`, `bloqueos`, `facturas`, `cotizaciones`, `config` (`facturacion`, `facturas`, `cotizaciones`).

## Notas de seguridad
- `firestore.rules` cubre las 10 colecciones con acceso abierto (`allow read, write: if true`). Endurecer con Firebase Auth antes de manejar datos sensibles a gran escala.
- Usuario y clave siguen definidos en `src/App.jsx` (`USUARIO` / `CLAVE`), por lo que viajan en el bundle del cliente. No equivale a autenticación real.
