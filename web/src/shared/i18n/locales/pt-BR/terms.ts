import type { TermTexts } from '../../types'

export const terms: TermTexts = {
  tps: {
    title: 'TPS (transações por segundo)',
    summary: 'Requisições concluídas em um segundo. A medida mais básica de quanto um servidor aguenta',
    body: `Transactions Per Second: o número de [[request|requisições]] que receberam uma resposta completa em um segundo. Contam tanto as bem-sucedidas quanto as com falha.

Se adicionar [[vuser|vusers]] não aumenta mais o TPS e só alonga os [[mtt|tempos de resposta]], o servidor está perto da [[saturation|saturação]].

TPS, vusers e tempo de resposta estão ligados pela [[littles-law|lei de Little]].`,
  },
  'peak-tps': {
    title: 'TPS de pico',
    summary: 'TPS no melhor intervalo de um segundo do teste',
    body: `O maior [[tps|TPS]] entre todos os [[sampling-interval|intervalos de amostragem]].

O TPS médio costuma parecer baixo porque inclui o [[ramp-up|ramp-up]] e o final do teste. O TPS de pico mostra o que o servidor conseguiu por um instante. Pode ser um pico isolado, então veja no [[timeline|gráfico de linha do tempo]] se o TPS ficou perto desse nível.`,
  },
  mtt: {
    title: 'MTT (tempo médio de resposta)',
    summary: 'Tempo médio entre enviar uma requisição e receber a resposta inteira',
    body: `Mean Test Time: o tempo médio entre enviar uma requisição e receber o último byte do corpo da resposta, em milissegundos (ms).

Uma média esconde facilmente algumas requisições lentas. Os [[percentile|percentis]], principalmente [[p95]] e [[p99]], descrevem melhor a lentidão que os usuários sentem.

Comparado com o [[mttfb|MTTFB]], ele mostra se o servidor demorou a começar a responder ou se a resposta era grande e demorou a ser baixada.`,
  },
  mttfb: {
    title: 'MTTFB (tempo médio até o primeiro byte)',
    summary: 'Tempo médio entre enviar uma requisição e receber o primeiro byte da resposta',
    body: `Mean Time To First Byte: quanto o servidor leva para receber uma requisição, processá-la e começar a responder.

[[mtt|MTT]] menos MTTFB é o tempo gasto baixando o corpo da resposta.
• MTTFB longo: o servidor processa devagar (banco de dados, chamadas externas, espera por locks)
• MTTFB curto, mas MTT longo: a resposta é grande ou a rede é estreita (veja os [[bandwidth|bytes de resposta]])`,
  },
  percentile: {
    title: 'Percentil',
    summary: 'O valor em um certo ponto % quando os tempos de resposta são ordenados do mais rápido ao mais lento',
    body: `Ordene 100 requisições da mais rápida à mais lenta: o tempo da 95ª é o [[p95]]. Significa que “95% das requisições terminaram dentro desse tempo”.

Ao contrário da [[mtt|média]], os percentis não escondem a parte lenta, por isso as metas de tempo de resposta (SLO) costumam usá-los. Por exemplo, “p95 de 300 ms ou menos”.

O sgrinder calcula percentis combinando [[hdr-histogram|histogramas HDR]]. Ele nunca tira a média dos percentis de agentes diferentes, então o resultado é preciso.`,
  },
  p50: {
    title: 'p50 (mediana)',
    summary: 'Metade das requisições foi mais rápida que isso e metade mais lenta',
    body: `O [[percentile|percentil]] 50. Fica perto do tempo de resposta “normal” que a maioria dos usuários vê.

Se o p50 é muito menor que a [[mtt|média]], algumas requisições muito lentas estão puxando a média para cima.`,
  },
  p95: {
    title: 'p95',
    summary: '95% das requisições terminaram dentro desse tempo',
    body: `O [[percentile|percentil]] 95. Uma em cada 20 requisições foi mais lenta que isso, então ele mostra a lentidão que usuários reais encontram com frequência.

Se o p95 sobe enquanto o [[p50|p50]] continua igual conforme a carga aumenta, geralmente uma fila está começando a se formar em algum ponto do servidor (pool de conexões, locks, threads).`,
  },
  p99: {
    title: 'p99',
    summary: '99% das requisições terminaram dentro desse tempo',
    body: `O [[percentile|percentil]] 99. Mostra as requisições muito lentas que acontecem uma vez em 100, a chamada latência de cauda.

Quando uma página chama várias APIs, é bem provável que uma delas caia no p99, então os usuários sentem isso mais do que se imagina. Causas comuns são pausas de GC, novas tentativas pouco antes do tempo limite e caches frios.`,
  },
  stddev: {
    title: 'Desvio padrão',
    summary: 'Quanto os tempos de resposta variam em torno da média',
    body: `Mostra o quanto os valores se espalham em torno do [[mtt|tempo médio de resposta]]. Um desvio padrão maior que a média significa tempos muito irregulares. Nesse caso, confie nos [[percentile|percentis]] e não na média.`,
  },
  'hdr-histogram': {
    title: 'Histograma HDR',
    summary: 'Estrutura de dados que coleta tempos de resposta com precisão usando pouca memória',
    body: `Em vez de guardar cada tempo de resposta, ele conta quantos caem em cada uma de muitas faixas bem estreitas. Registra de 1 microssegundo a 1 hora com 3 dígitos significativos.

Histogramas de vários [[agent|agentes]] podem simplesmente ser somados, então os [[percentile|percentis]] continuam precisos depois de combinados. Tirar a média de percentis dá valores errados, e o sgrinder nunca faz isso.`,
  },
  'error-rate': {
    title: 'Taxa de erros',
    summary: 'Parcela de todas as requisições que falhou',
    body: `[[request|Requisições]] com falha ÷ total de requisições. Há [[error-kinds|vários tipos]] de falha.

Em um teste de carga, importa o momento em que a taxa de erros deixa de ser 0. Um [[tps|TPS]] alto não vale nada se há erros no meio. Veja a [[timeline|linha do tempo]] junto com o número de [[vuser|vusers]] para saber quando os erros começaram.`,
  },
  'error-kinds': {
    title: 'Tipos de erro',
    summary: 'Falhas agrupadas por causa: timeout, connect, http_4xx, http_5xx',
    body: `O sgrinder conta as falhas separadamente por causa.
• timeout: sem resposta dentro do [[timeout|tempo limite da requisição]]. O servidor está muito lento ou travado
• connect: a própria conexão falhou. O servidor está fora do ar, um limite de conexões foi atingido ou há um firewall no caminho
• http_4xx: o servidor diz que a requisição está errada (404, 401, 429 etc.). Muitas vezes é problema do script ou dos dados de teste
• http_5xx: um erro dentro do servidor (500, 502, 503). Comum quando ele não aguenta a carga

[[script-error|Erros do script]] vêm do script Lua e não do servidor, por isso são contados à parte.`,
  },
  'script-error': {
    title: 'Erro do script',
    summary: 'Um erro ao executar o script Lua (erro de digitação, valor nil etc.)',
    body: `Um erro no código do [[script|script]], sem relação com o que o servidor respondeu. Por exemplo, usar uma variável que não existe ou ler uma resposta vazia como [[json|JSON]].

O teste não para por causa de um erro; só aquela [[iteration|iteração]] é pulada. Erros vistos pela primeira vez aparecem na tela na hora. Fazer uma [[validation|validação]] antes de começar pega a maioria deles.`,
  },
  check: {
    title: 'check',
    summary: 'Verificação dentro do script de que a resposta é a esperada',
    body: `Escreva no script como check(condição, "nome"). Por exemplo check(res.status == 200, "pedido criado").

Um HTTP 200 ainda pode trazer o conteúdo errado. Os checks têm sua própria taxa de aprovação, então pegam casos em que “a resposta foi rápida, mas errada”. Checks com falha são contados à parte da [[error-rate|taxa de erros]].`,
  },
  request: {
    title: 'Requisição (um “teste” no nGrinder)',
    summary: 'Uma requisição HTTP enviada pelo script. As estatísticas são guardadas por nome',
    body: `Uma chamada como http.get ou http.post no script. Se você der um nome com a opção name, [[tps|TPS]], [[mtt|tempo de resposta]] e [[error-rate|erros]] são contados por nome. O nGrinder chamava isso de “teste”.

Sem nome, usa-se “método + caminho”. Se o caminho contém um ID, como /users/123, o número de nomes cresce sem fim, então sempre defina name.`,
  },
  iteration: {
    title: 'Iteração',
    summary: 'Uma execução completa da função run() por um vuser',
    body: `Cada [[vuser|vuser]] repete o run() do script até o teste terminar. Uma passada é uma iteração e pode conter várias [[request|requisições]].

Se a [[threshold|condição de parada]] é um número de iterações, cada vuser executa essa quantidade e termina.`,
  },
  vuser: {
    title: 'vuser (usuário virtual)',
    summary: 'Um usuário simulado que executa o script ao mesmo tempo que os outros',
    body: `Imita um usuário real executando o script em [[iteration|iterações]]. O número de vusers é “quantas pessoas estão usando ao mesmo tempo”.

Vusers não são a mesma coisa que TPS. Enquanto um vuser espera uma resposta ou faz uma pausa de [[think-time|tempo de reflexão]], ele não envia nada. Veja na [[littles-law|lei de Little]] como eles se relacionam.

Total de vusers = número de [[agent|agentes]] × vusers por agente. No sgrinder um vuser é uma tarefa assíncrona, então um agente roda milhares com facilidade. Ele junta em um só número os processos × threads do nGrinder.`,
  },
  'littles-law': {
    title: 'Lei de Little',
    summary: 'Usuários simultâneos = TPS × (tempo de resposta + tempo de reflexão)',
    body: `Uma fórmula básica da teoria das filas. Em testes de carga, ela diz:

[[vuser|Vusers]] ocupados ≈ [[tps|TPS]] × ([[mtt|tempo de resposta]] + [[think-time|tempo de reflexão]])

Por exemplo, 100 vusers com resposta de 0,1 s e 0,9 s de reflexão dão cerca de 100 TPS. Se você tem uma meta de TPS, use a fórmula ao contrário para achar quantos vusers precisa.

Se você adiciona vusers e o TPS não muda, a fórmula diz que o tempo de resposta cresceu: o servidor chegou à [[saturation|saturação]].`,
  },
  'think-time': {
    title: 'Tempo de reflexão',
    summary: 'Uma pausa proposital entre requisições. sleep() no script',
    body: `Usuários reais levam um tempo olhando a página antes de apertar o próximo botão. Adicione no script com sleep(segundos).

Sem essa pausa, um vuser dispara requisições sem parar, então poucos [[vuser|vusers]] já produzem um [[tps|TPS]] alto. Deixe de fora para medir a vazão máxima e inclua para imitar “N usuários reais”. Veja a [[littles-law|lei de Little]].`,
  },
  saturation: {
    title: 'Saturação',
    summary: 'O ponto em que o servidor não consegue processar mais e começa a formar filas',
    body: `O ponto em que adicionar [[vuser|vusers]] não aumenta mais o [[tps|TPS]] e só alonga o [[mtt|tempo de resposta]] e o [[p95]]. O limite real do servidor está perto daqui.

Nesse momento, o [[monitoring|monitoramento do servidor de destino]] ajuda a achar o gargalo. CPU em 100% aponta para processamento. Se está lento com CPU sobrando, a causa costuma ser espera: banco de dados, locks ou pool de conexões.`,
  },
  'ramp-up': {
    title: 'Ramp-up',
    summary: 'Adicionar vusers em etapas em vez de todos de uma vez',
    body: `Se todos os [[vuser|vusers]] chegam juntos, o servidor pode parecer pior do que é, e fica difícil saber em que carga os problemas começaram. O ramp-up adiciona vusers como uma escada.

• Vusers iniciais: com quantos começar (por agente)
• Vusers adicionados por etapa: a altura de um degrau
• Intervalo entre etapas: o comprimento de um degrau
• Espera inicial: quanto esperar antes de iniciar os primeiros vusers

Observar como [[tps|TPS]] e [[p95]] mudam a cada etapa facilita achar o ponto de [[saturation|saturação]].

O nGrinder aumenta processos e threads separadamente. No sgrinder um vuser é uma tarefa assíncrona leve, então só o número de vusers aumenta.`,
  },
  slo: {
    title: 'Metas (SLO)',
    summary: 'Limites de taxa de erros, tempo de resposta e vazão que o teste precisa cumprir para passar',
    body: `Service Level Objective: a linha de aprovação que você define antes do teste, como “taxa de erros de 1% ou menos, [[p95]] de 300 ms ou menos, [[tps|TPS]] médio de 1.000 ou mais”.

O topo do relatório e a página ao vivo comparam essas metas com os valores reais e mostram aprovado, atenção ou não atingida. Campos vazios não são avaliados. Testes antigos sem metas usam taxa de erros de 1% ou menos.

Se algum [[check]] falhar, o resultado é “Atenção” mesmo que todas as metas sejam atingidas.`,
  },
  threshold: {
    title: 'Condição de parada',
    summary: 'Se o teste termina por tempo ou por número de iterações',
    body: `• Tempo: termina depois do tempo definido, como 10m ou 1h30m. É a escolha mais comum.
• Iterações por vuser: termina quando cada [[vuser|vuser]] fez essa quantidade de [[iteration|iterações]]. Bom para um volume fixo de trabalho, como “criar 10.000 pedidos”.

Nos dois casos, as requisições em andamento no final só são aguardadas durante o [[graceful-stop|graceful stop]].`,
  },
  agent: {
    title: 'Agente',
    summary: 'Máquina que gera a carga (executa os vusers)',
    body: `Um programa que inicia [[vuser|vusers]] e envia requisições conforme o [[controller|controlador]] manda. Se um não basta, distribua a carga entre vários.

Se o próprio agente está sobrecarregado (CPU em 100%, rede cheia), ele vira o gargalo no lugar do servidor e os resultados ficam errados. Sempre confira o [[monitoring|monitoramento dos agentes]] durante um teste.

Somente agentes aprovados por um administrador são usados. Você pode agrupá-los por [[region|região]].`,
  },
  controller: {
    title: 'Controlador',
    summary: 'Servidor que gerencia os testes e distribui o trabalho aos agentes',
    body: `O servidor por trás desta página. Ele armazena os [[script|scripts]]. Quando um teste começa, envia o script e as configurações aos [[agent|agentes]] e depois reúne as estatísticas em [[timeline|gráficos ao vivo]] e relatórios.`,
  },
  region: {
    title: 'Região',
    summary: 'Grupo de agentes por localização ou rede',
    body: `Por exemplo, com [[agent|agentes]] em Seul e Tóquio, você pode escolher uma região para testar separadamente “usuários em Tóquio acessando um servidor em Seul”. Deixe em branco para usar agentes de todas as regiões.`,
  },
  'target-host': {
    title: 'Host com IP fixo',
    summary: 'Domínio cujas requisições vão para o IP que você escolher',
    body: `As requisições para este domínio vão para o IP informado, como uma linha de um arquivo hosts. O cabeçalho Host e a verificação do certificado TLS continuam usando o nome do domínio.

Use para testar um servidor de homologação, ou um único servidor atrás de um balanceador, sem mudar o DNS de produção.`,
  },
  monitoring: {
    title: 'Monitoramento',
    summary: 'CPU, memória e rede dos agentes durante o teste',
    body: `Registra o uso de recursos dos [[agent|agentes]] a cada [[sampling-interval|intervalo de amostragem]].
• CPU: parada em 100% significa que o processamento é o gargalo
• Memória: uma subida constante sugere vazamento
• Rede: bytes recebidos e enviados. No limite da linha, o [[mttfb|MTTFB]] continua curto enquanto o [[mtt|MTT]] cresce

O sgrinder ainda não monitora o servidor de destino. Durante o teste, acompanhe a CPU, a memória e a rede dele com a sua própria ferramenta.`,
  },
  bandwidth: {
    title: 'Bytes de resposta',
    summary: 'Quantidade de dados de resposta recebidos por segundo',
    body: `O tamanho total dos corpos de resposta dividido por segundo. Quando chega perto do limite da rede, o [[mtt|tempo de resposta]] cresce mesmo com o servidor saudável. O sinal típico é o [[mttfb|MTTFB]] continuar curto.`,
  },
  'sampling-interval': {
    title: 'Intervalo de amostragem',
    summary: 'De quantos em quantos segundos as estatísticas e o monitoramento são coletados',
    body: `1 segundo por padrão. Um ponto no gráfico é um intervalo, e [[tps|TPS]] e [[percentile|percentis]] são calculados por intervalo.

Em testes de horas, 5 a 10 segundos geram menos dados, mas picos curtos podem parecer planos.`,
  },
  'ignore-samples': {
    title: 'Amostras a ignorar',
    summary: 'Deixa os primeiros intervalos fora das estatísticas finais (aquecimento)',
    body: `No início de um teste o servidor fica mais lento que o normal: os caches estão vazios, o código está sendo compilado (JIT) e os pools de conexões estão sendo criados. Use isto para deixar esse período fora das médias e dos [[percentile|percentis]] do relatório.

Por exemplo, 10 com [[sampling-interval|intervalo de amostragem]] de 1 segundo ignora os primeiros 10 segundos. Os gráficos ainda mostram esse período.`,
  },
  'safe-distribution': {
    title: 'Iniciar agentes um por vez (distribuição segura)',
    summary: 'Inicia os agentes um após o outro em vez de todos juntos',
    body: `Se vários [[agent|agentes]] abrem conexões no mesmo instante, a avalanche pode causar erros que não aconteceriam no uso real. Quando ativado, os agentes começam em turnos, com alguns segundos de diferença. Combinado com um [[ramp-up|ramp-up]], a carga sobe de forma mais suave.`,
  },
  'too-many-errors': {
    title: 'Continuar apesar dos erros',
    summary: 'Não para o teste automaticamente mesmo com uma taxa de erros muito alta',
    body: `Por padrão, o teste para quando a [[error-rate|taxa de erros]] fica acima de 50% por mais de 10 segundos, para não continuar batendo em um servidor que já caiu. Ative para reproduzir uma falha de propósito ou acompanhar uma recuperação.`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: 'Quanto esperar pelas requisições em andamento quando o teste termina',
    body: `Quando o tempo acaba ou você clica em parar, nenhuma nova [[iteration|iteração]] começa. As requisições já enviadas têm este tempo e depois são cortadas. Assim o teste sempre termina, mesmo com um servidor que não responde ou um loop infinito no script.

O relatório avisa quando iterações foram cortadas. Isso significa que os números do último intervalo podem estar um pouco baixos.`,
  },
  timeout: {
    title: 'Tempo limite da requisição',
    summary: 'Uma requisição conta como falha se não houver resposta dentro desse tempo',
    body: `O máximo que se espera por uma requisição. Passando disso, conta-se um [[error-kinds|erro de timeout]]. Use o mesmo tempo limite do seu cliente real para medir exatamente com que frequência os usuários veriam uma falha.`,
  },
  param: {
    title: 'param',
    summary: 'Texto passado ao script em cada teste',
    body: `Use para mudar um valor por teste sem editar o [[script|script]]. O script o lê da variável global param. Por exemplo, o nome do ambiente de destino ou uma faixa de IDs de produto.`,
  },
  insecure: {
    title: 'Ignorar verificação TLS',
    summary: 'Permite servidores HTTPS com certificado autoassinado',
    body: `Ative quando um servidor de teste usa HTTPS sem um certificado válido. Deixe desativado em servidores de produção, ou problemas de certificado podem passar despercebidos.`,
  },
  script: {
    title: 'Script',
    summary: 'Código Lua que diz o que um vuser faz',
    body: `Escrito em [[lua|Lua]] 5.4. A única coisa obrigatória é uma função run(vu).
• options: número padrão de [[vuser|vusers]], duração etc.
• init(vu): uma vez no início para cada vuser (login etc.)
• run(vu): o que repetir a cada [[iteration|iteração]]

Envie [[request|requisições]] com http.get/post, verifique respostas com [[check]] e adicione [[think-time|tempo de reflexão]] com sleep. Cada vez que você salva, cria-se uma [[revision|revisão]].`,
  },
  lua: {
    title: 'Lua',
    summary: 'Linguagem de script pequena e rápida usada nos scripts do sgrinder',
    body: `Sua sintaxe simples é fácil de aprender. Crie variáveis com local, feche blocos com end e junte textos com .. .

O sgrinder dá a cada [[vuser|vuser]] seu próprio pequeno ambiente Lua, então eles não interferem uns nos outros. Até um loop infinito é interrompido à força depois do [[graceful-stop|graceful stop]].`,
  },
  json: {
    title: 'JSON',
    summary: 'Formato de dados em texto que as APIs trocam',
    body: `Em um script, json.encode(tabela) monta o corpo de uma requisição e json.decode(res.body) lê uma resposta como tabela Lua. Se a resposta não for JSON, ocorre um [[script-error|erro do script]].`,
  },
  validation: {
    title: 'Validação do script',
    summary: 'Uma única execução de teste do script com 1 vuser',
    body: `Executa init e run uma vez com 1 [[vuser|vuser]] antes de aplicar carga e mostra as requisições, os status de resposta, os resultados dos [[check|checks]] e a saída de print. Pega cedo [[script-error|erros do script]] como erros de digitação e URLs erradas. Ele envia requisições reais ao servidor de destino.`,
  },
  revision: {
    title: 'Revisão',
    summary: 'Número de versão criado cada vez que um script é salvo',
    body: `Aumenta a cada vez que você salva: r1, r2, r3 … O teste registra a revisão com que começou, então você sempre sabe exatamente qual código rodou, mesmo que o script mude depois. Também dá para abrir uma revisão antiga e restaurá-la.`,
  },
  resource: {
    title: 'Recurso',
    summary: 'Arquivo usado junto com um script (como um CSV com uma lista de contas)',
    body: `Um CSV, JSON ou outro arquivo enviado para a mesma pasta do [[script|script]]. Por exemplo, guarde contas de login em users.csv e faça cada [[vuser|vuser]] usar uma diferente.`,
  },
  schedule: {
    title: 'Execução agendada',
    summary: 'Inicia um teste automaticamente em um horário definido',
    body: `Para executar quando não há ninguém por perto, como de madrugada, ou quando o tráfego é baixo. Testes agendados aparecem no filtro “Agendado” da lista e podem ser cancelados antes de começar. Se não houver [[agent|agentes]] suficientes no horário, o teste é marcado como falho.`,
  },
  timeline: {
    title: 'Gráfico de linha do tempo',
    summary: 'TPS, tempo de resposta, erros e vusers ao longo do tempo',
    body: `O eixo horizontal é o tempo desde o início do teste, e um ponto é um [[sampling-interval|intervalo de amostragem]]. Os cursores de todos os gráficos se movem juntos, então você pode comparar [[tps|TPS]], [[p95]], erros e [[vuser|vusers]] no mesmo instante.

Arraste para ampliar e clique duas vezes para ver tudo. “Ver como tabela” mostra os números originais.`,
  },
  'env-var': {
    title: 'Variável de ambiente (env)',
    summary: 'Valor guardado fora do script e lido como env.BASE_URL',
    body: `Um valor guardado na página de configurações em vez de no script. O script o lê como \`env.NOME\`.

Coloque aqui o que muda entre homologação e produção, como o endereço do servidor de destino (BASE_URL). Assim o mesmo [[script|script]] roda em outro servidor sem mudanças. Cada teste pode substituí-lo usando o mesmo nome.

Marque tokens e senhas como [[secret|segredo]].`,
  },
  secret: {
    title: 'Segredo',
    summary: 'Variável a ocultar, como um token ou senha. Armazenada criptografada e mascarada nos resultados',
    body: `Uma [[env-var|variável de ambiente]] que não pode aparecer na tela nem nos resultados.

É armazenada criptografada no controlador, e a tela mostra só os dois últimos caracteres. Só é enviada aos [[agent|agentes]] quando um teste começa e, se o valor aparecer em uma [[error-sample|amostra de requisição com falha]] ou em um [[script-error|erro do script]], é trocado por ••••. Cabeçalhos como Authorization e Cookie são sempre mascarados.`,
  },
  'data-file': {
    title: 'Arquivo de dados (CSV)',
    summary: 'Arquivo que dá a cada vuser valores diferentes, como uma lista de contas',
    body: `Leia um CSV enviado junto ao script com \`data.csv("users.csv")\`. A primeira linha contém os nomes das colunas.

- \`users:for_vu(vu)\`: uma linha fixa para cada vuser (o vuser 1 usa a linha 1). Para o que não pode se repetir, como contas de login
- \`users:next()\`: a próxima linha a cada chamada. Dividida entre os [[agent|agentes]], então as linhas não se repetem
- \`users:random()\`: qualquer linha

O arquivo é lido uma vez por processo e compartilhado por todos os vusers. Ele fica fixado na sua [[revision|revisão]] quando o teste é salvo, então mudá-lo depois não afeta testes finalizados.`,
  },
  'load-model': {
    title: 'Modelo de carga',
    summary: 'Se o que fica fixo é o número de usuários simultâneos ou as requisições por segundo',
    body: `Usuários simultâneos fixos (modelo fechado): N [[vuser|vusers]] começam a próxima [[iteration|iteração]] assim que a anterior termina. Se o servidor fica lento, menos é enviado automaticamente. Combina com “E se 1.000 pessoas usarem ao mesmo tempo?”.

Requisições por segundo fixas ([[arrival-rate|taxa de chegada]], modelo aberto): inicia a cada segundo a quantidade definida de iterações, por mais lento que o servidor fique. Combina com metas de vazão como “Aguenta 500 por segundo?” e evita a ilusão de que os resultados melhoraram porque o servidor ficou lento ([[coordinated-omission|omissão coordenada]]).`,
  },
  'arrival-rate': {
    title: 'Taxa de chegada (iterações iniciadas por segundo)',
    summary: 'Quantas vezes por segundo o cenário começa, independentemente da velocidade do servidor',
    body: `O valor definido em “Requisições por segundo” no [[load-model|modelo de carga]]. Um run() do script é uma iteração, então com 2 requisições em run() o número real de requisições dobra.

Os [[vuser|vusers]] são os workers (no máximo) que executam essas iterações. Estime quantos precisa com a [[littles-law|lei de Little]]: iterações por segundo × segundos por iteração. Com 0,5 s por iteração e 200 por segundo são 100, ou cerca de 150 com alguma folga.

Iterações que não puderam começar porque todos os workers estavam ocupados são contadas como [[dropped-iterations|iterações descartadas]].`,
  },
  'dropped-iterations': {
    title: 'Iterações descartadas',
    summary: 'Iterações que não puderam começar em um teste de taxa de chegada por falta de vuser livre',
    body: `O número de iterações de um teste de [[arrival-rate|taxa de chegada]] que não puderam começar porque nenhum [[vuser|vuser]] estava livre no momento previsto.

Elas são descartadas em vez de irem para uma fila e serem enviadas depois, porque o tempo de resposta de uma requisição atrasada esconde quanto ela esperou de verdade ([[coordinated-omission|omissão coordenada]]).

Se não for 0, nem toda a carga desejada foi enviada. Adicione vusers ou [[agent|agentes]]. Se aconteceu porque o servidor ficou lento, isso já é um resultado.`,
  },
  'coordinated-omission': {
    title: 'Omissão coordenada',
    summary: 'Quando o servidor fica lento, menos requisições são enviadas e o tempo lento some das estatísticas',
    body: `Em um teste com número fixo de [[vuser|vusers]], se o servidor congela por um segundo, os vusers também não conseguem enviar novas requisições nesse segundo. O tempo de espera das requisições que “deveriam ter sido enviadas” não entra nas estatísticas, então a latência de cauda, como o [[p99]], parece melhor do que é.

Se você quer saber o que os usuários sentem “a N requisições por segundo”, use o modelo de [[arrival-rate|taxa de chegada]]. Nele, o sgrinder não enfileira requisições atrasadas, mas as conta como [[dropped-iterations|iterações descartadas]].`,
  },
  'auto-stop': {
    title: 'Parada automática quando uma meta não é atingida',
    summary: 'Para o teste se a taxa de erros ou o p95 continuar fora da meta',
    body: `O controlador para o teste quando a [[error-rate|taxa de erros]] ou o [[p95]] dos últimos N segundos não atinge a [[slo|meta]]. Ele olha a janela inteira (pelo menos 20 requisições) para que um ou dois valores fora da curva não parem o teste.

É uma rede de segurança contra derrubar um servidor de produção por engano e evita esperar por um teste que já falhou. O TPS médio mínimo não é usado, porque é naturalmente baixo durante o [[ramp-up|ramp-up]].`,
  },
  baseline: {
    title: 'Execução de referência',
    summary: 'A execução com a qual as outras do mesmo script são comparadas',
    body: `Defina como referência um resultado de antes de um ajuste ou de uma versão, e os relatórios de outros testes com o mesmo [[script|script]] mostram a mudança em relação a ele. Cada script pode ter uma.

Sem referência, a execução é comparada com a imediatamente anterior. Para ver várias lado a lado, escolha de 2 a 4 na lista de testes e clique em “Comparar”.`,
  },
  'error-sample': {
    title: 'Amostra de requisição com falha',
    summary: 'Guarda algumas requisições com falha e suas respostas para cada tipo de erro',
    body: `“HTTP 500, 3.000 vezes” não diz a causa. Para cada nome de requisição e tipo de erro, o sgrinder guarda os cabeçalhos e corpos (até 4 KB) das 5 primeiras requisições e respostas, até 200 no total.

Se você também passar a resposta ao [[check]] (\`check(ok, "nome", res)\`), respostas com status 200 mas conteúdo errado também são guardadas.

Os cabeçalhos Authorization e Cookie e os [[secret|segredos]] são mascarados. “Copiar como curl” permite repetir a mesma requisição em um terminal.`,
  },
  'agent-saturation': {
    title: 'Saturação do agente',
    summary: 'A CPU do gerador de carga está no limite, então as medições não são confiáveis',
    body: `Quando a CPU de um [[agent|agente]] passa de 90%, ele não consegue enviar requisições no tempo certo e registra as respostas com atraso. Os tempos de resposta parecem longos mesmo que a culpa não seja do servidor.

Adicione agentes ou reduza os [[vuser|vusers]] por agente. A página ao vivo e o relatório mostram um aviso.`,
  },
  cidr: {
    title: 'Faixa (CIDR)',
    summary: 'Forma de escrever uma faixa de endereços. 10.0.1.0/24 são os 256 endereços de 10.0.1.0 a 10.0.1.255',
    body: `Escreve uma faixa de endereços IP como “primeiro endereço/tamanho do prefixo”. Quanto maior o número depois da barra, menor a faixa. /24 são 256 endereços e /22 são 1.024.

A [[discovery|varredura de servidores próximos]] só cobre faixas privadas (10.x, 172.16–31.x, 192.168.x) não maiores que /22. Sub-redes VPC na AWS, GCP e NCP também costumam usar essas faixas.`,
  },
  discovery: {
    title: 'Varredura de servidores próximos',
    summary: 'Um agente encontra servidores HTTP na mesma rede privada e sugere destinos e scripts',
    body: `Um [[agent|agente]] sonda devagar as portas web (80, 443, 8080 etc.) e algumas de bancos de dados da sua própria [[cidr|faixa]] de rede, cerca de 50 por segundo, e lê a página inicial, o health check (/health etc.) e o [[openapi|documento OpenAPI]] dos servidores que respondem. Não usa APIs de nuvem, então funciona do mesmo jeito na AWS, GCP, NCP ou em qualquer lugar.

Ferramentas de segurança podem ver a sondagem de portas como um ataque, por isso ela vem desativada e, mesmo ativada, pede confirmação da faixa a cada varredura. Teste somente servidores em que você tem permissão para aplicar carga, mesmo que a varredura os tenha encontrado.`,
  },
  'ip-address': {
    title: 'Endereço IP',
    summary: 'O número que diz com qual computador da rede falar',
    body: `Todo computador em uma rede tem um endereço, como 192.168.0.23. Pense no endereço de um prédio: a requisição primeiro precisa encontrar o certo.

Endereços que começam com 10, 172.16–31 ou 192.168 são privados: só funcionam dentro da sua rede. 127.0.0.1 sempre significa “este próprio computador”.`,
  },
  port: {
    title: 'porta',
    summary: 'Uma porta numerada do computador. Cada servidor espera atrás da sua',
    body: `Um computador pode rodar vários servidores. O número da porta, de 1 a 65535, diz para qual deles é a requisição. Se o [[ip-address|endereço IP]] é o prédio, este número é a porta.

Servidores web costumam usar 80 (HTTP) e 443 (HTTPS), e os de desenvolvimento 3000, 5000 ou 8080. Uma porta está “aberta” quando um programa escuta nela. As que ninguém precisa usar de fora é melhor fechar com um [[firewall|firewall]].`,
  },
  tls: {
    title: 'Criptografia (TLS)',
    summary: 'Lacra a conversa para que ninguém no caminho consiga ler. O s de https',
    body: `Sem TLS, uma requisição viaja como um cartão-postal: qualquer um no caminho pode ler, inclusive senhas. Com TLS, ela viaja em um envelope lacrado. Endereços que começam com https:// usam TLS.

Preparar o TLS custa ao servidor um pouco de trabalho a cada conexão nova, então isso também aparece em um teste de carga.`,
  },
  firewall: {
    title: 'Firewall',
    summary: 'Um guarda que decide quem pode bater em qual porta',
    body: `Libera ou bloqueia conexões de acordo com o endereço e a [[port|porta]]. O seu computador e o seu roteador têm um, e na nuvem ele costuma se chamar grupo de segurança.

Abra só o que os outros precisam, por exemplo a 443 de um servidor web. Deixe bancos de dados e páginas de administração acessíveis só para os servidores que os usam.`,
  },
  openapi: {
    title: 'Documento OpenAPI (Swagger)',
    summary: 'Documento JSON que lista as APIs de um servidor e seus formatos de entrada',
    body: `Documentação de API gerada automaticamente por frameworks como Spring com springdoc (/v3/api-docs) ou FastAPI (/openapi.json). A [[discovery|varredura de servidores próximos]] escolhe nesse documento endpoints GET que não precisam de dados para montar um script sugerido.`,
  },
}
