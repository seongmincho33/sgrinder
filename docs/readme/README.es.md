# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | **Español** | [Português](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Pruebas de carga HTTP distribuidas, con cifras fiables y en el hardware que ya tienes.**

sgrinder es una herramienta de pruebas de carga escrita en Rust. Escribes las pruebas en Lua, las ejecutas con un solo binario o desde una interfaz web con varios agentes, y ves los resultados en directo. Está inspirada en [nGrinder](https://github.com/naver/ngrinder).

![Informe de una prueba terminada en la interfaz web: todos los objetivos cumplidos, 2.595 peticiones por segundo de media, p95 de 74,2 ms](../images/report.png)

## Por qué sgrinder

- **Precisa.** En nuestras pruebas, todas las peticiones y errores que informó sgrinder coincidieron con el recuento del propio servidor. La latencia se mantuvo a unos 0,3 ms de la medida por el servidor, incluso con 400 usuarios virtuales enviando sin pausa.
- **Ligera.** Con 100 usuarios virtuales a toda velocidad en un solo núcleo, usó 26 MB de memoria. No hay ninguna JVM que instalar ni ajustar.
- **Las pruebas siempre terminan.** Ni un servidor que no responde ni un script atascado en un bucle pueden dejar una prueba abierta. Si un agente pierde la conexión con el controlador, deja de enviar carga.
- **Falla pronto y con claridad.** Si la preparación de una prueba falla una y otra vez, la prueba se detiene enseguida. Los errores de conexión, los tiempos de espera agotados, los errores HTTP y los errores de script se cuentan por separado.
- **Percentiles reales.** Los agentes envían histogramas completos y el controlador los combina, así que p95 y p99 nunca son promedios de promedios.

## Comparación con otras herramientas

El 2026-12-18 ejecutamos el mismo escenario con cinco herramientas en la misma máquina de 4 núcleos. En peticiones por segundo, más es mejor; en p99, gana el valor más cercano al real; en lo demás, menos es mejor.

| | sgrinder | Gatling | k6 | JMeter | Locust |
|---|---|---|---|---|---|
| Latencia p99 con 400 usuarios (valor real: 100 ms) | **100,35 ms** | 103 ms | 115,16 ms | 104 ms | **100 ms** |
| Tiempo de CPU, 2.000 usuarios durante 60 s | **13,3 s** | 18,7 s | 19,9 s | 28,5 s | 19,4 s |
| Memoria, 100 usuarios a toda velocidad | **26 MB** | 260 MB | 217 MB | 789 MB | 57 MB |
| Peticiones por segundo en un núcleo | 24.345 | **60.819** | 12.627 | 12.636 | 8.920 |
| Memoria, 10.000 usuarios | 1.609 MB | **429 MB** | 2.586 MB | 2.196 MB | 445 MB |

Gatling va por delante en rendimiento por núcleo y en memoria con 10.000 usuarios. Estas cifras corresponden al commit `f27a022` de sgrinder. Desde entonces, la memoria con 10.000 usuarios se ha reducido a cerca de la mitad, y seguimos mejorando el motor. [Detalles y límites de las mediciones (en inglés)](../benchmarks.md)

## Inicio rápido

### Interfaz web con Docker

Necesitas Docker con Compose.

```bash
git clone https://github.com/seongmincho33/sgrinder.git
cd sgrinder
docker compose --profile demo up -d --build --scale agent=3
```

Abre <http://localhost:7777>, crea una prueba con el script `examples/basic.lua` e iníciala. El perfil demo incluye un servidor de práctica, así que puedes probarlo todo sin tocar un sistema real.

¿Es tu primera prueba de carga? Pulsa **Empezar el tutorial** en la página de inicio. Te guía en unos 5 minutos y no necesita clave de API.

El controlador todavía no tiene inicio de sesión. Abre el puerto 7777 solo en una red de confianza.

### Línea de comandos

Necesitas [Rust](https://rustup.rs) y un compilador de C. En este ejemplo, la primera terminal inicia un servidor de práctica y la segunda lo prueba con 200 usuarios virtuales durante un minuto.

```bash
cargo build --release

# Terminal 1: a practice server
./target/release/sgrinder target

# Terminal 2: 200 virtual users for one minute
./target/release/sgrinder run examples/basic.lua -u 200 -d 1m --ramp-up 10s --out report.json
```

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
./target/release/sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Añade `--rate 500` para iniciar 500 iteraciones por segundo, por muy lento que se vuelva el servidor. Consulta la [referencia de scripts (en inglés)](../guide.md#scripts-lua-54).

## Qué incluye

- **Interfaz web:** editor de scripts con revisiones, gráficos en directo, informes, ejecuciones programadas y comparación de ejecuciones en paralelo.
- **Aprobado o fallido:** fija objetivos de tasa de errores y p95, y detén la prueba automáticamente si no se cumplen.
- **Importación de scripts:** empieza desde una URL, un comando `curl` o un archivo HAR.
- **Agentes sencillos:** los agentes solo abren conexiones salientes hacia el controlador, así que funcionan detrás de NAT y cortafuegos sin puertos abiertos.
- **IA, si la quieres:** un asistente que usa tu clave de la API de Claude y un servidor MCP para herramientas como Claude Code y Cursor. Una persona debe aprobar cualquier acción que envíe tráfico.

## Estado del proyecto

sgrinder es un proyecto joven (versión 0.1.0), así que pruébalo primero en un entorno de staging. Todavía no incluye:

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
