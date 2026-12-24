/** FF14 DPS Analyzer：装備に装着したマテリアの種類と集計。 */

/** マテリアの種類。段階が変わると効果量も変わるため、段階ごとに登録する。 */
export const FF14_MATERIA = {
  'savage-aim-xii': {
    ja: '武略のハイアルテマテリジャ',
    en: 'Savage Aim Materia XII',
    stat: { ja: 'クリティカル', en: 'Critical Hit' },
    value: 54,
  },
  'heavens-eye-xii': {
    ja: '天眼のハイアルテマテリジャ',
    en: "Heavens' Eye Materia XII",
    stat: { ja: 'ダイレクトヒット', en: 'Direct Hit' },
    value: 54,
  },
  'savage-might-xii': {
    ja: '雄略のハイアルテマテリジャ',
    en: 'Savage Might Materia XII',
    stat: { ja: '意思力', en: 'Determination' },
    value: 54,
  },
} as const;

export type MateriaId = keyof typeof FF14_MATERIA;
export const MATERIA_IDS = Object.keys(FF14_MATERIA) as [MateriaId, ...MateriaId[]];

/** 装備の部位。並び順は表示順。 */
export const GEAR_SLOTS = {
  weapon: { ja: '武器', en: 'Weapon' },
  head: { ja: '頭', en: 'Head' },
  body: { ja: '胴', en: 'Body' },
  hands: { ja: '手', en: 'Hands' },
  legs: { ja: '脚', en: 'Legs' },
  feet: { ja: '足', en: 'Feet' },
  earrings: { ja: '耳', en: 'Earrings' },
  necklace: { ja: '首', en: 'Necklace' },
  bracelet: { ja: '腕', en: 'Bracelet' },
  ring1: { ja: '指輪1', en: 'Ring 1' },
  ring2: { ja: '指輪2', en: 'Ring 2' },
} as const;

export type GearSlot = keyof typeof GEAR_SLOTS;
export const GEAR_SLOT_IDS = Object.keys(GEAR_SLOTS) as [GearSlot, ...GearSlot[]];

export type MateriaSlots = Record<GearSlot, readonly MateriaId[]>;

export interface MateriaCount {
  id: MateriaId;
  count: number;
  /** 効果量の合計 */
  total: number;
}

/** マテリアを種類ごとに数える。並びは FF14_MATERIA の順。 */
export function countMateria(materia: readonly MateriaId[]): MateriaCount[] {
  return MATERIA_IDS.flatMap((id) => {
    const count = materia.filter((entry) => entry === id).length;
    return count > 0 ? [{ id, count, total: count * FF14_MATERIA[id].value }] : [];
  });
}
