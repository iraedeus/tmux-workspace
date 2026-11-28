import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseDeps, parseStatus } from '../src/agents/plans.ts'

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
