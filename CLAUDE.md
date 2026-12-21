# ADOLF — gestión de servicios para mascotas

React 18 + Vite 5 + Firebase Firestore, desplegado en Vercel. Repo: barrantesdaniel266-star/adolf-gestion. Proyecto Firebase: adolf-gestion (.firebaserc).

## Comandos
- `npm run dev` / `npm run build` (el build pasa sin errores; solo avisa de chunk > 500 kB).

## Estructura
- `src/App.jsx` (~1600 líneas): toda la app. Pantalla de login, pestañas, formularios modales y portal de cliente (solicitud de citas).
- `src/firebase.js`: configuración del cliente Firebase.
- `public/`: PWA (manifest, sw.js, iconos).

## Colecciones Firestore usadas
duenos, mascotas, servicios, movimientos (kind: cargo | abono), citas (varios días = mismo grupoId), salud, bloqueos, facturas, cotizaciones, config.

## Avisos
- `firestore.rules` del repo solo cubre mascotas, servicios y movimientos, y deja todo abierto (`if true`). La app también usa duenos, citas, salud y bloqueos: las reglas desplegadas pueden diferir. Verificar antes de desplegar reglas.
- Usuario y clave están escritos en `src/App.jsx` (`CLAVE`), así que viajan en el bundle del navegador. El README muestra una clave antigua. No es seguridad real.
- La base está abierta a escritura pública: endurecer con Firebase Auth si crecen los datos.
