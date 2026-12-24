import { describe, expect, it } from 'vitest';
import entries from '../content/ff14-dps/materia.json';
import { GEAR_SLOT_IDS, countMateria, type MateriaId } from './ff14Materia';

describe('countMateria', () => {
  it('種類ごとの個数と効果量を、決まった順で返す', () => {
    expect(countMateria(['savage-might-xii', 'savage-aim-xii', 'savage-aim-xii'])).toEqual([
      { id: 'savage-aim-xii', count: 2, total: 108 },
      { id: 'savage-might-xii', count: 1, total: 54 },
    ]);
  });

  it('装着していなければ空を返す', () => {
    expect(countMateria([])).toEqual([]);
  });

  // ゲーム内のステータス画面の合計値と照合済みの個数
  it.each([
    ['VPR', { 'savage-aim-xii': 8, 'heavens-eye-xii': 7, 'savage-might-xii': 2 }],
    ['BLM', { 'savage-aim-xii': 10, 'heavens-eye-xii': 6, 'savage-might-xii': 1 }],
  ])('%sの登録内容が確認済みの個数と一致する', (job, expected) => {
    const slots = entries.find((entry) => entry.job === job)?.slots;
    if (!slots) throw new Error(`${job} の登録がありません。`);
    const materia = GEAR_SLOT_IDS.flatMap((slot) => slots[slot] as MateriaId[]);
    expect(Object.fromEntries(countMateria(materia).map(({ id, count }) => [id, count]))).toEqual(
      expected,
    );
  });
});
