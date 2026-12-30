export type Macro = 'protein' | 'fat' | 'carbs';

// The macro a food has the most grams of, or null when it has none of the three.
// Grams, not calories: by calories, whole eggs or chicken thigh would count as fat.
export function mainMacro({ protein, fat, carbs }: Record<Macro, number>): Macro | null {
  const grams: [Macro, number][] = [['protein', protein], ['carbs', carbs], ['fat', fat]];
  const [macro, most] = grams.sort((a, b) => b[1] - a[1])[0];
  return most > 0 ? macro : null;
}
