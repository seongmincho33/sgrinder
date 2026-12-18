/**
 * 용어 사전. 화면의 모든 용어 툴팁이 여기서 나옵니다.
 * 본문에서 [[id]] 또는 [[id|보일 글자]] 로 다른 용어를 걸면, 툴팁 안에서도 그 용어에 마우스를 올려 다음 툴팁을 열 수 있습니다.
 */
export interface GlossaryTerm {
  /** 툴팁 제목 */
  title: string
  /** 한 줄 요약 (목록, 검색용) */
  summary: string
  /** 본문. 문단은 빈 줄로 나눔 */
  body: string
  /** 보면 좋은 다른 용어 */
  see?: string[]
  category: '지표' | '부하 설정' | '구성 요소' | '스크립트' | '에러' | '모니터링'
}

export const TERMS = {
  tps: {
    title: 'TPS (초당 처리 건수)',
    summary: '1초 동안 끝난 요청 수. 서버가 얼마나 많이 처리하는지 보여주는 가장 기본 지표',
    body: `Transactions Per Second. 1초 동안 응답까지 끝난 [[request|요청]] 수입니다. 성공과 실패를 모두 셉니다.

[[vuser]]를 늘려도 TPS가 더 오르지 않고 [[mtt|응답 시간]]만 길어지기 시작하면, 서버가 [[saturation|포화]]에 가까워졌다는 뜻입니다.

TPS, vuser, 응답 시간은 [[littles-law|리틀의 법칙]]으로 서로 묶여 있습니다.`,
    see: ['peak-tps', 'littles-law', 'sampling-interval'],
    category: '지표',
  },
  'peak-tps': {
    title: 'Peak TPS (최고 TPS)',
    summary: '테스트 중 가장 높았던 1초 구간의 TPS',
    body: `[[sampling-interval|샘플 구간]] 가운데 [[tps|TPS]]가 가장 높았던 값입니다.

평균 TPS는 [[ramp-up|램프업]] 구간과 끝부분까지 포함해 낮게 나오기 쉽습니다. 서버가 순간적으로 얼마까지 버티는지는 Peak TPS로 봅니다. 다만 한 구간만 튄 값일 수 있으니 [[timeline|타임라인 차트]]로 꾸준히 그 근처였는지 확인하세요.`,
    category: '지표',
  },
  mtt: {
    title: 'MTT (평균 응답 시간)',
    summary: '요청을 보내고 응답을 다 받을 때까지 걸린 시간의 평균',
    body: `Mean Test Time. 요청 하나를 보내고 응답 본문을 끝까지 받을 때까지 걸린 시간을 평균한 값입니다. 단위는 밀리초(ms)입니다.

평균은 느린 요청 몇 개에 쉽게 가려집니다. 사용자가 실제로 느끼는 느림은 [[percentile|백분위]](특히 [[p95]], [[p99]])로 보는 것이 더 정확합니다.

[[mttfb|MTTFB]]와 비교하면 서버가 늦게 답하기 시작한 건지, 응답이 커서 받는 데 오래 걸린 건지 구분할 수 있습니다.`,
    see: ['stddev', 'percentile', 'mttfb'],
    category: '지표',
  },
  mttfb: {
    title: 'MTTFB (첫 바이트까지 평균 시간)',
    summary: '요청을 보내고 응답의 첫 바이트가 올 때까지 걸린 시간의 평균',
    body: `Mean Time To First Byte. 서버가 요청을 받아 처리하고 답을 내보내기 시작하기까지의 시간입니다.

[[mtt|MTT]]에서 MTTFB를 빼면 응답 본문을 내려받는 데 든 시간이 남습니다.
• MTTFB가 길다: 서버 처리(DB, 외부 호출, 잠금 대기)가 느림
• MTTFB는 짧은데 MTT가 길다: 응답이 크거나 네트워크가 좁음 ([[bandwidth|응답 바이트]] 확인)`,
    category: '지표',
  },
  percentile: {
    title: '백분위 (percentile)',
    summary: '응답 시간을 빠른 순으로 줄 세웠을 때 몇 % 지점의 값',
    body: `요청 100개를 빠른 순으로 세우면, 95번째 요청의 시간이 [[p95]]입니다. "요청의 95%는 이 시간 안에 끝났다"는 뜻입니다.

[[mtt|평균]]과 달리 느린 꼬리를 숨기지 않아서, 응답 시간 목표(SLO)는 보통 백분위로 정합니다. 예: "p95 300ms 이하".

sgrinder는 [[hdr-histogram|HDR 히스토그램]]을 합쳐서 백분위를 계산합니다. 에이전트별 백분위를 평균 내지 않기 때문에 정확합니다.`,
    see: ['p50', 'p95', 'p99'],
    category: '지표',
  },
  p50: {
    title: 'p50 (중앙값)',
    summary: '요청의 절반은 이보다 빨랐고 절반은 느렸던 응답 시간',
    body: `[[percentile|백분위]] 50% 지점입니다. 보통 사용자가 겪는 "평소" 응답 시간에 가깝습니다.

[[mtt|평균]]보다 p50이 훨씬 작다면, 몇몇 아주 느린 요청이 평균을 끌어올리고 있다는 신호입니다.`,
    category: '지표',
  },
  p95: {
    title: 'p95',
    summary: '요청의 95%가 이 시간 안에 끝났다',
    body: `[[percentile|백분위]] 95% 지점입니다. 20번에 1번은 이보다 느렸다는 뜻이라, 실제 사용자가 자주 마주치는 "느린 경험"을 잘 보여줍니다.

부하를 올릴 때 [[p50]]은 그대로인데 p95만 오르면, 서버 어딘가에 줄 서는 곳(커넥션 풀, 잠금, 스레드)이 생기기 시작한 경우가 많습니다.`,
    category: '지표',
  },
  p99: {
    title: 'p99',
    summary: '요청의 99%가 이 시간 안에 끝났다',
    body: `[[percentile|백분위]] 99% 지점입니다. 100번에 1번 생기는 아주 느린 요청, 즉 "꼬리 지연"을 봅니다.

한 화면에서 API를 여러 번 부르면 그중 하나가 p99에 걸릴 확률이 커서, 사용자 체감에는 생각보다 자주 나타납니다. GC 멈춤, 타임아웃 직전 재시도, 콜드 캐시가 흔한 원인입니다.`,
    category: '지표',
  },
  stddev: {
    title: '표준편차',
    summary: '응답 시간이 평균에서 얼마나 들쭉날쭉한지',
    body: `[[mtt|평균 응답 시간]] 주변으로 값이 얼마나 퍼져 있는지 나타냅니다. 표준편차가 평균보다 크면 응답 시간이 매우 고르지 않다는 뜻이고, 이때는 평균보다 [[percentile|백분위]]를 믿는 것이 좋습니다.`,
    category: '지표',
  },
  'hdr-histogram': {
    title: 'HDR 히스토그램',
    summary: '응답 시간을 정밀하게, 적은 메모리로 모으는 자료 구조',
    body: `응답 시간 하나하나를 저장하지 않고, 아주 촘촘한 구간별 개수만 세는 방식입니다. 1마이크로초부터 1시간까지 유효숫자 3자리 정밀도로 기록합니다.

여러 [[agent|에이전트]]의 히스토그램을 그대로 더할 수 있어서, 합친 뒤 [[percentile|백분위]]를 계산해도 정확합니다. 백분위끼리 평균을 내면 틀린 값이 나오는데, sgrinder는 그렇게 하지 않습니다.`,
    category: '지표',
  },
  'error-rate': {
    title: '에러율',
    summary: '전체 요청 가운데 실패한 요청의 비율',
    body: `실패한 [[request|요청]] ÷ 전체 요청입니다. 실패에는 [[error-kinds|여러 종류]]가 있습니다.

부하 테스트에서는 에러율이 0이 아닌 순간이 중요합니다. [[tps|TPS]]가 높아도 에러가 섞이면 그 TPS는 의미가 없습니다. 에러가 언제부터 생겼는지 [[timeline|타임라인]]과 [[vuser]] 수를 함께 보세요.`,
    see: ['error-kinds', 'check'],
    category: '에러',
  },
  'error-kinds': {
    title: '에러 종류',
    summary: 'timeout, connect, http_4xx, http_5xx 처럼 실패 원인별 분류',
    body: `sgrinder는 실패를 원인별로 따로 셉니다.
• timeout: [[timeout|요청 타임아웃]] 안에 응답이 오지 않음. 서버가 매우 느리거나 멈춤
• connect: 연결 자체가 실패. 서버가 꺼졌거나, 연결 수 한도에 걸렸거나, 방화벽
• http_4xx: 서버가 요청이 잘못됐다고 답함 (404, 401, 429 등). 스크립트나 테스트 데이터 문제인 경우가 많음
• http_5xx: 서버 내부 에러 (500, 502, 503). 부하로 서버가 버티지 못할 때 흔함

[[script-error|스크립트 에러]]는 서버가 아니라 Lua 스크립트에서 난 에러라 따로 집계합니다.`,
    category: '에러',
  },
  'script-error': {
    title: '스크립트 에러',
    summary: 'Lua 스크립트 실행 중 난 에러 (오타, nil 값 등)',
    body: `서버 응답과 상관없이 [[script|스크립트]] 코드에서 난 에러입니다. 예: 없는 변수를 부름, 응답이 비었는데 [[json|JSON]]으로 읽음.

에러가 나도 테스트는 멈추지 않고 그 [[iteration|반복]]만 건너뜁니다. 실행 중 처음 보는 에러는 바로 화면에 뜹니다. 시작 전에 [[validation|검증]]을 돌려 보면 대부분 미리 잡을 수 있습니다.`,
    category: '에러',
  },
  check: {
    title: 'check',
    summary: '응답이 기대대로인지 확인하는 스크립트 안의 검사',
    body: `스크립트에서 check(조건, "이름") 으로 씁니다. 예: check(res.status == 200, "주문 성공").

HTTP 200을 받았어도 본문이 잘못됐을 수 있습니다. check로 확인하면 통과율이 따로 집계되어, "응답은 빨랐지만 내용이 틀렸다"는 문제를 잡을 수 있습니다. check 실패는 [[error-rate|에러율]]과 따로 셉니다.`,
    category: '스크립트',
  },
  request: {
    title: '요청 (nGrinder 의 test)',
    summary: '스크립트가 보내는 HTTP 요청 하나. 이름별로 따로 집계',
    body: `스크립트의 http.get, http.post 같은 호출 하나입니다. name 옵션으로 이름을 붙이면 그 이름별로 [[tps|TPS]], [[mtt|응답 시간]], [[error-rate|에러]]가 따로 집계됩니다. nGrinder에서는 이것을 "test"라고 불렀습니다.

이름을 안 주면 "메서드 + 경로"가 이름이 됩니다. /users/123 처럼 경로에 ID가 들어가면 이름이 끝없이 늘어나니 name을 꼭 지정하세요.`,
    category: '스크립트',
  },
  iteration: {
    title: '반복 (iteration)',
    summary: 'vuser 가 run() 함수를 한 번 끝까지 실행하는 것',
    body: `[[vuser]] 하나는 테스트가 끝날 때까지 스크립트의 run() 을 계속 반복합니다. 한 번 도는 것이 반복 1회입니다. 한 반복 안에 [[request|요청]]이 여러 개 있을 수 있습니다.

[[threshold|종료 조건]]을 "반복 횟수"로 하면 vuser마다 정해진 횟수만 돌고 끝납니다.`,
    category: '스크립트',
  },
  vuser: {
    title: 'vuser (가상 사용자)',
    summary: '동시에 스크립트를 실행하는 가상의 사용자 한 명',
    body: `실제 사용자 한 명을 흉내 내며 스크립트를 [[iteration|반복]] 실행합니다. vuser 수는 "동시에 몇 명이 쓰고 있나"에 해당합니다.

vuser 수 = TPS가 아닙니다. vuser 하나가 응답을 기다리거나 [[think-time|생각 시간]] 동안 쉬는 동안에는 요청을 보내지 않기 때문입니다. 관계는 [[littles-law|리틀의 법칙]]을 보세요.

전체 vuser = [[agent|에이전트]] 수 × 에이전트당 vuser. sgrinder의 vuser는 비동기 태스크라, 에이전트 한 대가 수천 명도 가볍게 띄웁니다. nGrinder의 프로세스 × 스레드를 하나로 합친 개념입니다.`,
    see: ['ramp-up', 'agent'],
    category: '부하 설정',
  },
  'littles-law': {
    title: '리틀의 법칙',
    summary: '동시 사용자 = TPS × (응답 시간 + 생각 시간)',
    body: `줄 서기 이론의 기본 공식입니다. 부하 테스트에서는 이렇게 씁니다.

동시에 일하는 [[vuser]] 수 ≈ [[tps|TPS]] × ([[mtt|응답 시간]] + [[think-time|생각 시간]])

예: 응답 0.1초, 생각 시간 0.9초인 vuser 100명이면 TPS는 약 100입니다. 목표 TPS가 있으면 이 식으로 필요한 vuser 수를 거꾸로 구할 수 있습니다.

vuser를 늘렸는데 TPS가 그대로라면, 식에 따라 응답 시간이 늘어났다는 뜻이고 [[saturation|포화]] 상태입니다.`,
    category: '지표',
  },
  'think-time': {
    title: '생각 시간 (think time)',
    summary: '요청 사이에 일부러 쉬는 시간. 스크립트의 sleep()',
    body: `실제 사용자는 화면을 보고 다음 버튼을 누르기까지 시간이 걸립니다. 스크립트에서 sleep(초) 로 넣습니다.

생각 시간이 없으면 vuser 하나가 쉬지 않고 요청을 쏟아내서, 적은 [[vuser]]로도 높은 [[tps|TPS]]가 나옵니다. "최대 처리량"을 볼 때는 빼고, "실제 사용자 N명"을 흉내 낼 때는 넣으세요. [[littles-law|리틀의 법칙]] 참고.`,
    category: '스크립트',
  },
  saturation: {
    title: '포화 (saturation)',
    summary: '서버가 더는 처리량을 늘리지 못하고 줄을 세우기 시작한 상태',
    body: `[[vuser]]를 늘려도 [[tps|TPS]]가 더 오르지 않고 [[mtt|응답 시간]]과 [[p95]]만 길어지는 지점입니다. 이 근처가 서버의 실제 한계입니다.

포화 지점에서 [[monitoring|대상 서버 모니터링]]을 보면 병목을 찾을 수 있습니다. CPU가 100%면 계산이, CPU는 여유인데 느리면 DB·잠금·커넥션 풀 같은 대기가 원인인 경우가 많습니다.`,
    category: '지표',
  },
  'ramp-up': {
    title: '램프업 (ramp-up)',
    summary: 'vuser 를 한 번에 띄우지 않고 단계적으로 늘리는 것',
    body: `처음부터 모든 [[vuser]]가 한꺼번에 몰리면 서버가 실제보다 나쁘게 보이거나, 어느 부하에서 문제가 시작됐는지 알기 어렵습니다. 램프업은 vuser를 계단처럼 늘립니다.

• 처음 vuser: 시작할 때 띄울 수 (에이전트당)
• 단계마다 늘릴 vuser: 계단 한 칸의 높이
• 단계 간격: 계단 한 칸의 길이
• 첫 대기 시간: 첫 vuser를 띄우기 전에 기다리는 시간

계단마다 [[tps|TPS]]와 [[p95]]가 어떻게 변하는지 보면 [[saturation|포화]] 지점을 찾기 쉽습니다.

nGrinder 는 프로세스 수와 스레드 수를 따로 늘렸지만, sgrinder 의 vuser 는 가벼운 비동기 작업이라 vuser 수 하나로만 늘립니다.`,
    see: ['safe-distribution', 'ignore-samples'],
    category: '부하 설정',
  },
  slo: {
    title: '목표 (SLO)',
    summary: '이 테스트가 통과하려면 지켜야 할 에러율·응답 시간·처리량 기준',
    body: `Service Level Objective. "에러율 1% 이하, [[p95]] 300ms 이하, 평균 [[tps|TPS]] 1,000 이상"처럼 테스트 전에 정해 두는 합격선입니다.

리포트와 실시간 화면 맨 위에서 이 목표와 실제 값을 비교해 통과/주의/실패를 보여줍니다. 비워 둔 항목은 판정하지 않습니다. 목표가 없는 예전 테스트는 에러율 1% 이하를 기본으로 씁니다.

[[check]]가 하나라도 실패하면 목표를 지켰어도 "주의"로 표시합니다.`,
    see: ['error-rate', 'p95', 'tps'],
    category: '지표',
  },
  threshold: {
    title: '종료 조건',
    summary: '테스트를 시간으로 끝낼지, 반복 횟수로 끝낼지',
    body: `• 시간: 정한 시간이 지나면 끝냅니다. 예: 10m, 1h30m. 대부분 이쪽을 씁니다.
• vuser당 반복 횟수: 각 [[vuser]]가 [[iteration|반복]]을 정한 횟수만큼 하면 끝냅니다. "주문 1만 건 넣기"처럼 양이 정해진 작업에 맞습니다.

어느 쪽이든 끝날 때 진행 중인 요청은 [[graceful-stop]] 동안만 기다립니다.`,
    category: '부하 설정',
  },
  agent: {
    title: '에이전트',
    summary: '실제로 부하를 만드는 기계 (vuser 를 실행)',
    body: `[[controller|컨트롤러]]의 지시를 받아 [[vuser]]를 띄우고 요청을 보내는 프로그램입니다. 한 대로 부족하면 여러 대에 나눠 더 큰 부하를 만듭니다.

에이전트 자체가 바쁘면(CPU 100%, 네트워크 포화) 서버가 아니라 에이전트가 병목이 되어 결과가 틀립니다. 테스트 중 [[monitoring|에이전트 모니터링]]을 꼭 확인하세요.

관리자가 승인한 에이전트만 테스트에 쓰입니다. [[region|리전]]으로 묶을 수 있습니다.`,
    see: ['region', 'safe-distribution'],
    category: '구성 요소',
  },
  controller: {
    title: '컨트롤러',
    summary: '테스트를 관리하고 에이전트에게 일을 나눠 주는 서버',
    body: `이 웹 화면이 붙는 서버입니다. [[script|스크립트]]를 보관하고, 테스트를 시작하면 [[agent|에이전트]]들에게 스크립트와 설정을 보내고, 에이전트가 보내는 통계를 모아 [[timeline|실시간 차트]]와 리포트를 만듭니다.`,
    category: '구성 요소',
  },
  region: {
    title: '리전',
    summary: '에이전트를 위치나 네트워크별로 묶은 그룹',
    body: `예를 들어 서울과 도쿄에 [[agent|에이전트]]가 있다면, 리전을 골라 "도쿄 사용자가 서울 서버에 접속할 때"를 따로 시험할 수 있습니다. 비워 두면 모든 리전의 에이전트를 씁니다.`,
    category: '구성 요소',
  },
  'target-host': {
    title: '대상 호스트',
    summary: '부하를 받는 서버. 적어 두면 그 서버 자원도 함께 기록',
    body: `테스트하는 서버의 도메인입니다. 두 가지 일을 합니다.

1. IP를 함께 적으면 hosts 파일처럼 그 도메인을 해당 IP로 고정합니다. 운영 DNS를 바꾸지 않고 스테이징 서버를 시험할 때 씁니다.
2. 테스트 동안 그 서버의 CPU, 메모리, 네트워크를 [[monitoring|모니터링]]해서 리포트에 같이 남깁니다. [[saturation|포화]] 원인을 찾을 때 필요합니다.`,
    category: '모니터링',
  },
  monitoring: {
    title: '모니터링',
    summary: '테스트 중 에이전트와 대상 서버의 CPU, 메모리, 네트워크 기록',
    body: `[[sampling-interval|샘플링 간격]]마다 [[agent|에이전트]]와 [[target-host|대상 서버]]의 자원 사용량을 기록합니다.
• CPU: 100%에 붙어 있으면 계산이 병목
• 메모리: 계속 오르기만 하면 누수 의심
• 네트워크: 받음/보냄 바이트. 회선 한계에 닿으면 [[mttfb|MTTFB]]는 짧은데 [[mtt|MTT]]가 길어짐
• [[custom-monitor|사용자 지표]]: 서버가 직접 알려주는 값

부하 결과와 같은 시간축이라, "TPS가 꺾인 순간 DB 서버 CPU가 100%였다" 같은 원인을 바로 볼 수 있습니다.`,
    category: '모니터링',
  },
  'custom-monitor': {
    title: '사용자 지표',
    summary: '대상 서버가 직접 내보내는 값 (커넥션 수, 큐 길이 등)',
    body: `CPU나 메모리로는 안 보이는 값을 서버 쪽에서 알려주면 [[monitoring|모니터링]] 차트에 함께 그립니다. 예: DB 커넥션 풀 사용 수, 작업 큐 길이, 활성 세션 수. 최대 5개까지 받습니다(nGrinder와 같음).`,
    category: '모니터링',
  },
  bandwidth: {
    title: '응답 바이트',
    summary: '초당 받은 응답 데이터 양',
    body: `서버가 돌려준 응답 본문 크기의 합을 초 단위로 나눈 값입니다. 이 값이 네트워크 회선 한계에 가까우면, 서버는 멀쩡해도 [[mtt|응답 시간]]이 길어집니다. 이때 [[mttfb|MTTFB]]는 짧게 유지되는 것이 특징입니다.`,
    category: '지표',
  },
  'sampling-interval': {
    title: '샘플링 간격',
    summary: '통계와 모니터링 값을 몇 초마다 모을지',
    body: `기본은 1초입니다. 차트의 점 하나가 이 간격 하나이고, [[tps|TPS]]와 [[percentile|백분위]]도 이 구간마다 계산합니다.

몇 시간짜리 긴 테스트는 5~10초로 늘리면 데이터가 줄어듭니다. 대신 짧게 튀는 현상은 평평하게 보일 수 있습니다.`,
    category: '부하 설정',
  },
  'ignore-samples': {
    title: '무시할 샘플 수',
    summary: '처음 몇 구간을 최종 통계에서 빼는 것 (워밍업)',
    body: `테스트 초반에는 서버 캐시가 비어 있고, JIT 컴파일, 커넥션 풀 생성 같은 준비 작업 때문에 평소보다 느립니다. 이 구간을 리포트의 평균과 [[percentile|백분위]]에서 빼고 싶을 때 씁니다.

예: [[sampling-interval|샘플링 간격]] 1초에 10을 넣으면 처음 10초를 제외합니다. 차트에는 그대로 보입니다.`,
    category: '부하 설정',
  },
  'safe-distribution': {
    title: '에이전트 순차 시작 (safe distribution)',
    summary: '에이전트를 한꺼번에 말고 한 대씩 시간차로 시작',
    body: `여러 [[agent|에이전트]]가 같은 순간에 연결을 열면, 서버에 접속 폭주가 생겨 실제와 다른 에러가 날 수 있습니다. 켜면 에이전트를 몇 초 간격으로 차례대로 시작합니다. [[ramp-up|램프업]]과 함께 쓰면 부하가 더 부드럽게 오릅니다.`,
    category: '부하 설정',
  },
  'too-many-errors': {
    title: '에러가 많아도 계속',
    summary: '에러율이 매우 높아도 테스트를 자동으로 멈추지 않음',
    body: `기본으로는 10초 넘게 [[error-rate|에러율]]이 50%를 넘으면 테스트를 멈춥니다. 서버가 이미 쓰러졌는데 계속 두드리는 것을 막기 위해서입니다. 장애 상황을 일부러 재현하거나 복구 과정을 보려면 켜세요.`,
    category: '부하 설정',
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: '테스트가 끝날 때 진행 중 요청을 기다려 주는 시간',
    body: `시간이 다 되거나 중지를 누르면 새 [[iteration|반복]]은 바로 멈춥니다. 이미 보낸 요청은 이 시간 동안 기다렸다가, 넘으면 강제로 끊습니다. 그래서 응답 없는 서버나 무한 루프 스크립트가 있어도 테스트는 반드시 끝납니다.

강제로 끊긴 반복이 있으면 리포트에 표시됩니다. 마지막 구간 수치가 조금 적게 잡혔을 수 있다는 뜻입니다.`,
    category: '부하 설정',
  },
  timeout: {
    title: '요청 타임아웃',
    summary: '응답을 이만큼 기다려도 안 오면 실패로 처리',
    body: `요청 하나를 기다리는 최대 시간입니다. 넘으면 [[error-kinds|timeout 에러]]로 셉니다. 실제 서비스의 클라이언트 타임아웃과 맞춰 두면 "사용자가 실패를 본 비율"을 그대로 잴 수 있습니다.`,
    category: '부하 설정',
  },
  param: {
    title: 'param',
    summary: '테스트마다 스크립트에 넘기는 문자열',
    body: `[[script|스크립트]]를 고치지 않고 테스트마다 값을 바꾸고 싶을 때 씁니다. 스크립트에서 param 전역 변수로 읽습니다. 예: 대상 환경 이름, 상품 ID 범위.`,
    category: '스크립트',
  },
  insecure: {
    title: 'TLS 검증 생략',
    summary: '자체 서명 인증서를 쓰는 HTTPS 서버도 접속 허용',
    body: `테스트 서버가 정식 인증서 없이 HTTPS를 쓸 때 켭니다. 운영 서버에는 끄세요. 켜 두면 인증서 문제를 놓칠 수 있습니다.`,
    category: '부하 설정',
  },
  script: {
    title: '스크립트',
    summary: 'vuser 가 무엇을 할지 적은 Lua 코드',
    body: `[[lua|Lua]] 5.4로 작성합니다. 꼭 있어야 하는 것은 run(vu) 함수 하나입니다.
• options: 기본 [[vuser]] 수, 시간 등
• init(vu): vuser마다 처음 한 번 (로그인 등)
• run(vu): 계속 [[iteration|반복]]할 내용

http.get/post 로 [[request|요청]]을 보내고, [[check]]로 응답을 확인하고, sleep으로 [[think-time|생각 시간]]을 넣습니다. 저장할 때마다 [[revision|리비전]]이 남습니다.`,
    see: ['validation', 'resource'],
    category: '스크립트',
  },
  lua: {
    title: 'Lua',
    summary: '작고 빠른 스크립트 언어. sgrinder 스크립트 언어',
    body: `문법이 단순해서 처음 배우기 쉽습니다. 변수는 local 로 만들고, 블록은 end 로 닫고, 문자열은 .. 로 붙입니다.

sgrinder는 [[vuser]]마다 작은 Lua 실행기를 따로 둬서 서로 간섭하지 않습니다. 무한 루프가 있어도 [[graceful-stop]]이 지나면 강제로 멈춥니다.`,
    category: '스크립트',
  },
  json: {
    title: 'JSON',
    summary: 'API 가 주고받는 텍스트 데이터 형식',
    body: `스크립트에서 json.encode(표) 로 요청 본문을 만들고, json.decode(res.body) 로 응답을 Lua 표로 읽습니다. 응답이 JSON이 아니면 [[script-error|스크립트 에러]]가 납니다.`,
    category: '스크립트',
  },
  validation: {
    title: '스크립트 검증',
    summary: 'vuser 1명으로 스크립트를 한 번 돌려 보는 것',
    body: `부하를 주기 전에 [[vuser]] 1명으로 init, run을 한 번 실행해 보고 요청, 응답 상태, [[check]] 결과, print 출력을 보여줍니다. 오타나 잘못된 URL 같은 [[script-error|스크립트 에러]]를 미리 잡을 수 있습니다. 대상 서버에 요청이 실제로 갑니다.`,
    category: '스크립트',
  },
  revision: {
    title: '리비전',
    summary: '스크립트를 저장할 때마다 붙는 버전 번호',
    body: `저장할 때마다 r1, r2, r3 … 으로 늘어납니다. 테스트는 시작할 때의 리비전을 기록하므로, 나중에 스크립트가 바뀌어도 그 테스트가 정확히 어떤 코드로 돌았는지 알 수 있습니다. 예전 리비전을 열어 그 내용으로 되돌릴 수도 있습니다.`,
    category: '스크립트',
  },
  resource: {
    title: '리소스',
    summary: '스크립트가 함께 쓰는 파일 (CSV 계정 목록 등)',
    body: `[[script|스크립트]]와 같은 폴더에 올린 CSV, JSON 같은 파일입니다. 예: 로그인용 계정 목록을 users.csv로 두고 [[vuser]]마다 다른 계정을 쓰게 할 수 있습니다.`,
    category: '스크립트',
  },
  schedule: {
    title: '예약 실행',
    summary: '정한 시각에 테스트를 자동으로 시작',
    body: `새벽처럼 사람이 없는 시간이나 트래픽이 적은 시간에 돌릴 때 씁니다. 예약된 테스트는 목록의 "예약" 필터에서 보이고, 시작 전이면 취소할 수 있습니다. 시작 시각에 [[agent|에이전트]]가 모자라면 실패로 남습니다.`,
    category: '부하 설정',
  },
  timeline: {
    title: '타임라인 차트',
    summary: '시간에 따른 TPS, 응답 시간, 에러, vuser 변화',
    body: `가로축은 테스트 시작 뒤 경과 시간, 점 하나는 [[sampling-interval|샘플 구간]] 하나입니다. 모든 차트의 커서가 함께 움직이므로, 한 시점에서 [[tps|TPS]], [[p95]], 에러, [[vuser]]를 동시에 비교할 수 있습니다.

드래그하면 확대, 더블클릭하면 전체 보기입니다. "표로 보기"로 숫자를 직접 볼 수도 있습니다.`,
    category: '지표',
  },
  'env-var': {
    title: '환경 변수 (env)',
    summary: '스크립트 밖에 두는 값. env.BASE_URL 처럼 읽음',
    body: `스크립트에 직접 적지 않고 설정 화면에 두는 값입니다. 스크립트에서는 \`env.이름\`으로 읽습니다.

대상 서버 주소(BASE_URL)처럼 스테이징·운영마다 바뀌는 값을 여기 두면, 같은 [[script|스크립트]]를 고치지 않고 다른 서버에 돌릴 수 있습니다. 테스트마다 같은 이름으로 덮어쓸 수도 있습니다.

토큰이나 비밀번호는 [[secret|비밀값]]으로 표시하세요.`,
    see: ['secret', 'data-file'],
    category: '스크립트',
  },
  secret: {
    title: '비밀값',
    summary: '토큰·비밀번호처럼 숨겨야 하는 환경 변수. 암호화해 저장하고 결과에서 가림',
    body: `[[env-var|환경 변수]] 중 화면과 결과에 드러나면 안 되는 값입니다.

컨트롤러에 암호화해 저장하고, 화면에는 끝 두 글자만 보여 줍니다. 테스트를 시작할 때만 [[agent|에이전트]]로 보내고, [[error-sample|실패한 요청 샘플]]과 [[script-error|스크립트 에러]] 안에 값이 나오면 •••• 로 바꿉니다. Authorization, Cookie 같은 헤더도 항상 가립니다.`,
    category: '스크립트',
  },
  'data-file': {
    title: '데이터 파일 (CSV)',
    summary: '계정 목록처럼 vuser마다 다른 값을 주는 파일',
    body: `스크립트 옆에 올린 CSV 파일을 \`data.csv("users.csv")\`로 읽습니다. 첫 줄은 열 이름입니다.

- \`users:for_vu(vu)\`: vuser마다 고정된 한 줄 (vuser 1번은 1번째 줄). 로그인 계정처럼 겹치면 안 될 때
- \`users:next()\`: 부를 때마다 다음 줄. 여러 [[agent|에이전트]]가 나눠 가져서 겹치지 않음
- \`users:random()\`: 아무 줄

파일은 프로세스마다 한 번만 읽어 모든 vuser가 함께 씁니다. 테스트를 저장할 때의 [[revision|리비전]]으로 고정되므로, 나중에 파일을 바꿔도 끝난 테스트는 그대로입니다.`,
    see: ['env-var'],
    category: '스크립트',
  },
  'load-model': {
    title: '부하 모델',
    summary: '동시 사용자 수를 고정할지, 초당 요청 수를 고정할지',
    body: `**동시 사용자 수 고정** (닫힌 모델): [[vuser]] N명이 각자 끝나는 대로 다음 [[iteration|반복]]을 합니다. 서버가 느려지면 보내는 양도 저절로 줄어듭니다. "사용자 1,000명이 동시에 쓰면?"을 볼 때 맞습니다.

**초당 요청 수 고정** ([[arrival-rate|도착률]], 열린 모델): 서버가 느려지든 말든 1초에 정한 수만큼 반복을 시작합니다. "초당 500건을 버티나?"처럼 처리량 목표를 확인할 때 맞고, 느려진 만큼 결과가 좋게 나오는 착시([[coordinated-omission]])가 없습니다.`,
    see: ['arrival-rate', 'littles-law'],
    category: '부하 설정',
  },
  'arrival-rate': {
    title: '도착률 (초당 시작 반복 수)',
    summary: '1초에 몇 번 시나리오를 시작할지. 서버 속도와 상관없이 유지',
    body: `[[load-model|부하 모델]] 중 "초당 요청 수 고정"에서 정하는 값입니다. 스크립트의 run() 한 번이 반복 하나이므로, run() 안에 요청이 2개면 실제 요청은 두 배입니다.

[[vuser]] 수는 이 반복들을 돌릴 일꾼 수(최대치)입니다. 필요한 수는 [[littles-law|리틀의 법칙]]으로 어림합니다: 초당 반복 × 반복 한 번 걸리는 시간(초). 반복이 0.5초 걸리고 초당 200번이면 100명, 여유를 두어 150명쯤.

일꾼이 모두 바빠 시작하지 못한 반복은 [[dropped-iterations|놓친 반복]]으로 따로 셉니다.`,
    see: ['dropped-iterations', 'coordinated-omission'],
    category: '부하 설정',
  },
  'dropped-iterations': {
    title: '놓친 반복',
    summary: '도착률 테스트에서 vuser가 모자라 시작하지 못한 반복',
    body: `[[arrival-rate|도착률]] 테스트에서 정한 시각에 쉬고 있는 [[vuser]]가 하나도 없어 시작하지 못한 반복 수입니다.

줄을 세워 두었다가 늦게 보내지 않고 버리는 이유는, 늦게 보낸 요청의 응답 시간이 실제로 기다린 시간을 숨기기 때문입니다([[coordinated-omission]]).

0이 아니면 목표한 부하가 다 나가지 않은 것입니다. vuser를 늘리거나 [[agent|에이전트]]를 늘리세요. 서버가 느려져서 생겼다면 그 자체가 결과입니다.`,
    category: '지표',
  },
  'coordinated-omission': {
    title: 'Coordinated omission (측정 착시)',
    summary: '서버가 느려지면 요청도 덜 보내서, 느려진 시간이 통계에서 빠지는 현상',
    body: `[[vuser]] 수를 고정한 테스트에서는 서버가 1초 멈추면 vuser들도 그 1초 동안 새 요청을 못 보냅니다. 그 사이 "보냈어야 할" 요청들의 대기 시간이 통계에 없으니 [[p99]] 같은 꼬리 지연이 실제보다 좋게 나옵니다.

"초당 N건을 받았을 때 사용자 경험"이 궁금하면 [[arrival-rate|도착률]] 모델을 쓰세요. sgrinder는 도착률 모델에서 늦은 요청을 쌓아 두지 않고 [[dropped-iterations|놓친 반복]]으로 따로 셉니다.`,
    category: '지표',
  },
  'auto-stop': {
    title: '목표 초과 시 자동 중지',
    summary: '에러율이나 p95가 목표를 계속 넘으면 테스트를 멈춤',
    body: `최근 N초 동안의 [[error-rate|에러율]]이나 [[p95]]가 [[slo|목표]]를 넘으면 컨트롤러가 테스트를 멈춥니다. 한두 요청이 튄 걸로 멈추지 않도록 구간 전체(최소 20건)를 봅니다.

운영 서버를 실수로 쓰러뜨리지 않게 하는 안전장치이고, 이미 실패한 테스트를 끝까지 기다리지 않게 해 줍니다. 평균 TPS 하한은 [[ramp-up|램프업]] 중에 낮게 나오므로 중지 조건에 쓰지 않습니다.`,
    see: ['slo', 'too-many-errors'],
    category: '부하 설정',
  },
  baseline: {
    title: '기준 실행',
    summary: '같은 스크립트의 다른 실행을 비교할 기준으로 정한 실행',
    body: `튜닝이나 배포 전에 돌린 결과를 기준으로 정해 두면, 같은 [[script|스크립트]]로 돈 다른 테스트의 리포트에 "기준 대비" 변화가 나옵니다. 스크립트마다 하나만 정할 수 있습니다.

정하지 않으면 바로 앞 실행과 비교합니다. 여러 실행을 나란히 보려면 테스트 목록에서 2~4개를 골라 "비교"를 누르세요.`,
    category: '지표',
  },
  'error-sample': {
    title: '실패한 요청 샘플',
    summary: '실패한 요청과 응답 본문을 에러 종류마다 몇 건씩 보관',
    body: `"HTTP 500이 3,000번"만으로는 원인을 모릅니다. sgrinder는 요청 이름과 에러 종류마다 처음 5건(전체 200건까지)의 요청·응답 헤더와 본문(4KB까지)을 남깁니다.

[[check]]에 응답을 함께 넘기면(\`check(ok, "이름", res)\`) 200 응답인데 내용이 틀린 경우도 남습니다.

Authorization·Cookie 헤더와 [[secret|비밀값]]은 가려집니다. "curl 로 복사"로 같은 요청을 터미널에서 다시 보내 볼 수 있습니다.`,
    category: '에러',
  },
  'agent-saturation': {
    title: '에이전트 포화',
    summary: '부하를 만드는 쪽 CPU가 한계라 측정값을 믿기 어려운 상태',
    body: `[[agent|에이전트]] CPU가 90%를 넘으면 요청을 제때 보내지 못하고, 응답을 받은 시각도 늦게 기록됩니다. 그러면 응답 시간이 서버 탓이 아닌데도 길게 나옵니다.

이럴 때는 에이전트를 늘리거나 에이전트당 [[vuser]]를 줄이세요. 실시간 화면과 리포트에 경고가 뜹니다.`,
    see: ['saturation'],
    category: '모니터링',
  },
  cidr: {
    title: '대역 (CIDR)',
    summary: '주소 범위를 적는 방법. 10.0.1.0/24 는 10.0.1.0 ~ 10.0.1.255 의 256개 주소',
    body: `IP 주소 범위를 "시작 주소/접두사 길이"로 적는 방법입니다. 슬래시 뒤 숫자가 클수록 범위가 좁습니다. /24 는 256개, /22 는 1024개 주소입니다.

[[discovery|주변 서버 탐색]]은 사설 대역(10.x, 172.16~31.x, 192.168.x)에서 /22 보다 좁은 범위만 탐색합니다. AWS, GCP, NCP 의 VPC 서브넷도 보통 이 사설 대역을 씁니다.`,
    see: ['discovery'],
    category: '구성 요소',
  },
  discovery: {
    title: '주변 서버 탐색',
    summary: '에이전트가 같은 사설 네트워크의 HTTP 서버를 찾아 테스트 대상과 스크립트를 추천하는 기능',
    body: `[[agent|에이전트]]가 자기 네트워크 [[cidr|대역]]에서 웹 포트(80, 443, 8080 등)를 초당 50회 정도로 천천히 두드려 보고, 응답하는 서버의 첫 화면, 헬스 체크(/health 등), [[openapi|OpenAPI 문서]]를 읽습니다. 클라우드 API 를 쓰지 않아 AWS, GCP, NCP 어디서든 똑같이 동작합니다.

보안 장비가 포트 탐색을 공격으로 볼 수 있으니 기본으로 꺼져 있고, 켠 뒤에도 탐색할 때마다 대역을 확인받습니다. 찾은 서버라도 부하 테스트 허가가 있는 곳에만 테스트하세요.`,
    see: ['cidr', 'openapi'],
    category: '구성 요소',
  },
  openapi: {
    title: 'OpenAPI (Swagger) 문서',
    summary: '서버가 가진 API 목록과 입력 형식을 적은 JSON 문서',
    body: `Spring 의 springdoc(/v3/api-docs), FastAPI(/openapi.json) 같은 프레임워크가 자동으로 만들어 주는 API 설명서입니다. [[discovery|주변 서버 탐색]]은 이 문서에서 입력 없이 부를 수 있는 GET 엔드포인트를 골라 추천 스크립트를 만듭니다.`,
    category: '구성 요소',
  },
} satisfies Record<string, GlossaryTerm>

export type TermId = keyof typeof TERMS

export const isTermId = (id: string): id is TermId => id in TERMS

export type BodyPart = { text: string } | { term: TermId; label: string }

/** [[id]] / [[id|글자]] 를 나눔 */
export function parseBody(body: string): BodyPart[] {
  const out: BodyPart[] = []
  const re = /\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g
  let last = 0
  for (const m of body.matchAll(re)) {
    if (m.index > last) out.push({ text: body.slice(last, m.index) })
    const id = m[1]
    if (isTermId(id)) out.push({ term: id, label: m[2] ?? TERMS[id].title })
    else out.push({ text: m[2] ?? id })
    last = m.index + m[0].length
  }
  if (last < body.length) out.push({ text: body.slice(last) })
  return out
}
