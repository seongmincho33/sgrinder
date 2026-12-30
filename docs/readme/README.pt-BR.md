# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Português** | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Testes de carga HTTP distribuídos, com números confiáveis e no hardware que você já tem.**

O sgrinder é uma ferramenta de testes de carga escrita em Rust. Você escreve os testes em Lua, executa pela linha de comando, por uma interface de terminal (TUI) ou por uma interface web com vários agentes, e acompanha os resultados ao vivo. Ele é inspirado no [nGrinder](https://github.com/naver/ngrinder).

![Relatório de um teste concluído na interface web: todas as metas cumpridas, média de 2.595 requisições por segundo, p95 de 74,2 ms](../images/report.png)

Prefere ficar no terminal? O `sgrinder tui` não precisa de navegador, então também funciona por SSH:

![Um teste em execução na interface de terminal: requisições por segundo, tempos de resposta, requisições com falha e usuários virtuais, ao vivo](../images/tui.png)

## Por que usar o sgrinder

- **Preciso.** Em nossos testes, todas as requisições e todos os erros informados pelo sgrinder bateram com a contagem do próprio servidor. A latência ficou a cerca de 0,3 ms da medida pelo servidor, mesmo com 400 usuários virtuais enviando sem pausa.
- **Leve.** Com 100 usuários virtuais em velocidade máxima em um único núcleo, ele usou 22 MB de memória. Não há JVM para instalar nem ajustar.
- **Os testes sempre terminam.** Nem um servidor que não responde nem um script preso em um loop conseguem segurar um teste aberto. Se um agente perde a conexão com o controlador, ele para de enviar carga.
- **Falha cedo e com clareza.** Se a preparação de um teste continua falhando, o teste para logo. Erros de conexão, tempos limite, erros HTTP e erros de script são contados separadamente.
- **Percentis de verdade.** Os agentes enviam histogramas completos e o controlador os combina, então p95 e p99 nunca são médias de médias.

## Comparação com outras ferramentas

Em 2026-12-26, executamos os mesmos cenários com o sgrinder e o [Gatling](https://gatling.io) na mesma máquina de 4 núcleos. Os dois abriram uma conexão por usuário virtual.

| | sgrinder | Gatling |
|---|---|---|
| Latência p99 com 400 usuários (medida pelo servidor: 100,01 ms) | **100,22 ms** | 101 ms |
| Tempo de CPU, 2.000 usuários por 60 s | **5,6 s** | 19,3 s |
| Memória, 2.000 usuários | **141 MB** | 244 MB |
| Tempo de CPU, 10.000 usuários por 60 s | **25 s** | 41 s |
| Memória, 10.000 usuários | 594 MB | **386 MB** |
| Requisições por segundo em um núcleo, após aquecimento | 75.361 | 76.613 |

A vazão máxima por núcleo é um empate: a diferença está dentro do erro de medição. Quando os usuários fazem pausas entre as requisições, como pessoas reais, o sgrinder precisa de menos CPU. O Gatling usa menos memória com 10.000 usuários.

Estes números são do commit `2d35631` do sgrinder, compilado com `scripts/build-pgo.sh`, como os downloads para Linux e macOS posteriores à versão 0.3.0. Com um simples `cargo build --release`, a vazão máxima é cerca de 10% menor. Também comparamos uma versão anterior com k6, JMeter e Locust. [Detalhes e limites das medições (em inglês)](../benchmarks.md)

## Início rápido

### Instale e comece

Linux ou macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

A interface web abre em <http://localhost:7777> com um agente pronto para uso. Só o seu próprio computador tem acesso. A instalação não exige permissão de administrador. Se `sgrinder` não for encontrado, abra um novo terminal ou siga a dica exibida pelo instalador.

É seu primeiro teste de carga? Clique em **Começar o tutorial** na página inicial. Ele guia você em cerca de 5 minutos e não precisa de chave de API.

### Agentes em outros computadores

Se um computador só não gera carga suficiente, instale o sgrinder em outros da mesma forma. Use aqui o endereço do primeiro computador:

```bash
sgrinder start --listen 0.0.0.0:7777                 # o primeiro computador
sgrinder agent --controller http://192.168.0.10:7777 # cada um dos outros computadores
```

Depois, aprove cada agente novo na tela **Agentes**. O [guia (em inglês)](../guide.md#agents-on-other-servers) mostra como dispensar isso com uma chave compartilhada.

O controlador ainda não tem login. Deixe a porta 7777 acessível apenas em uma rede confiável.

### Linha de comando

Instale o sgrinder como mostrado acima e salve isto como `first.lua`:

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

Depois, inicie um servidor de prática em um terminal e teste-o a partir de outro com 200 usuários virtuais por um minuto:

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

Prefere uma tela no terminal? Com `sgrinder tui` você escolhe um script, acompanha os números ao vivo e lê o relatório. Ele inclui um teste de prática, então dá para experimentar sem escrever nada.

Para compilar a partir do código-fonte, você precisa do [Rust](https://rustup.rs) e de um compilador C: `cargo build --release`.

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
sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Adicione `--rate 500` para iniciar 500 iterações por segundo, por mais lento que o servidor fique. Veja a [referência de scripts (em inglês)](../guide.md#scripts-lua-54).

## O que ele oferece

- **Interface web:** editor de scripts com revisões, gráficos ao vivo, relatórios, execuções agendadas e comparação de execuções lado a lado.
- **Interface de terminal (TUI):** prepare um teste, acompanhe ao vivo e leia o relatório com `sgrinder tui`. O teste roda na máquina em que você está, e a tela está em inglês ou coreano. [Mais no guia (em inglês)](../guide.md#terminal-ui)
- **Aprovado ou reprovado:** defina metas de taxa de erros e p95 e pare o teste automaticamente quando elas não forem cumpridas.
- **Importação de scripts:** comece com uma URL, um comando `curl` ou um arquivo HAR.
- **Agentes simples:** os agentes só abrem conexões de saída para o controlador, então funcionam atrás de NAT e firewalls sem portas abertas.
- **IA, se você quiser:** um assistente que usa a sua chave da API do Claude e um servidor MCP para ferramentas como Claude Code e Cursor. Uma pessoa precisa aprovar qualquer ação que envie tráfego.

## Situação atual

O sgrinder é um projeto jovem, então experimente primeiro em um ambiente de staging. Ainda não estão disponíveis:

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
