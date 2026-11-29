# Motor de Compras BURDAH

App web (GitHub Pages, sin servidor) que analiza el catálogo real de BURDAH y recomienda qué comprar, cuánto, a qué costo máximo y con qué capital.
Link: https://pollotojojoseantonio-ai.github.io/precios-burdah/motor/ · No afecta a la app de precios (raíz del repo).

## Arquitectura (fase 1, costo $0)
| Capa | Qué es | Dónde corre |
|---|---|---|
| Motor (`engine.js`) | Funciones puras: rentabilidad económica, flujo de caja, pronóstico, cantidades, score 0-100, decisión, cartera de capital, negociación, informe | Navegador, Node (agentes) y pruebas |
| Agentes de datos (`agentes/extraer_catalogo.py`) | Lee el reporte "Ventas AR" de ML + planillas de costos → catálogo sin datos personales | Sesión de Claude / PC |
| Corrida de agentes (`agentes/ejecutar.mjs`) | Analiza, compara con la corrida anterior, arma alertas, hunter interno, informe e historial; cifra el paquete | Node: Claude o GitHub Actions (diario 06:30 ART) |
| Datos publicados (`data/motor.enc`) | Paquete cifrado AES-256-GCM, clave derivada con PBKDF2-SHA256 600.000 iteraciones | Repo público: sin la clave es ilegible |
| App (`index.html`, `app.js`) | Dashboard, oportunidades, productos, compras, proveedores, inventario, alertas, agentes, informe, configuración | Navegador (celular/PC); base local IndexedDB + respaldo cifrado |

## Reglas fiscales del motor
Precio y cargos ML finales con IVA; costo de mercadería neto. Bolsillo = venta + bonificación Flex − comisión − cargo fijo − cuotas − publicidad − envío − cadete − Full − IVA neto (débito − crédito ML/envío/JMK) − IIBB 4,67% s/neto − embalaje − mercadería − devoluciones − estructura 13,96% s/costo. Reserva Ganancias 35%. El IVA de compra sólo entra en el flujo de caja (por defecto no vuelve, por el saldo técnico a favor). Retenciones = pago a cuenta. Validado contra la calculadora ¿Lo compro? al centavo (5.000 casos).

## Score (pesos configurables)
Demanda 20 · Margen neto 20 · Rotación 15 · Competencia 10 · Riesgo 10 · Capital 10 · Proveedor 5 · Tendencia 5 · Diferenciación 5. Un componente sin dato suma parcial y baja la confianza; la decisión usa score + confianza + reglas duras (margen mínimo 10%, regla 6× para productos nuevos, importación sin revisión regulatoria nunca es COMPRAR, nivel 4 de autonomía bloqueado).

## Actualizar datos
```
python3 -I motor/agentes/extraer_catalogo.py VENTAS.xlsx costos-privado.json ajustes.json /tmp/catalogo.json
MOTOR_CLAVE=... node motor/agentes/ejecutar.mjs /tmp/catalogo.json motor/data/motor.enc
node motor/tests/engine.test.js
```

## Conector de Mercado Libre (`agentes/ml.mjs`, sólo lectura)
- Secretos de GitHub: `MOTOR_CLAVE`, `ML_CLIENT_ID`, `ML_CLIENT_SECRET`. Redirect URI de la app de ML: `https://pollotojojoseantonio-ai.github.io/precios-burdah/motor/ml-callback.html`.
- Conexión: botón "Conectar Mercado Libre" (Configuración) → código → workflow "Conectar Mercado Libre" con ese código. El refresh token rota en cada uso y se guarda en `data/ml-token.enc`, cifrado con `ML_CLIENT_SECRET|MOTOR_CLAVE`.
- Corrida diaria: órdenes nuevas (sin duplicar, sobre la serie diaria del reporte), stock por SKU (variaciones y Full), competencia del mismo producto de catálogo (vendedores, mínimo, promedio, cambio), más vendidos de tus 12 categorías principales que no tenés, tendencias de búsqueda.
- Pruebas: `node motor/tests/ml.test.mjs` (API simulada).

## Análisis (`analisis.js`)
Calendario comercial argentino (fechas móviles calculadas; Hot Sale, CyberMonday y vuelta al colegio marcadas como estimadas), estacionalidad por SKU y familia sobre los 12 meses reales (alerta "Se viene temporada" con unidades y capital), rentabilidad por familia y por compra/proveedor, proyección vs. realidad de cada compra registrada, calculadora de importación (costo vs. crédito fiscal y pagos a cuenta), auditor de datos y precio que más ganancia deja (elasticidad medida con ventas semanales: ln u = a + b·ln p + c·semana; sólo dentro del rango probado y ±20%).

## Canales (`canales.js`)
Compara por SKU el bolsillo por unidad en Mercado Libre, tienda propia (Tiendanube/Shopify: pasarela, plataforma, publicidad, precio vs ML) y mayorista B2B (precio neto, IIBB, costo financiero del plazo de cobro, flete). Calcula el precio neto mínimo para tu margen objetivo y el máximo que paga un revendedor inscripto que vende en ML y gana su margen; si el mínimo es menor que el máximo, el SKU es viable para mayorista. Escalas por volumen con margen piso. La lista CSV para clientes no lleva costos ni márgenes. Los parámetros marcados "supuesto" se editan en la pestaña Canales.

## Cotizaciones (`cotizaciones.js`)
En Proveedores: importa respuestas de proveedores (CSV con encabezados en español o inglés, punto y coma o coma, coma decimal). Calcula el costo puesto en depósito sin IVA (local: descuenta IVA si viene incluido; importación: FOB × coeficiente histórico o cálculo completo con NCM y tipo de cambio), bolsillo por venta, lote (MOQ vs. demanda), capital con IVA y el costo de inmovilizar el dinero según anticipo y plazo de pago. Compara contra el costo actual del SKU y nunca recomienda proveedores D/E. Arma el pedido de cotización (español/inglés, con precio objetivo opcional y sin precio de venta) y la planilla para que el proveedor la complete.

## Plan de compras y caja (`plancaja.js`)
En Compras: toma todo lo que el motor recomienda comprar y simula la caja día a día (pago al proveedor con IVA, depósito de ML a los días de liberación, envíos y embalaje, IVA neto e IIBB al mes siguiente). Sin capital, informa cuánta plata hace falta y cuándo es el peor momento; con capital, escalona los pedidos (de a 7 días, por prioridad) para que la caja nunca baje de la reserva de liquidez. No incluye gastos fijos.

## Investigar productos nuevos (`investigar.js`, `agentes/cazador.mjs`)
- **Investigar (Oportunidades), gratis por defecto con Gemini:** foto, link o descripción → Gemini (plan gratis de Google AI Studio, clave `AIza…` guardada sólo en el dispositivo) identifica el producto, lee el listado de ML Argentina y la búsqueda de Alibaba (url_context; si el plan permite búsqueda de Google, también la usa) y un tercer pedido lo pasa a JSON con esquema. Son 3 pedidos del cupo gratis diario (Flash ~20/día). El **veredicto lo calcula el motor** (regla 6×, margen, ML, IVA, IIBB, estructura), no la IA. A Gemini sólo se le manda la foto, el link y la descripción, nunca costos ni ventas.
- **Opción paga:** Claude (`claude-opus-5-5`, búsqueda y lectura web, SDK empaquetado en `vendor/`), seleccionable en la misma pantalla.
- **Sin IA (gratis, sin límite):** "calcular a mano": precio de ML + FOB o costo → FOB máximo para cumplir 6× y veredicto al instante; se puede guardar como oportunidad.
- **Cazador (workflow `motor-cazador.yml`, lun/mié/vie 07:15 ART):** con el secreto `GEMINI_API_KEY` (gratis) o, si no está, `ANTHROPIC_API_KEY`, propone productos nuevos que no están en el catálogo (lee los más vendidos de ML) y guarda el resultado cifrado en `motor.enc` (`cazador`). Sin secreto no corre.
- Qué no hace sin IA: identificar una foto ni leer páginas de terceros. Sin la API de ML, los precios de ML salen de la web (ESTIMADO); con la API se podrán verificar.

## Próximas fases
1. Búsqueda autónoma de proveedores y tendencias: tarea programada de Claude que investiga en la web y escribe en el paquete (sin API key paga).
2. Base compartida entre dispositivos (Supabase gratis) si hace falta que empleados carguen cotizaciones.
