# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | **Español** | [Português](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Pruebas de carga HTTP distribuidas, con cifras fiables y en el hardware que ya tienes.**

sgrinder es una herramienta de pruebas de carga escrita en Rust. Escribes las pruebas en Lua, las ejecutas desde la línea de comandos, una interfaz de terminal (TUI) o una interfaz web con varios agentes, y ves los resultados en directo. Está inspirada en [nGrinder](https://github.com/naver/ngrinder).

![Informe de una prueba terminada en la interfaz web: todos los objetivos cumplidos, 2.595 peticiones por segundo de media, p95 de 74,2 ms](../images/report.png)

¿Prefieres quedarte en la terminal? `sgrinder tui` no necesita navegador, así que también funciona por SSH:

![Una prueba en curso en la interfaz de terminal: peticiones por segundo, tiempos de respuesta, peticiones fallidas y usuarios virtuales, en directo](../images/tui.png)

## Por qué sgrinder

- **Precisa.** En nuestras pruebas, todas las peticiones y errores que informó sgrinder coincidieron con el recuento del propio servidor. La latencia se mantuvo a unos 0,3 ms de la medida por el servidor, incluso con 400 usuarios virtuales enviando sin pausa.
- **Ligera.** Con 100 usuarios virtuales a toda velocidad en un solo núcleo, usó 22 MB de memoria. No hay ninguna JVM que instalar ni ajustar.
- **Las pruebas siempre terminan.** Ni un servidor que no responde ni un script atascado en un bucle pueden dejar una prueba abierta. Si un agente pierde la conexión con el controlador, deja de enviar carga.
- **Falla pronto y con claridad.** Si la preparación de una prueba falla una y otra vez, la prueba se detiene enseguida. Los errores de conexión, los tiempos de espera agotados, los errores HTTP y los errores de script se cuentan por separado.
- **Percentiles reales.** Los agentes envían histogramas completos y el controlador los combina, así que p95 y p99 nunca son promedios de promedios.

## Comparación con otras herramientas

El 2026-12-26 ejecutamos los mismos escenarios con sgrinder y [Gatling](https://gatling.io) en la misma máquina de 4 núcleos. Ambos abrieron una conexión por usuario virtual.

| | sgrinder | Gatling |
|---|---|---|
| Latencia p99 con 400 usuarios (medida por el servidor: 100,01 ms) | **100,22 ms** | 101 ms |
| Tiempo de CPU, 2.000 usuarios durante 60 s | **5,6 s** | 19,3 s |
| Memoria, 2.000 usuarios | **141 MB** | 244 MB |
| Tiempo de CPU, 10.000 usuarios durante 60 s | **25 s** | 41 s |
| Memoria, 10.000 usuarios | 594 MB | **386 MB** |
| Peticiones por segundo en un núcleo, tras el calentamiento | 75.361 | 76.613 |

El rendimiento máximo por núcleo es un empate: la diferencia está dentro del error de medición. Cuando los usuarios hacen pausas entre peticiones, como las personas reales, sgrinder necesita menos CPU. Gatling usa menos memoria con 10.000 usuarios.

Estas cifras corresponden al commit `2d35631` de sgrinder, compilado con `scripts/build-pgo.sh`, igual que las descargas para Linux y macOS posteriores a la versión 0.3.0. Con un simple `cargo build --release`, el rendimiento máximo es cerca de un 10 % menor. También comparamos una versión anterior con k6, JMeter y Locust. [Detalles y límites de las mediciones (en inglés)](../benchmarks.md)

## Inicio rápido

### Instala y empieza

Linux o macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

La interfaz web se abre en <http://localhost:7777> con un agente listo para usar. Solo se puede acceder desde tu propio equipo. La instalación no necesita permisos de administrador. Si no se encuentra `sgrinder`, abre una terminal nueva o sigue la indicación que mostró el instalador.

¿Es tu primera prueba de carga? Pulsa **Empezar el tutorial** en la página de inicio. Te guía en unos 5 minutos y no necesita clave de API.

### Agentes en otros equipos

Si un solo equipo no genera carga suficiente, instala sgrinder en otros de la misma forma. Usa aquí la dirección del primer equipo:

```bash
sgrinder start --listen 0.0.0.0:7777                 # el primer equipo
sgrinder agent --controller http://192.168.0.10:7777 # cada uno de los demás equipos
```

Después, aprueba cada agente nuevo en la pantalla **Agentes**. La [guía (en inglés)](../guide.md#agents-on-other-servers) explica cómo evitarlo con una clave compartida.

El controlador todavía no tiene inicio de sesión. Abre el puerto 7777 solo en una red de confianza.

### Línea de comandos

Instala sgrinder como se indica arriba y guarda esto como `first.lua`:

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

Después, inicia un servidor de práctica en una terminal y pruébalo desde otra con 200 usuarios virtuales durante un minuto:

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

¿Prefieres una pantalla en la terminal? Con `sgrinder tui` eliges un script, ves los números en directo y lees el informe. Incluye una prueba de práctica, así que puedes probarlo sin escribir nada.

Para compilar desde el código fuente necesitas [Rust](https://rustup.rs) y un compilador de C: `cargo build --release`.

## Escribe una prueba

`init` se ejecuta una vez por usuario virtual y `run` se repite hasta que termina la prueba. Si pasas la respuesta a `check`, las respuestas fallidas se guardan como muestras.

```lua
options = { vusers = 50, duration = "30s", ramp_up = "5s" }

local users = data.csv("users.csv")          -- columns: id,password

function init(vu)                            -- once per virtual user
  vu.user = users:for_vu(vu)
end

function run(vu)                             -- repeated until the test ends
  local res = http.post(env.BASE_URL .. "/login", json.encode(vu.user), {
    name = "login",
    headers = { ["content-type"] = "application/json" },
  })
  check(res.status == 200, "login ok", res)  -- failed responses are kept as samples
  sleep(1)
end
```

```bash
sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Añade `--rate 500` para iniciar 500 iteraciones por segundo, por muy lento que se vuelva el servidor. Consulta la [referencia de scripts (en inglés)](../guide.md#scripts-lua-54).

## Qué incluye

- **Interfaz web:** editor de scripts con revisiones, gráficos en directo, informes, ejecuciones programadas y comparación de ejecuciones en paralelo.
- **Interfaz de terminal (TUI):** prepara una prueba, síguela en directo y lee el informe con `sgrinder tui`. La prueba se ejecuta en la máquina en la que estás, y la pantalla está en inglés o coreano. [Más en la guía (en inglés)](../guide.md#terminal-ui)
- **Aprobado o fallido:** fija objetivos de tasa de errores y p95, y detén la prueba automáticamente si no se cumplen.
- **Importación de scripts:** empieza desde una URL, un comando `curl` o un archivo HAR.
- **Agentes sencillos:** los agentes solo abren conexiones salientes hacia el controlador, así que funcionan detrás de NAT y cortafuegos sin puertos abiertos.
- **IA, si la quieres:** un asistente que usa tu clave de la API de Claude y un servidor MCP para herramientas como Claude Code y Cursor. Una persona debe aprobar cualquier acción que envíe tráfico.

## Estado del proyecto

sgrinder es un proyecto joven, así que pruébalo primero en un entorno de staging. Todavía no incluye:

- protocolos distintos de HTTP/1.1 (como HTTP/2, gRPC y WebSocket)
- cuentas de usuario y permisos
- monitorización del servidor de destino
- exportación a Prometheus

## Más información

- [Guía (en inglés)](../guide.md): despliegue, configuración, referencia de scripts, IA y MCP
- [Mediciones (en inglés)](../benchmarks.md): método, resultados completos y dónde ganan otras herramientas

¿Has encontrado un error, una cifra incorrecta o una traducción poco natural? [Abre un issue](https://github.com/seongmincho33/sgrinder/issues) en cualquier idioma.

¿Quieres ayudar? Todo el mundo es bienvenido: consulta [CONTRIBUTING.md](../../CONTRIBUTING.md) (en inglés). Informa de los problemas de seguridad [en privado](../../SECURITY.md).

Prueba solo sistemas que sean tuyos o para los que tengas permiso.

## Licencia

[Apache License 2.0](../../LICENSE)
