import { matchPath } from 'react-router'
import type { PageContext } from '@/shared/api'

interface PageInfo {
  context: PageContext
  /** 이 화면에서 바로 물어볼 만한 질문 */
  suggestions: string[]
}

const GENERAL = ['부하 테스트가 처음이에요. 어떻게 시작하나요?', 'TPS, vuser, 응답 시간의 관계를 설명해 주세요']

/** 지금 보고 있는 화면을 AI 에게 알려 줄 정보로 바꿉니다. */
export function pageInfo(pathname: string, search: string): PageInfo {
  const params = new URLSearchParams(search)
  const path = pathname + search
  const m = (p: string) => matchPath(p, pathname)

  if (m('/tests/new'))
    return {
      context: { path, title: '새 테스트' },
      suggestions: ['처음인데 어떤 값을 넣어야 하나요?', '램프업은 얼마로 잡는 게 좋아요?', ...GENERAL.slice(0, 1)],
    }
  const test = m('/tests/:id')
  if (test)
    return {
      context: { path, title: '테스트 상세', test_id: test.params.id },
      suggestions: ['이 테스트 결과를 해석해 주세요', '병목이 어디인지 찾아 주세요', '다음에는 어떤 조건으로 테스트하면 좋을까요?'],
    }
  if (m('/scripts/edit'))
    return {
      context: { path, title: '스크립트 편집', script_path: params.get('path') ?? undefined },
      suggestions: ['이 스크립트를 설명해 주세요', '로그인 후 API 를 부르는 시나리오로 바꿔 주세요', 'think time 은 어떻게 넣나요?'],
    }
  if (m('/scripts'))
    return {
      context: { path, title: '스크립트 목록' },
      suggestions: ['내 서버 주소로 테스트 스크립트를 만들어 주세요', ...GENERAL],
    }
  const agent = m('/agents/:id')
  if (agent)
    return {
      context: { path, title: '에이전트 상세', agent_id: agent.params.id },
      suggestions: ['이 에이전트 자원 사용량이 괜찮은가요?', ...GENERAL.slice(0, 1)],
    }
  if (m('/agents'))
    return {
      context: { path, title: '에이전트' },
      suggestions: ['에이전트 상태를 점검해 주세요', '에이전트는 몇 대가 필요한가요?'],
    }
  if (m('/glossary')) return { context: { path, title: '용어 사전' }, suggestions: ['p95 와 p99 는 언제 보나요?', ...GENERAL] }
  if (m('/settings')) return { context: { path, title: '설정' }, suggestions: GENERAL }
  return {
    context: { path, title: '테스트 목록' },
    suggestions: ['최근 테스트 결과를 비교해 주세요', '지금 실행 중인 테스트가 있나요?', ...GENERAL.slice(0, 1)],
  }
}
