export type Macro = 'protein' | 'fat' | 'carbs';

// The macro giving a food the most calories, or null when it has none of the three
export function mainMacro({ protein, fat, carbs }: Record<Macro, number>): Macro | null {
  const calories: [Macro, number][] = [['protein', protein * 4], ['carbs', carbs * 4], ['fat', fat * 9]];
  const [macro, most] = calories.sort((a, b) => b[1] - a[1])[0];
  return most > 0 ? macro : null;
}
