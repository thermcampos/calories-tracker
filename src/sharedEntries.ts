import { foodDatabase } from './foodDatabase';
import { FoodStorage } from './types';

const PERIODS = ['pre-workout', 'breakfast', 'second-breakfast', 'lunch', 'snacks', 'dinner', 'night-snacks'];

const toNumber = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);

// A shared day is free-form JSON written by whoever created the link: keep only
// entries for known foods and force every field into its expected type.
export function parseSharedEntries(json: string): FoodStorage[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter(entry => foodDatabase.some(food => food.name === entry?.name))
    .map(entry => ({
      id: String(entry.id ?? ''),
      name: String(entry.name),
      grams: toNumber(entry.grams),
      calories: toNumber(entry.calories),
      protein: toNumber(entry.protein),
      fat: toNumber(entry.fat),
      carbs: toNumber(entry.carbs),
      fiber: toNumber(entry.fiber),
      time: /^\d{2}:\d{2}$/.test(entry.time) ? entry.time : '',
      date: String(entry.date ?? ''),
      alkaline: entry.alkaline === true,
      periodGroup: PERIODS.includes(entry.periodGroup) ? entry.periodGroup : null,
    }));
}
