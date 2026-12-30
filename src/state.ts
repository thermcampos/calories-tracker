import type { Macro } from "./macros";
import { FoodItem, PreWorkoutTime, RegularItem, SharedDay } from "./types";

interface AppState {
  currentHighlightIndex: number;
  searchTimeout: number | null;
  searchResults: FoodItem[];
  calendarDailyCalories: Record<string, number>; // YYYY-MM-DD -> calories
  isSharedView: boolean;
  sharedData: SharedDay | null;
  userTimezone: string;
  todayDateString: string;
  preWorkoutTime?: PreWorkoutTime;
  regularItems: RegularItem[];
  regularItemsLoaded: boolean;
  macroFilter: Macro | null; // the food log shows only foods of this main macro
}

export const appState: AppState = {
  currentHighlightIndex: -1,
  searchTimeout: null,
  searchResults: [],
  calendarDailyCalories: {},
  isSharedView: false,
  sharedData: null,
  userTimezone: '',
  todayDateString: '',
  regularItems: [],
  regularItemsLoaded: false,
  macroFilter: null
};
