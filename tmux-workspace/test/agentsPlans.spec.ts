import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseDeps, parseGeneralPlan, parseStatus } from '../src/agents/plans.ts'

test('a status of the skills\' format: its word, and the commit in backquotes', () => {
  assert.deepEqual(parseStatus('ожидает'), { status: 'waiting' })
  assert.deepEqual(parseStatus('план'), { status: 'planned' })
  assert.deepEqual(parseStatus('спека'), { status: 'spec' })
  assert.deepEqual(parseStatus('в работе'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('принято `0c5d1ef` — PR #68 влит'), { status: 'done', commit: '0c5d1ef' })
  assert.deepEqual(parseStatus('принято — правки в `~/.claude/skills`, вне git'), { status: 'done' })
  assert.deepEqual(parseStatus('отменено — не понадобилось'), { status: 'cancelled' })
})

test('the word of the format wins over the words of its comment', () => {
  assert.deepEqual(parseStatus('в работе — S02 уже принят и влит'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('ожидает — после выполнения этапа 03'), { status: 'waiting' })
})

test('a status written before the format: told by its words', () => {
  assert.deepEqual(
    parseStatus('выполнен 2026-11-26, PR #68 влит в базовую ветку (`0c5d1ef`). Расхождения с дизайном — в «Расхождениях».'),
    { status: 'done', commit: '0c5d1ef' },
  )
  assert.deepEqual(parseStatus('Принято и закоммичено в `629f9bd`. Отступление исполнителя: …'), { status: 'done', commit: '629f9bd' })
  assert.deepEqual(parseStatus('Закоммичено в `2d6d864`. Выполнен по плану ревьюера.'), { status: 'done', commit: '2d6d864' })
  assert.deepEqual(parseStatus('согласован владельцем 2026-11-26, вопросы 1–7 закрыты. Слой 1 в работе.'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('согласован владельцем 2026-11-27. Следующий шаг — спеки слоя 1 (`specs/layer-1.md`).'), { status: 'planned' })
  assert.deepEqual(parseStatus('Отменён: владелец решил иначе.'), { status: 'cancelled' })
})

test('no status, or one with no known word, is waiting; a backquoted word that is no hash is no commit', () => {
  assert.deepEqual(parseStatus(''), { status: 'waiting' })
  assert.deepEqual(parseStatus('что-то своё про `general-plan.md`'), { status: 'waiting' })
  assert.deepEqual(parseStatus('принято `deadbeefz`'), { status: 'done' })
})

test('dependencies: none, a list, a range, a layer', () => {
  const none = { ids: [], layers: [] }
  for (const t of ['—', '-', '', 'нет', 'Нет.']) assert.deepEqual(parseDeps(t), none, t)
  assert.deepEqual(parseDeps('S01'), { ids: ['S01'], layers: [] })
  assert.deepEqual(parseDeps('S01, S03'), { ids: ['S01', 'S03'], layers: [] })
  assert.deepEqual(parseDeps('P0'), { ids: ['P0'], layers: [] })
  assert.deepEqual(parseDeps('S01–S04'), { ids: ['S01', 'S02', 'S03', 'S04'], layers: [] })
  assert.deepEqual(parseDeps('S08-S10, P0'), { ids: ['S08', 'S09', 'S10', 'P0'], layers: [] })
  assert.deepEqual(parseDeps('слой 1'), { ids: [], layers: [1] })
  assert.deepEqual(parseDeps('слой 1, S07'), { ids: ['S07'], layers: [1] })
})

test('dependencies of stages are their numbers', () => {
  assert.deepEqual(parseDeps('01, 02'), { ids: ['01', '02'], layers: [] })
  assert.deepEqual(parseDeps('01–03'), { ids: ['01', '02', '03'], layers: [] })
})

test('dependencies written before the format: the ids of the first sentence, hashes left out', () => {
  assert.deepEqual(parseDeps('S04. Файлы `components/sidebar.tsx`, `tests/S09.test.tsx`.'), { ids: ['S04'], layers: [] })
  assert.deepEqual(parseDeps('Принятый S02. Файлы `components/sidebar.tsx`.'), { ids: ['S02'], layers: [] })
  assert.deepEqual(parseDeps('S05 и исправление `5123ecf`. Файлы S06.'), { ids: ['S05'], layers: [] })
  assert.deepEqual(parseDeps('S01, S01'), { ids: ['S01'], layers: [] })
})

const generalPlan = `# Общий план: блок \`agents-map\`

**Статус:** согласован владельцем 2026-11-28.

## Этапы

### Этап 01. \`01-skill-format\` — формат в скиллах

**Статус:** принято — вне git
**Зависит:** —

- **Цель:** скиллы пишут статусы одинаково.

### Этап 02. \`02-parser\` — разбор \`.agents\`

**Статус:** в работе
**Зависит:** 01

### Этап 03. \`03-graph\` — граф

**Статус:** ожидает
**Зависит:** 02

### Этап 04. \`04-docked\` — панель

**Статус:** ожидает
**Зависит:** 02, 03
`

test('the general plan: each stage with its number, folder, title, status, dependencies and line', () => {
  const plan = parseGeneralPlan(generalPlan)

  assert.equal(plan.title, 'Общий план: блок agents-map')
  assert.deepEqual(plan.stages, [
    { id: '01', name: '01-skill-format', title: 'формат в скиллах', line: 7, status: { status: 'done' }, deps: [] },
    { id: '02', name: '02-parser', title: 'разбор .agents', line: 14, status: { status: 'in_progress' }, deps: ['01'] },
    { id: '03', name: '03-graph', title: 'граф', line: 19, status: { status: 'waiting' }, deps: ['02'] },
    { id: '04', name: '04-docked', title: 'панель', line: 24, status: { status: 'waiting' }, deps: ['02', '03'] },
  ])
})

const oldGeneralPlan = `# Общий план: первая версия модуля \`initializers\`

**Статус:** согласован (решения владельца — в конце).

## Этапы

Зависимости: \`01 → 02 → {03, 04} → 05\`. Этапы 03 и 04 друг от друга не зависят.

### Этап 01. \`01-core-prerequisites\` — общие функции в \`core\`

- **Статус:** выполнен 2026-11-26, PR #68 влит в базовую ветку (\`0c5d1ef\`).
- **Цель:** четыре функции в \`core\`.

### Этап 02. \`02-contracts\` — ошибки и абстракции

- **Статус:** выполнен 2026-11-26, PR #69 и #70 влиты (\`ec41c11\`).

### Этап 03. \`03-partitioners\` — способы разбиения

### Этап 04. \`04-component-estimation\` — оценка пары

### Этап 05. \`05-cluster-initializer\` — сопоставители
`

test('a general plan from before the format: statuses in list items, dependencies in one line of arrows', () => {
  const stages = parseGeneralPlan(oldGeneralPlan).stages

  assert.deepEqual(stages.map(s => [s.id, s.status, s.deps]), [
    ['01', { status: 'done', commit: '0c5d1ef' }, []],
    ['02', { status: 'done', commit: 'ec41c11' }, ['01']],
    ['03', undefined, ['02']],
    ['04', undefined, ['02']],
    ['05', undefined, ['03', '04']],
  ])
  assert.equal(stages[0]?.title, 'общие функции в core')
})

test('stages with no dependencies written follow one another; a stage without a folder name has none', () => {
  const stages = parseGeneralPlan('## Этап 1 — первый\n\n## Этап 2. Второй\n\n**Статус:** план\n\n## Этап 3. `03-third` — третий\n').stages

  assert.deepEqual(stages.map(s => [s.id, s.name, s.title, s.deps, s.status?.status]), [
    ['01', undefined, 'первый', [], undefined],
    ['02', undefined, 'Второй', ['01'], 'planned'],
    ['03', '03-third', 'третий', ['02'], undefined],
  ])
})

test('a plan with no stages has none', () => {
  assert.deepEqual(parseGeneralPlan('# План\n\nТекст.\n').stages, [])
})

test('a stage ends at a heading of its level; what follows is not its, and its dependencies stay as written', () => {
  const stages = parseGeneralPlan('### Этап 01. `01-a` — а\n**Зависит:** —\n\n### Этап 02. `02-b` — б\n**Зависит:** —\n\n## Решения владельца\n\n**Статус:** чужой\n\n### Этап 03. `03-c` — в\n').stages

  assert.deepEqual(stages.map(s => [s.id, s.deps, s.status]), [['01', [], undefined], ['02', [], undefined], ['03', ['02'], undefined]])
})
