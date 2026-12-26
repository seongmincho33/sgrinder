# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Português** | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Testes de carga HTTP distribuídos, com números confiáveis e no hardware que você já tem.**

O sgrinder é uma ferramenta de testes de carga escrita em Rust. Você escreve os testes em Lua, executa com um único binário ou por uma interface web com vários agentes, e acompanha os resultados ao vivo. Ele é inspirado no [nGrinder](https://github.com/naver/ngrinder).

![Relatório de um teste concluído na interface web: todas as metas cumpridas, média de 2.595 requisições por segundo, p95 de 74,2 ms](../images/report.png)

## Por que usar o sgrinder

- **Preciso.** Em nossos testes, todas as requisições e todos os erros informados pelo sgrinder bateram com a contagem do próprio servidor. A latência ficou a cerca de 0,3 ms da medida pelo servidor, mesmo com 400 usuários virtuais enviando sem pausa.
- **Leve.** Com 100 usuários virtuais em velocidade máxima em um único núcleo, ele usou 26 MB de memória. Não há JVM para instalar nem ajustar.
- **Os testes sempre terminam.** Nem um servidor que não responde nem um script preso em um loop conseguem segurar um teste aberto. Se um agente perde a conexão com o controlador, ele para de enviar carga.
- **Falha cedo e com clareza.** Se a preparação de um teste continua falhando, o teste para logo. Erros de conexão, tempos limite, erros HTTP e erros de script são contados separadamente.
- **Percentis de verdade.** Os agentes enviam histogramas completos e o controlador os combina, então p95 e p99 nunca são médias de médias.

## Comparação com outras ferramentas

Em 2026-12-18, executamos o mesmo cenário com cinco ferramentas na mesma máquina de 4 núcleos. Em requisições por segundo, maior é melhor; em p99, vence o valor mais próximo do real; no restante, menor é melhor.

| | sgrinder | Gatling | k6 | JMeter | Locust |
|---|---|---|---|---|---|
| Latência p99 com 400 usuários (valor real: 100 ms) | **100,35 ms** | 103 ms | 115,16 ms | 104 ms | **100 ms** |
| Tempo de CPU, 2.000 usuários por 60 s | **13,3 s** | 18,7 s | 19,9 s | 28,5 s | 19,4 s |
| Memória, 100 usuários em velocidade máxima | **26 MB** | 260 MB | 217 MB | 789 MB | 57 MB |
| Requisições por segundo em um núcleo | 24.345 | **60.819** | 12.627 | 12.636 | 8.920 |
| Memória, 10.000 usuários | 1.609 MB | **429 MB** | 2.586 MB | 2.196 MB | 445 MB |

O Gatling está à frente em vazão por núcleo e em memória com 10.000 usuários. Estes números são do commit `f27a022` do sgrinder. Desde então, o uso de memória com 10.000 usuários caiu para cerca da metade, e continuamos melhorando o motor. [Detalhes e limites das medições (em inglês)](../benchmarks.md)

## Início rápido

### Interface web com Docker

Você precisa do Docker com Compose.

```bash
git clone https://github.com/seongmincho33/sgrinder.git
cd sgrinder
docker compose --profile demo up -d --build --scale agent=3
```

Abra <http://localhost:7777>, crie um teste com o script `examples/basic.lua` e inicie. O perfil demo inclui um servidor de prática, então você pode experimentar tudo sem tocar em um sistema real.

É seu primeiro teste de carga? Clique em **Começar o tutorial** na página inicial. Ele guia você em cerca de 5 minutos e não precisa de chave de API.

O controlador ainda não tem login. Deixe a porta 7777 acessível apenas em uma rede confiável.

### Linha de comando

Você precisa do [Rust](https://rustup.rs) e de um compilador C. Neste exemplo, o primeiro terminal inicia um servidor de prática e o segundo o testa com 200 usuários virtuais por um minuto.

```bash
cargo build --release

# Terminal 1: a practice server
./target/release/sgrinder target

# Terminal 2: 200 virtual users for one minute
./target/release/sgrinder run examples/basic.lua -u 200 -d 1m --ramp-up 10s --out report.json
```

## Escreva um teste

`init` é executado uma vez por usuário virtual, e `run` se repete até o teste terminar. Se você passar a resposta para `check`, as respostas com falha são guardadas como amostras.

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

Adicione `--rate 500` para iniciar 500 iterações por segundo, por mais lento que o servidor fique. Veja a [referência de scripts (em inglês)](../guide.md#scripts-lua-54).

## O que ele oferece

- **Interface web:** editor de scripts com revisões, gráficos ao vivo, relatórios, execuções agendadas e comparação de execuções lado a lado.
- **Aprovado ou reprovado:** defina metas de taxa de erros e p95 e pare o teste automaticamente quando elas não forem cumpridas.
- **Importação de scripts:** comece com uma URL, um comando `curl` ou um arquivo HAR.
- **Agentes simples:** os agentes só abrem conexões de saída para o controlador, então funcionam atrás de NAT e firewalls sem portas abertas.
- **IA, se você quiser:** um assistente que usa a sua chave da API do Claude e um servidor MCP para ferramentas como Claude Code e Cursor. Uma pessoa precisa aprovar qualquer ação que envie tráfego.

## Situação atual

O sgrinder é um projeto jovem (versão 0.1.0), então experimente primeiro em um ambiente de staging. Ainda não estão disponíveis:

- protocolos além do HTTP/1.1 (como HTTP/2, gRPC e WebSocket)
- contas de usuário e permissões
- monitoramento do servidor de destino
- exportação para o Prometheus

## Saiba mais

- [Guia (em inglês)](../guide.md): implantação, configurações, referência de scripts, IA e MCP
- [Medições (em inglês)](../benchmarks.md): método, resultados completos e onde outras ferramentas vencem

Encontrou um bug, um número errado ou uma tradução estranha? [Abra uma issue](https://github.com/seongmincho33/sgrinder/issues) em qualquer idioma.

Quer ajudar? Todos são bem-vindos: veja [CONTRIBUTING.md](../../CONTRIBUTING.md) (em inglês). Relate problemas de segurança [de forma privada](../../SECURITY.md).

Teste apenas sistemas que sejam seus ou que você tenha permissão para testar.

## Licença

[Apache License 2.0](../../LICENSE)
