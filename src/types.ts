type FoodCategory = 'fats' | 'proteins' | 'carbs' | 'leaves' | 'fruits' | 'low carb' | 'dairy';

export type FoodItem = {
  name: string;
  nameEn: string;
  info: { calories: number, protein: number, fat: number, carbs: number, fiber: number, category: FoodCategory, alkaline: boolean, bestFor: string[] }
}

export type FoodStorage = {
  id?: string;
  name: string;
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  time: string;
  date: string;
  alkaline: boolean | null;
  periodGroup: string | null;
};

export type UserSettings = {
  id?: string;
  caloriesGoal?: number | null;
  proteinGoal?: number | null;
  fatGoal?: number | null;
  carboGoal?: number | null;
  fiberGoal?: number | null;
  bodyWeight?: number | null;
  height?: number | null;
  bmi?: number | null;
  bmiResult?: string | null;
  goalName?: string;
  isActive?: boolean;
  timezone?: string | null;
  autoLoadSuggestions?: boolean;
  preWorkoutTime?: string;
  updatedAt?: string;
};

// What the holder of a share link gets to see
export type SharedDay = {
  userName: string;
  date: string;
  foodEntries: string; // JSON stringified FoodStorage[]
};

export type MealPeriod = 'pre-workout' | 'breakfast' | 'second-breakfast' | 'lunch' | 'snacks' | 'dinner' | 'night-snacks';

export type PreWorkoutTime = {
  before?: MealPeriod;
  after?: MealPeriod;
};

export type MealGroup = {
  period: MealPeriod;
  label: string;
  entries: FoodStorage[];
  totalCalories: number;
  totalProtein: number;
  totalFat: number;
  totalCarbs: number;
  isExpanded: boolean;
};

export type AlternativeResult = {
  food: FoodItem;
  quantityGrams: number;
};

export type ExportInputDates = {
  start: string;
  end: string
};

export type ExportDateValidation = {
  valid: boolean;
  message: string
};

export type RegularItem = {
  id?: string;
  name: string;
  grams: number;
  periodGroup: string;
  userId?: string;
};

export type ExerciseEntry = {
  id?: string;
  name: string;
  duration?: number | null;
  calories?: number | null;
  distance?: number | null;
  observations?: string | null;
  date: string;
  userId?: string;
};
