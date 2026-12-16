import { Field } from '@/shared/ui'
import type { OverrideInputs } from '../model/use-start-test'

/** 스크립트 options 를 이번 실행에서만 덮어쓰는 칸. 비워 두면 스크립트 값. */
export function OverrideFields({
  value,
  onChange,
  placeholders,
}: {
  value: OverrideInputs
  onChange(v: OverrideInputs): void
  placeholders?: Partial<Record<keyof OverrideInputs, string>>
}) {
  const set = (k: keyof OverrideInputs) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [k]: e.target.value })
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
      <Field label="vuser 수" inputMode="numeric" value={value.vusers} onChange={set('vusers')} placeholder={placeholders?.vusers ?? '스크립트 값'} />
      <Field label="테스트 시간" value={value.duration} onChange={set('duration')} placeholder={placeholders?.duration ?? '예: 30s, 5m'} />
      <Field label="램프업" value={value.ramp_up} onChange={set('ramp_up')} placeholder={placeholders?.ramp_up ?? '예: 10s'} />
      <Field label="vuser당 반복" inputMode="numeric" value={value.iterations} onChange={set('iterations')} placeholder={placeholders?.iterations ?? '제한 없음'} />
    </div>
  )
}
