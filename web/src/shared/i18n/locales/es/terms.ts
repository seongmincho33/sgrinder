import type { TermTexts } from '../../types'

export const terms: TermTexts = {
  tps: {
    title: 'TPS (transacciones por segundo)',
    summary: 'Peticiones completadas en un segundo. La medida más básica de cuánto puede atender un servidor',
    body: `Transactions Per Second: el número de [[request|peticiones]] que recibieron una respuesta completa en un segundo. Cuentan tanto las correctas como las fallidas.

Si al añadir [[vuser|vusers]] el TPS ya no sube y solo se alargan los [[mtt|tiempos de respuesta]], el servidor está cerca de la [[saturation|saturación]].

TPS, vusers y tiempo de respuesta están relacionados por la [[littles-law|ley de Little]].`,
  },
  'peak-tps': {
    title: 'TPS máximo',
    summary: 'TPS del mejor intervalo de un segundo de la prueba',
    body: `El [[tps|TPS]] más alto de todos los [[sampling-interval|intervalos de muestreo]].

El TPS medio suele parecer bajo porque incluye la [[ramp-up|rampa de subida]] y el final de la prueba. El TPS máximo muestra lo que el servidor logró por un momento. Puede ser un pico aislado, así que mira en el [[timeline|gráfico temporal]] si el TPS se mantuvo cerca de ese nivel.`,
  },
  mtt: {
    title: 'MTT (tiempo de respuesta medio)',
    summary: 'Tiempo medio desde que se envía una petición hasta que se recibe toda la respuesta',
    body: `Mean Test Time: el tiempo medio desde que se envía una petición hasta que llega el último byte del cuerpo de la respuesta, en milisegundos (ms).

Una media oculta fácilmente unas pocas peticiones lentas. Los [[percentile|percentiles]], sobre todo [[p95]] y [[p99]], describen mejor la lentitud que notan los usuarios.

Comparado con el [[mttfb|MTTFB]], indica si el servidor tardó en empezar a responder o si la respuesta era grande y tardó en descargarse.`,
  },
  mttfb: {
    title: 'MTTFB (tiempo medio hasta el primer byte)',
    summary: 'Tiempo medio desde que se envía una petición hasta que llega el primer byte de la respuesta',
    body: `Mean Time To First Byte: lo que tarda el servidor en recibir una petición, procesarla y empezar a responder.

El [[mtt|MTT]] menos el MTTFB es el tiempo dedicado a descargar el cuerpo de la respuesta.
• MTTFB largo: el servidor procesa despacio (base de datos, llamadas externas, espera de bloqueos)
• MTTFB corto pero MTT largo: la respuesta es grande o la red es estrecha (mira los [[bandwidth|bytes de respuesta]])`,
  },
  percentile: {
    title: 'Percentil',
    summary: 'El valor que queda en un determinado % al ordenar los tiempos de respuesta del más rápido al más lento',
    body: `Ordena 100 peticiones de la más rápida a la más lenta: el tiempo de la número 95 es el [[p95]]. Significa que «el 95% de las peticiones terminó en este tiempo o menos».

A diferencia de la [[mtt|media]], los percentiles no ocultan la parte lenta, por eso los objetivos de tiempo de respuesta (SLO) suelen fijarse con ellos. Por ejemplo, «p95 de 300 ms o menos».

sgrinder calcula los percentiles combinando [[hdr-histogram|histogramas HDR]]. Nunca promedia los percentiles de distintos agentes, así que el resultado es exacto.`,
  },
  p50: {
    title: 'p50 (mediana)',
    summary: 'La mitad de las peticiones fue más rápida que esto y la otra mitad más lenta',
    body: `El [[percentile|percentil]] 50. Se acerca al tiempo de respuesta «habitual» que ve la mayoría de los usuarios.

Si el p50 es mucho menor que la [[mtt|media]], unas pocas peticiones muy lentas están subiendo la media.`,
  },
  p95: {
    title: 'p95',
    summary: 'El 95% de las peticiones terminó en este tiempo o menos',
    body: `El [[percentile|percentil]] 95. Una de cada 20 peticiones fue más lenta, así que muestra la lentitud con la que los usuarios reales se encuentran a menudo.

Si el p95 sube mientras el [[p50|p50]] se mantiene al aumentar la carga, suele ser que se está formando una cola en algún punto del servidor (pool de conexiones, bloqueos, hilos).`,
  },
  p99: {
    title: 'p99',
    summary: 'El 99% de las peticiones terminó en este tiempo o menos',
    body: `El [[percentile|percentil]] 99. Muestra las peticiones muy lentas que ocurren una de cada 100 veces, la llamada latencia de cola.

Cuando una página llama a varias API, es bastante probable que alguna caiga en el p99, así que los usuarios lo notan más de lo que parece. Causas habituales: pausas del GC, reintentos justo antes del tiempo límite y cachés frías.`,
  },
  stddev: {
    title: 'Desviación típica',
    summary: 'Cuánto varían los tiempos de respuesta alrededor de la media',
    body: `Muestra lo dispersos que están los valores alrededor del [[mtt|tiempo de respuesta medio]]. Si la desviación típica es mayor que la media, los tiempos son muy irregulares. En ese caso, fíate de los [[percentile|percentiles]] y no de la media.`,
  },
  'hdr-histogram': {
    title: 'Histograma HDR',
    summary: 'Estructura de datos que recoge tiempos de respuesta con precisión usando poca memoria',
    body: `En lugar de guardar cada tiempo de respuesta, cuenta cuántos caen en cada uno de muchos rangos muy estrechos. Registra desde 1 microsegundo hasta 1 hora con 3 dígitos significativos.

Los histogramas de varios [[agent|agentes]] se pueden sumar sin más, así que los [[percentile|percentiles]] siguen siendo exactos tras combinarlos. Promediar percentiles da valores erróneos, y sgrinder nunca lo hace.`,
  },
  'error-rate': {
    title: 'Tasa de errores',
    summary: 'Proporción de todas las peticiones que fallaron',
    body: `[[request|Peticiones]] fallidas ÷ total de peticiones. Hay [[error-kinds|varios tipos]] de fallo.

En una prueba de carga importa el momento en que la tasa de errores deja de ser 0. Un [[tps|TPS]] alto no vale nada si hay errores mezclados. Mira el [[timeline|gráfico temporal]] junto con el número de [[vuser|vusers]] para ver cuándo empezaron.`,
  },
  'error-kinds': {
    title: 'Tipos de error',
    summary: 'Fallos agrupados por causa: timeout, connect, http_4xx, http_5xx',
    body: `sgrinder cuenta los fallos por separado según su causa.
• timeout: sin respuesta dentro del [[timeout|tiempo límite por petición]]. El servidor va muy lento o está bloqueado
• connect: falló la propia conexión. El servidor está caído, se alcanzó un límite de conexiones o hay un cortafuegos en medio
• http_4xx: el servidor dice que la petición es incorrecta (404, 401, 429, etc.). A menudo es un problema del script o de los datos de prueba
• http_5xx: un error dentro del servidor (500, 502, 503). Habitual cuando no aguanta la carga

Los [[script-error|errores del script]] vienen del script Lua y no del servidor, así que se cuentan aparte.`,
  },
  'script-error': {
    title: 'Error del script',
    summary: 'Un error al ejecutar el script Lua (errata, valor nil, etc.)',
    body: `Un error en el código del [[script|script]], sin relación con lo que respondió el servidor. Por ejemplo, usar una variable que no existe o leer una respuesta vacía como [[json|JSON]].

La prueba no se detiene por un error; solo se salta esa [[iteration|iteración]]. Los errores que aparecen por primera vez se muestran al momento. Una [[validation|validación]] antes de empezar detecta la mayoría.`,
  },
  check: {
    title: 'check',
    summary: 'Comprobación dentro del script de que la respuesta es la esperada',
    body: `Se escribe en el script como check(condición, "nombre"). Por ejemplo check(res.status == 200, "pedido creado").

Un HTTP 200 también puede traer un contenido erróneo. Los check tienen su propia tasa de éxito, así que detectan «la respuesta fue rápida pero incorrecta». Los fallidos se cuentan aparte de la [[error-rate|tasa de errores]].`,
  },
  request: {
    title: 'Petición (un «test» en nGrinder)',
    summary: 'Una petición HTTP enviada por el script. Las estadísticas se guardan por nombre',
    body: `Una llamada como http.get o http.post en el script. Si le das nombre con la opción name, se cuentan [[tps|TPS]], [[mtt|tiempo de respuesta]] y [[error-rate|errores]] por nombre. nGrinder lo llamaba «test».

Sin nombre se usa «método + ruta». Si la ruta contiene un ID, como /users/123, el número de nombres crece sin fin, así que pon siempre name.`,
  },
  iteration: {
    title: 'Iteración',
    summary: 'Una ejecución completa de la función run() por un vuser',
    body: `Cada [[vuser|vuser]] repite el run() del script hasta que termina la prueba. Cada vuelta es una iteración y puede contener varias [[request|peticiones]].

Si la [[threshold|condición de fin]] es un número de iteraciones, cada vuser hace esa cantidad y termina.`,
  },
  vuser: {
    title: 'vuser (usuario virtual)',
    summary: 'Un usuario simulado que ejecuta el script a la vez que los demás',
    body: `Imita a un usuario real ejecutando el script en [[iteration|iteraciones]]. El número de vusers es «cuántas personas lo usan a la vez».

Los vusers no son lo mismo que el TPS. Mientras un vuser espera una respuesta o hace una pausa de [[think-time|tiempo de reflexión]], no envía nada. La relación está en la [[littles-law|ley de Little]].

Total de vusers = número de [[agent|agentes]] × vusers por agente. En sgrinder un vuser es una tarea asíncrona, así que un agente mueve miles sin problema. Reúne en un solo número los procesos × hilos de nGrinder.`,
  },
  'littles-law': {
    title: 'Ley de Little',
    summary: 'Usuarios simultáneos = TPS × (tiempo de respuesta + tiempo de reflexión)',
    body: `Fórmula básica de la teoría de colas. En pruebas de carga se lee así:

[[vuser|Vusers]] ocupados ≈ [[tps|TPS]] × ([[mtt|tiempo de respuesta]] + [[think-time|tiempo de reflexión]])

Por ejemplo, 100 vusers con una respuesta de 0,1 s y 0,9 s de reflexión dan unos 100 TPS. Si tienes un objetivo de TPS, úsala al revés para saber cuántos vusers necesitas.

Si añades vusers y el TPS no cambia, según la fórmula el tiempo de respuesta tuvo que crecer: el servidor ha llegado a la [[saturation|saturación]].`,
  },
  'think-time': {
    title: 'Tiempo de reflexión',
    summary: 'Pausa deliberada entre peticiones. sleep() en el script',
    body: `Los usuarios reales tardan en mirar una página antes de pulsar el siguiente botón. Se añade en el script con sleep(segundos).

Sin esta pausa, un vuser lanza peticiones sin parar, y con pocos [[vuser|vusers]] ya se obtiene un [[tps|TPS]] alto. No la pongas para medir el rendimiento máximo y ponla para imitar a «N usuarios reales». Consulta la [[littles-law|ley de Little]].`,
  },
  saturation: {
    title: 'Saturación',
    summary: 'Punto en que el servidor ya no puede procesar más y empiezan las colas',
    body: `El punto en que añadir [[vuser|vusers]] ya no sube el [[tps|TPS]] y solo alarga el [[mtt|tiempo de respuesta]] y el [[p95]]. El límite real del servidor está cerca.

En ese momento, la [[monitoring|monitorización del servidor de destino]] ayuda a encontrar el cuello de botella. La CPU al 100% apunta al cálculo. Si va lento con CPU de sobra, la causa suele ser una espera: base de datos, bloqueos o pool de conexiones.`,
  },
  'ramp-up': {
    title: 'Rampa de subida',
    summary: 'Añadir vusers por pasos en lugar de todos a la vez',
    body: `Si todos los [[vuser|vusers]] llegan de golpe, el servidor puede parecer peor de lo que es y cuesta saber con qué carga empezaron los problemas. La rampa añade vusers como una escalera.

• Vusers iniciales: con cuántos se empieza (por agente)
• Vusers que se añaden en cada paso: la altura de un escalón
• Intervalo entre pasos: la longitud de un escalón
• Espera inicial: cuánto esperar antes de iniciar los primeros vusers

Ver cómo cambian el [[tps|TPS]] y el [[p95]] en cada paso facilita encontrar el punto de [[saturation|saturación]].

nGrinder sube procesos e hilos por separado. En sgrinder un vuser es una tarea asíncrona ligera, así que solo sube el número de vusers.`,
  },
  slo: {
    title: 'Objetivos (SLO)',
    summary: 'Límites de tasa de errores, tiempo de respuesta y rendimiento que la prueba debe cumplir',
    body: `Service Level Objective: el listón que fijas antes de la prueba, como «tasa de errores del 1% o menos, [[p95]] de 300 ms o menos, [[tps|TPS]] medio de 1.000 o más».

La parte superior del informe y la página en directo comparan estos objetivos con los valores reales y muestran superado, aviso o no cumplido. Los campos vacíos no se evalúan. Las pruebas antiguas sin objetivos usan una tasa de errores del 1% o menos.

Si falla algún [[check]], el resultado es «Aviso» aunque se cumplan todos los objetivos.`,
  },
  threshold: {
    title: 'Condición de fin',
    summary: 'Si la prueba termina por tiempo o por número de iteraciones',
    body: `• Tiempo: termina tras el tiempo que fijes, como 10m o 1h30m. Es lo habitual.
• Iteraciones por vuser: termina cuando cada [[vuser|vuser]] ha hecho esa cantidad de [[iteration|iteraciones]]. Va bien para un trabajo fijo, como «crear 10.000 pedidos».

En ambos casos, las peticiones en curso al final solo se esperan durante el [[graceful-stop|graceful stop]].`,
  },
  agent: {
    title: 'Agente',
    summary: 'Máquina que genera la carga (ejecuta los vusers)',
    body: `Programa que inicia [[vuser|vusers]] y envía peticiones según le indica el [[controller|controlador]]. Si uno no basta, reparte la carga entre varios.

Si el propio agente está sobrecargado (CPU al 100%, red llena), el cuello de botella pasa a ser el agente y no el servidor, y los resultados son erróneos. Revisa siempre la [[monitoring|monitorización de los agentes]] durante una prueba.

Solo se usan los agentes aprobados por un administrador. Se pueden agrupar por [[region|región]].`,
  },
  controller: {
    title: 'Controlador',
    summary: 'Servidor que gestiona las pruebas y reparte el trabajo entre los agentes',
    body: `El servidor que hay detrás de esta página web. Guarda los [[script|scripts]]. Al iniciar una prueba, envía el script y los ajustes a los [[agent|agentes]] y reúne sus estadísticas en [[timeline|gráficos en directo]] e informes.`,
  },
  region: {
    title: 'Región',
    summary: 'Grupo de agentes por ubicación o red',
    body: `Por ejemplo, con [[agent|agentes]] en Seúl y Tokio, puedes elegir una región para probar por separado «usuarios de Tokio que acceden a un servidor en Seúl». Déjala vacía para usar agentes de todas las regiones.`,
  },
  'target-host': {
    title: 'Host con IP fija',
    summary: 'Dominio cuyas peticiones van a la IP que elijas',
    body: `Las peticiones a este dominio van a la IP que indiques, como una línea de un archivo hosts. La cabecera Host y la comprobación del certificado TLS siguen usando el nombre del dominio.

Úsalo para probar un servidor de preproducción, o uno solo detrás de un balanceador, sin cambiar el DNS de producción.`,
  },
  monitoring: {
    title: 'Monitorización',
    summary: 'CPU, memoria y red de los agentes durante la prueba',
    body: `Registra el uso de recursos de los [[agent|agentes]] en cada [[sampling-interval|intervalo de muestreo]].
• CPU: clavada en el 100% indica que el cuello de botella es el cálculo
• Memoria: una subida constante sugiere una fuga
• Red: bytes recibidos y enviados. En el límite de la línea, el [[mttfb|MTTFB]] sigue corto mientras crece el [[mtt|MTT]]

sgrinder todavía no monitoriza el servidor de destino. Durante la prueba, mira su CPU, memoria y red con tu propia herramienta.`,
  },
  bandwidth: {
    title: 'Bytes de respuesta',
    summary: 'Cantidad de datos de respuesta recibidos por segundo',
    body: `El tamaño total de los cuerpos de respuesta repartido por segundos. Cuando se acerca al límite de la red, el [[mtt|tiempo de respuesta]] crece aunque el servidor vaya bien. La señal es que el [[mttfb|MTTFB]] sigue corto.`,
  },
  'sampling-interval': {
    title: 'Intervalo de muestreo',
    summary: 'Cada cuántos segundos se recogen estadísticas y valores de monitorización',
    body: `1 segundo por defecto. Cada punto de un gráfico es un intervalo, y el [[tps|TPS]] y los [[percentile|percentiles]] se calculan por intervalo.

En pruebas de horas, entre 5 y 10 segundos reducen los datos, pero los picos cortos pueden verse planos.`,
  },
  'ignore-samples': {
    title: 'Muestras que se ignoran',
    summary: 'Deja los primeros intervalos fuera de las estadísticas finales (calentamiento)',
    body: `Al principio de una prueba el servidor va más lento de lo normal: las cachés están vacías, el código se está compilando (JIT) y se crean los pools de conexiones. Usa esto para dejar ese periodo fuera de las medias y los [[percentile|percentiles]] del informe.

Por ejemplo, 10 con un [[sampling-interval|intervalo de muestreo]] de 1 segundo omite los primeros 10 segundos. Los gráficos sí lo muestran.`,
  },
  'safe-distribution': {
    title: 'Iniciar agentes uno a uno (distribución segura)',
    summary: 'Inicia los agentes de forma escalonada en lugar de todos a la vez',
    body: `Si varios [[agent|agentes]] abren conexiones en el mismo instante, la avalancha puede causar errores que no ocurrirían en el uso real. Al activarlo, los agentes empiezan por turnos, con unos segundos de separación. Combinado con una [[ramp-up|rampa de subida]], la carga crece de forma más suave.`,
  },
  'too-many-errors': {
    title: 'Continuar pese a los errores',
    summary: 'No detiene la prueba automáticamente aunque la tasa de errores sea muy alta',
    body: `Por defecto la prueba se detiene cuando la [[error-rate|tasa de errores]] supera el 50% durante más de 10 segundos, para no seguir golpeando un servidor ya caído. Actívalo para reproducir una caída a propósito o observar una recuperación.`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: 'Cuánto esperar a las peticiones en curso cuando termina la prueba',
    body: `Cuando se acaba el tiempo o pulsas detener, no se inicia ninguna [[iteration|iteración]] nueva. Las peticiones ya enviadas disponen de este tiempo y luego se cortan. Así una prueba siempre termina, incluso con un servidor que no responde o un bucle infinito en el script.

El informe avisa si se cortaron iteraciones. Significa que las cifras del último intervalo pueden ser algo bajas.`,
  },
  timeout: {
    title: 'Tiempo límite por petición',
    summary: 'Una petición cuenta como fallida si no hay respuesta en este tiempo',
    body: `Lo máximo que se espera por una petición. Al superarlo se cuenta un [[error-kinds|error de timeout]]. Ponlo igual que en tu cliente real para medir con exactitud con qué frecuencia los usuarios verían un fallo.`,
  },
  param: {
    title: 'param',
    summary: 'Cadena que se pasa al script en cada prueba',
    body: `Sirve para cambiar un valor en cada prueba sin editar el [[script|script]]. El script la lee de la variable global param. Por ejemplo, el nombre del entorno de destino o un rango de ID de producto.`,
  },
  insecure: {
    title: 'Omitir verificación TLS',
    summary: 'Permite servidores HTTPS con certificado autofirmado',
    body: `Actívalo cuando un servidor de pruebas usa HTTPS sin un certificado válido. Déjalo desactivado en servidores de producción, o podrías pasar por alto problemas de certificados.`,
  },
  script: {
    title: 'Script',
    summary: 'Código Lua que dice qué hace un vuser',
    body: `Se escribe en [[lua|Lua]] 5.4. Lo único obligatorio es una función run(vu).
• options: número de [[vuser|vusers]] por defecto, duración, etc.
• init(vu): una vez al inicio para cada vuser (inicio de sesión, etc.)
• run(vu): lo que se repite en cada [[iteration|iteración]]

Envía [[request|peticiones]] con http.get/post, comprueba las respuestas con [[check]] y añade [[think-time|tiempo de reflexión]] con sleep. Cada guardado crea una [[revision|revisión]].`,
  },
  lua: {
    title: 'Lua',
    summary: 'Lenguaje de scripts pequeño y rápido que usan los scripts de sgrinder',
    body: `Su sintaxis sencilla es fácil de aprender. Crea variables con local, cierra los bloques con end y une cadenas con .. .

sgrinder da a cada [[vuser|vuser]] su propio entorno Lua, así que no se interfieren. Incluso un bucle infinito se detiene a la fuerza tras el [[graceful-stop|graceful stop]].`,
  },
  json: {
    title: 'JSON',
    summary: 'Formato de datos en texto que intercambian las API',
    body: `En un script, json.encode(tabla) crea el cuerpo de una petición y json.decode(res.body) lee una respuesta como tabla de Lua. Si la respuesta no es JSON, obtienes un [[script-error|error del script]].`,
  },
  validation: {
    title: 'Validación del script',
    summary: 'Una sola ejecución de prueba del script con 1 vuser',
    body: `Ejecuta init y run una vez con 1 [[vuser|vuser]] antes de aplicar carga, y muestra las peticiones, los estados de respuesta, los resultados de [[check]] y la salida de print. Detecta pronto [[script-error|errores del script]] como erratas y URL equivocadas. Sí envía peticiones reales al servidor de destino.`,
  },
  revision: {
    title: 'Revisión',
    summary: 'Número de versión que se añade cada vez que se guarda un script',
    body: `Sube con cada guardado: r1, r2, r3 … Una prueba registra la revisión con la que empezó, así que siempre sabes qué código ejecutó, aunque el script cambie después. También puedes abrir una revisión antigua y restaurarla.`,
  },
  resource: {
    title: 'Recurso',
    summary: 'Archivo que se usa junto a un script (como un CSV con cuentas)',
    body: `Un archivo CSV, JSON u otro subido a la misma carpeta que el [[script|script]]. Por ejemplo, guarda cuentas de acceso en users.csv y haz que cada [[vuser|vuser]] use una distinta.`,
  },
  schedule: {
    title: 'Ejecución programada',
    summary: 'Inicia una prueba automáticamente a una hora fijada',
    body: `Para ejecutar cuando no hay nadie, como de madrugada, o cuando hay poco tráfico. Las pruebas programadas aparecen en el filtro «Programada» de la lista y se pueden cancelar antes de que empiecen. Si a la hora de inicio no hay suficientes [[agent|agentes]], la prueba se marca como fallida.`,
  },
  timeline: {
    title: 'Gráfico temporal',
    summary: 'TPS, tiempo de respuesta, errores y vusers a lo largo del tiempo',
    body: `El eje horizontal es el tiempo desde que empezó la prueba y cada punto es un [[sampling-interval|intervalo de muestreo]]. Los cursores de todos los gráficos se mueven juntos, así que puedes comparar [[tps|TPS]], [[p95]], errores y [[vuser|vusers]] en el mismo instante.

Arrastra para ampliar y haz doble clic para verlo todo. «Ver como tabla» muestra las cifras originales.`,
  },
  'env-var': {
    title: 'Variable de entorno (env)',
    summary: 'Valor que se guarda fuera del script y se lee como env.BASE_URL',
    body: `Un valor que se guarda en la página de ajustes y no en el script. El script lo lee como \`env.NOMBRE\`.

Pon aquí lo que cambia entre preproducción y producción, como la dirección del servidor de destino (BASE_URL). Así el mismo [[script|script]] funciona contra otro servidor sin cambios. Cada prueba puede sustituirlo con el mismo nombre.

Marca los tokens y contraseñas como [[secret|secreto]].`,
  },
  secret: {
    title: 'Secreto',
    summary: 'Variable que hay que ocultar, como un token o una contraseña. Se guarda cifrada y se oculta en los resultados',
    body: `Una [[env-var|variable de entorno]] que no debe verse en pantalla ni en los resultados.

Se guarda cifrada en el controlador y la pantalla muestra solo sus dos últimos caracteres. Se envía a los [[agent|agentes]] solo al iniciar una prueba y, si el valor aparece en una [[error-sample|muestra de petición fallida]] o en un [[script-error|error del script]], se sustituye por ••••. Las cabeceras como Authorization y Cookie siempre se ocultan.`,
  },
  'data-file': {
    title: 'Archivo de datos (CSV)',
    summary: 'Archivo que da a cada vuser valores distintos, como una lista de cuentas',
    body: `Lee un CSV subido junto al script con \`data.csv("users.csv")\`. La primera línea contiene los nombres de las columnas.

- \`users:for_vu(vu)\`: una fila fija para cada vuser (el vuser 1 usa la fila 1). Para lo que no debe repetirse, como cuentas de acceso
- \`users:next()\`: la siguiente fila en cada llamada. Se reparte entre los [[agent|agentes]], así que las filas no se repiten
- \`users:random()\`: cualquier fila

El archivo se lee una vez por proceso y lo comparten todos los vusers. Queda fijado a su [[revision|revisión]] al guardar la prueba, así que cambiarlo después no afecta a las pruebas terminadas.`,
  },
  'load-model': {
    title: 'Modelo de carga',
    summary: 'Si se fija el número de usuarios simultáneos o las peticiones por segundo',
    body: `Usuarios simultáneos fijos (modelo cerrado): N [[vuser|vusers]] inician su siguiente [[iteration|iteración]] en cuanto termina la anterior. Si el servidor se ralentiza, se envía menos automáticamente. Encaja con «¿Y si 1.000 personas lo usan a la vez?».

Peticiones por segundo fijas ([[arrival-rate|tasa de llegada]], modelo abierto): inicia cada segundo la cantidad fijada de iteraciones por lento que vaya el servidor. Encaja con objetivos como «¿Aguanta 500 por segundo?» y evita la ilusión de que los resultados mejoran porque el servidor se ralentizó ([[coordinated-omission|omisión coordinada]]).`,
  },
  'arrival-rate': {
    title: 'Tasa de llegada (iteraciones iniciadas por segundo)',
    summary: 'Cuántas veces por segundo empieza el escenario, sea cual sea la velocidad del servidor',
    body: `El valor que se fija en «Peticiones por segundo» del [[load-model|modelo de carga]]. Un run() del script es una iteración, así que con 2 peticiones en run() el número real de peticiones es el doble.

Los [[vuser|vusers]] son los trabajadores (máximos) que ejecutan esas iteraciones. Calcula cuántos necesitas con la [[littles-law|ley de Little]]: iteraciones por segundo × segundos por iteración. Con 0,5 s por iteración y 200 por segundo son 100, o unos 150 con algo de margen.

Las iteraciones que no pudieron empezar porque todos estaban ocupados se cuentan como [[dropped-iterations|iteraciones descartadas]].`,
  },
  'dropped-iterations': {
    title: 'Iteraciones descartadas',
    summary: 'Iteraciones que no pudieron empezar en una prueba de tasa de llegada porque no había vusers libres',
    body: `Número de iteraciones de una prueba de [[arrival-rate|tasa de llegada]] que no pudieron empezar porque ningún [[vuser|vuser]] estaba libre en el momento previsto.

Se descartan en lugar de ponerse en cola y enviarse tarde, porque el tiempo de respuesta de una petición tardía oculta lo que esperó de verdad ([[coordinated-omission|omisión coordinada]]).

Si no es 0, no se envió toda la carga prevista. Añade vusers o [[agent|agentes]]. Si ocurrió porque el servidor se ralentizó, eso ya es un resultado.`,
  },
  'coordinated-omission': {
    title: 'Omisión coordinada',
    summary: 'Cuando el servidor se ralentiza se envían menos peticiones y el tiempo lento desaparece de las estadísticas',
    body: `En una prueba con un número fijo de [[vuser|vusers]], si el servidor se congela un segundo, los vusers tampoco pueden enviar peticiones nuevas durante ese segundo. La espera de las peticiones que «deberían haberse enviado» no está en las estadísticas, así que la latencia de cola, como el [[p99]], parece mejor de lo que es.

Si quieres saber qué viven los usuarios «a N peticiones por segundo», usa el modelo de [[arrival-rate|tasa de llegada]]. En él, sgrinder no pone en cola las peticiones tardías, sino que las cuenta como [[dropped-iterations|iteraciones descartadas]].`,
  },
  'auto-stop': {
    title: 'Parada automática si no se cumple un objetivo',
    summary: 'Detiene la prueba si la tasa de errores o el p95 siguen sin cumplir su objetivo',
    body: `El controlador detiene la prueba cuando la [[error-rate|tasa de errores]] o el [[p95]] de los últimos N segundos no cumple su [[slo|objetivo]]. Mira toda la ventana (al menos 20 peticiones) para que uno o dos valores atípicos no detengan la prueba.

Es una red de seguridad para no tumbar un servidor de producción por error y ahorra esperar a una prueba que ya ha fallado. No usa el TPS medio mínimo, porque es bajo de forma natural durante la [[ramp-up|rampa de subida]].`,
  },
  baseline: {
    title: 'Ejecución de referencia',
    summary: 'Ejecución con la que se comparan las demás del mismo script',
    body: `Usa como referencia un resultado anterior a un ajuste o a una versión, y los informes de otras pruebas con el mismo [[script|script]] mostrarán el cambio respecto a él. Cada script puede tener una.

Sin referencia, una ejecución se compara con la inmediatamente anterior. Para ver varias en paralelo, elige de 2 a 4 en la lista de pruebas y haz clic en «Comparar».`,
  },
  'error-sample': {
    title: 'Muestra de petición fallida',
    summary: 'Guarda unas pocas peticiones fallidas y sus respuestas por cada tipo de error',
    body: `«HTTP 500, 3.000 veces» no dice cuál es la causa. Por cada nombre de petición y tipo de error, sgrinder guarda las cabeceras y los cuerpos (hasta 4 KB) de las 5 primeras peticiones y respuestas, hasta 200 en total.

Si además pasas la respuesta a [[check]] (\`check(ok, "nombre", res)\`), también se guardan las respuestas con estado 200 pero contenido incorrecto.

Las cabeceras Authorization y Cookie y los [[secret|secretos]] se ocultan. «Copiar como curl» permite repetir la misma petición desde un terminal.`,
  },
  'agent-saturation': {
    title: 'Saturación del agente',
    summary: 'La CPU del generador de carga está al límite, así que no se puede confiar en las mediciones',
    body: `Cuando la CPU de un [[agent|agente]] supera el 90%, no puede enviar peticiones a tiempo y registra tarde las respuestas. Los tiempos de respuesta parecen largos aunque el servidor no tenga la culpa.

Añade agentes o reduce los [[vuser|vusers]] por agente. La página en directo y el informe muestran un aviso.`,
  },
  cidr: {
    title: 'Rango (CIDR)',
    summary: 'Forma de escribir un rango de direcciones. 10.0.1.0/24 son las 256 direcciones de 10.0.1.0 a 10.0.1.255',
    body: `Escribe un rango de direcciones IP como «primera dirección/longitud del prefijo». Cuanto mayor es el número tras la barra, menor es el rango. /24 son 256 direcciones y /22 son 1.024.

La [[discovery|búsqueda de servidores cercanos]] solo cubre rangos privados (10.x, 172.16–31.x, 192.168.x) no mayores que /22. Las subredes VPC de AWS, GCP y NCP también suelen usarlos.`,
  },
  discovery: {
    title: 'Búsqueda de servidores cercanos',
    summary: 'Un agente encuentra servidores HTTP en la misma red privada y sugiere destinos y scripts',
    body: `Un [[agent|agente]] sondea despacio los puertos web (80, 443, 8080, etc.) y algunos de bases de datos de su propio [[cidr|rango]] de red, unos 50 por segundo, y lee la página de inicio, la comprobación de estado (/health, etc.) y el [[openapi|documento OpenAPI]] de los servidores que responden. No usa API de la nube, así que funciona igual en AWS, GCP, NCP o cualquier otro sitio.

Las herramientas de seguridad pueden ver el sondeo de puertos como un ataque, por eso está desactivada por defecto y, aun activada, pide confirmar el rango en cada búsqueda. Prueba solo los servidores que tengas permiso para someter a carga, aunque la búsqueda los haya encontrado.`,
  },
  'ip-address': {
    title: 'Dirección IP',
    summary: 'El número que indica con qué equipo de la red hablar',
    body: `Cada equipo de una red tiene una dirección, como 192.168.0.23. Piensa en la dirección de un edificio: una petición primero tiene que encontrar el correcto.

Las que empiezan por 10, 172.16–31 o 192.168 son privadas: solo funcionan dentro de tu red. 127.0.0.1 siempre significa «este mismo equipo».`,
  },
  port: {
    title: 'puerto',
    summary: 'Una puerta numerada de un equipo. Cada servidor espera detrás de la suya',
    body: `Un equipo puede ejecutar muchos servidores. El número de puerto, de 1 a 65535, indica para cuál es una petición. Si la [[ip-address|dirección IP]] es el edificio, el puerto es la puerta.

Los servidores web suelen usar 80 (HTTP) y 443 (HTTPS), y los de desarrollo 3000, 5000 u 8080. Un puerto está «abierto» cuando un programa escucha en él. Las puertas que nadie necesita desde fuera es mejor cerrarlas con un [[firewall|firewall]].`,
  },
  tls: {
    title: 'Cifrado (TLS)',
    summary: 'Sella la conversación para que nadie pueda leerla por el camino. La s de https',
    body: `Sin TLS, una petición viaja como una postal: cualquiera en el camino puede leerla, incluidas las contraseñas. Con TLS viaja en un sobre cerrado. Lo usan las direcciones que empiezan por https://.

Preparar TLS cuesta al servidor un poco de trabajo en cada conexión nueva, así que también se nota en una prueba de carga.`,
  },
  firewall: {
    title: 'Firewall',
    summary: 'Un guardia que decide quién puede llamar a qué puerta',
    body: `Deja pasar o bloquea conexiones según la dirección y el [[port|puerto]]. Tu equipo y tu router tienen uno, y en la nube suele llamarse grupo de seguridad.

Abre solo lo que otros necesitan, por ejemplo el 443 de un servidor web. Deja que a las bases de datos y a las páginas de administración solo accedan los servidores que las usan.`,
  },
  openapi: {
    title: 'Documento OpenAPI (Swagger)',
    summary: 'Documento JSON que enumera las API de un servidor y sus formatos de entrada',
    body: `Documentación de API que generan automáticamente frameworks como Spring con springdoc (/v3/api-docs) o FastAPI (/openapi.json). La [[discovery|búsqueda de servidores cercanos]] elige de este documento los endpoints GET que no necesitan datos para crear un script sugerido.`,
  },
}
