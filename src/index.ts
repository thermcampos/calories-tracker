import { foodDatabase } from './foodDatabase.js';
import {
  getButtonById,
  getButtonListByClassName,
  getDivById,
  getInputById,
  showFoodPreview,
} from './utils/domUtils.js';
import {
  AlternativeResult,
  ExerciseEntry,
  FoodItem,
  FoodStorage,
  MealGroup,
  MealPeriod,
  PreWorkoutTime,
  RegularItem,
  UserSettings,
} from './types.js';
import { AppwriteAuth, AppwriteDB, REGULAR_ITEMS_COLLECTION_ID, SHARE_TTL_DAYS } from './appwrite.js';
import swal from 'sweetalert';
import {
  closeMobileMenu,
  getCleanName,
  getIcon,
  hideLoading,
  hideSearchResults,
  navigateResultsKeyboard,
  scrollToCalendarView,
  showLoading,
  toggleCardHandler,
  toggleMobileMenu,
  timeToMinutes,
  enforceIntegerInput,
  escapeHtml,
  formatDateForInput,
  downloadFile
} from './Utils';
import { showAuthForms, showLoginForm, hideAuthForms, closeAuthModal, setupShowPassword } from './auth';
import { appState } from "./state";
import { parseSharedEntries } from './sharedEntries';
import { getNutritionInfo, NutritionInfo } from './claudeService';
import { mainMacro, type Macro } from './macros';
import { getCurrentDate, type CurrentDateResult } from './utils/dateUtils.js';

// PWA Service Worker Registration
import { registerSW } from 'virtual:pwa-register';
import { handleExportMarkdown, initializeExportDates } from './markdownExport';
import { collectAccountData, deleteAccount } from './accountData';
import { hasConsented, recordConsent } from './consent';
import { handleEmailLink, setupPasswordAndVerification, showVerificationNotice } from './accountEmails';

const updateSW = registerSW({
  onNeedRefresh() {
    swal({
      title: 'Update Available',
      text: 'New content is available. Reload to update?',
      icon: 'info',
      buttons: ['Later', 'Update Now']
    }).then((willUpdate) => {
      if (willUpdate) {
        updateSW(true)
      }
    })
  },
  onOfflineReady() {
    console.log('App ready to work offline')
  },
})

// App state
let selectedDate = new Date();
let currentViewDate = new Date();
let selectedFood: FoodItem | null = null; // review here
let currentUser: any | null = null;

let currentAlternatives: AlternativeResult[] = [];

// Track dismissed suggestion IDs so they don't reappear immediately
let dismissedSuggestions: Set<string> = new Set();

// Track whether suggestions panel is currently dismissed
let isSuggestionsDismissed = false;

// User preference for auto-loading suggestions
let autoLoadSuggestions = true;

// Local cache of food entries for the selected date
let currentFoodEntries: FoodStorage[] = [];

// Initialize when page loads
document.addEventListener('DOMContentLoaded', async function() {
  await initializeAuth();
  updateCurrentDate();
  setupEventListeners();
  document.addEventListener('visibilitychange', reloadIfSessionChanged);
});

async function initTimezone() {
  try {
    const allDocs = await AppwriteDB.getUserSettings();
    const globalSettings = allDocs.find((d: any) => !d.goalName);
    appState.userTimezone = globalSettings?.timezone ?? '';
    autoLoadSuggestions = globalSettings?.autoLoadSuggestions ?? true;
    appState.preWorkoutTime = parsePreWorkoutTime(globalSettings?.preWorkoutTime);
  } catch {
    appState.userTimezone = '';
    autoLoadSuggestions = true;
    appState.preWorkoutTime = undefined;
  }
  
  // Initialize suggestions panel visibility based on auto-load preference
  initializeSuggestionsPanel();
  
  const result = getCurrentDate(appState.userTimezone);
  selectedDate = result.dateTime;
  currentViewDate = new Date(result.dateTime);
  appState.todayDateString = result.date;
}

function initializeSuggestionsPanel() {
  const suggestionsSection = getDivById('suggestionsSection');
  const loadBtn = getButtonById('loadSuggestionsBtn');
  
  if (!autoLoadSuggestions) {
    // Auto-load disabled: hide panel, show load button
    suggestionsSection.classList.add('hidden');
    loadBtn.classList.remove('hidden');
    isSuggestionsDismissed = true;
  } else {
    // Auto-load enabled: show panel, hide load button
    suggestionsSection.classList.remove('hidden');
    loadBtn.classList.add('hidden');
    isSuggestionsDismissed = false;
  }
}

async function initializeAuth() {
  // Check if this is a shared view first
  const urlParams = new URLSearchParams(window.location.search);
  const shareId = urlParams.get('share');

  if (shareId) {
    await checkSharedView();
    return;
  }

  showLoading();

  try {
    if (await handleEmailLink()) return;

    currentUser = await AppwriteAuth.getCurrentUser();

    if (currentUser) {
      await showMainApp();
      await initTimezone();
      await selectDate(selectedDate);
    } else {
      showAuthForms();
    }
  } catch (error) {
    console.error('Initialize app error:', error);
    showAuthForms();
  } finally {
    hideLoading();
  }
}



async function handleLogin(e: SubmitEvent) {
  e.preventDefault();
  showLoading();

  const email = getInputById('loginEmail').value;
  const password = getInputById('loginPassword').value;

  try {
    await AppwriteAuth.login(email, password);
    currentUser = await AppwriteAuth.getCurrentUser();

    closeAuthModal();
    await showMainApp();
    await initTimezone();
    await selectDate(selectedDate);

  } catch (error) {
    console.error('Login error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Login failed: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

function setupBMICalculator() {
  const bodyWeight = getInputById('bodyWeight').value;
  const height = getInputById('height').value;
  
  if (!bodyWeight || !height || parseFloat(height) === 0) {
    // A BMI left over from removed measurements must not be saved
    getInputById('bmi').value = '';
    getInputById('bmiResult').value = '';
    return;
  }

  const bmi = (parseFloat(bodyWeight) / ((parseFloat(height) / 100) ** 2)).toFixed(1);
  getInputById('bmi').value = bmi;
  const bmiResult = getInputById('bmiResult');
  if (bmiResult) {
    // BMI ranges
    const bmiValue = parseFloat(bmi);
    if (bmiValue < 18.5) {
      bmiResult.value = 'Underweight';
    } else if (bmiValue >= 18.5 && bmiValue < 24.9) {
      bmiResult.value = 'Normal weight';
    } else if (bmiValue >= 25 && bmiValue < 29.9) {
      bmiResult.value = 'Overweight';
    } else {
      bmiResult.value = 'Obesity';
    }
  }
}

async function handleSaveSettings(e: SubmitEvent) {
  e.preventDefault();

  const bodyWeight = getInputById('bodyWeight').value;
  const height = getInputById('height').value;
  const bmi = getInputById('bmi').value;
  const bmiResult = getInputById('bmiResult');
  const timezone = getInputById('timezone').value;
  const autoLoadSuggestionsCheckbox = document.getElementById('autoLoadSuggestions') as HTMLInputElement;

  const metricsData = {
    bodyWeight: bodyWeight ? parseFloat(bodyWeight) : null,
    height: height ? parseFloat(height) : null,
    bmi: bmi ? parseFloat(bmi) : null,
    bmiResult: bmiResult?.value || null,
    timezone: timezone || null,
    autoLoadSuggestions: autoLoadSuggestionsCheckbox?.checked ?? true,
  };

  showLoading();
  try {
    const allDocs = await AppwriteDB.getUserSettings();
    const globalDoc = allDocs.find((d: any) => !d.goalName);

    if (globalDoc) {
      await AppwriteDB.updateUserSettings(globalDoc.$id, metricsData);
    } else {
      await AppwriteDB.saveUserSettings(metricsData);
    }
  } catch (error) {
    hideLoading();
    console.error('Saving error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Saving failed: ' + error.message, 'error');
    }
    return;
  }
  hideLoading();

  appState.userTimezone = timezone;
  // Only a changed preference overrides a panel the user dismissed or loaded
  if (autoLoadSuggestions !== metricsData.autoLoadSuggestions) {
    autoLoadSuggestions = metricsData.autoLoadSuggestions;
    initializeSuggestionsPanel();
  }
  await showHome();
}

function isValidBaseMealPeriod(value: string): value is MealPeriod {
  return BASE_MEAL_PERIODS.includes(value as MealPeriod);
}

async function handleSaveWorkoutTime(e: SubmitEvent) {
  e.preventDefault();

  const before = (document.getElementById('workoutBefore') as HTMLSelectElement).value as MealPeriod | '';
  const after = (document.getElementById('workoutAfter') as HTMLSelectElement).value as MealPeriod | '';

  if (before && !isValidBaseMealPeriod(before)) {
    swal('Oops', 'Before period is not valid.', 'warning');
    return;
  }

  if (after && !isValidBaseMealPeriod(after)) {
    swal('Oops', 'After period is not valid.', 'warning');
    return;
  }

  if (before && after && before === after) {
    swal('Oops', 'Before and after periods must be different.', 'warning');
    return;
  }

  if (before && after) {
    const beforeIndex = BASE_MEAL_PERIODS.indexOf(before);
    const afterIndex = BASE_MEAL_PERIODS.indexOf(after);
    if (afterIndex >= beforeIndex) {
      swal('Oops', 'After period must come before Before period.', 'warning');
      return;
    }
  }

  const value: PreWorkoutTime = {};
  if (before) value.before = before;
  if (after) value.after = after;

  const previousPreWorkoutTime = appState.preWorkoutTime;
  appState.preWorkoutTime = value;

  try {
    const payload = Object.keys(value).length > 0
      ? { preWorkoutTime: JSON.stringify(value) }
      : { preWorkoutTime: '' };

    const allDocs = await AppwriteDB.getUserSettings();
    const globalDoc = allDocs.find((d: any) => !d.goalName);

    if (globalDoc) {
      await AppwriteDB.updateUserSettings(globalDoc.$id, payload);
    } else {
      await AppwriteDB.saveUserSettings(payload);
    }
  } catch (error) {
    appState.preWorkoutTime = previousPreWorkoutTime;
    console.error('Saving workout time error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Saving failed: ' + error.message, 'error');
    }
  }
}

function handleAICheckboxChange(e: Event) {
  const checkbox = e.target as HTMLInputElement;

  if (checkbox.checked) {
    // If a food is already selected, load its AI nutrition info
    if (selectedFood) {
      loadAINutritionInfo(selectedFood.name);
    }
  } else {
    // Hide the AI nutrition card
    hideAINutritionCard();
  }
}

async function handleLogout() {
  showLoading();

  try {
    // Reloading would cut off writes still in flight
    await writeQueue;
    await AppwriteAuth.logout();
    // A fresh page is the only sure way to leave nothing of this user in memory or on screen
    window.location.reload();
  } catch (error) {
    hideLoading();
    if (error instanceof Error) {
      swal('Oh no!', 'Logout failed: ' + error.message, 'error');
    }
  }
}

async function handleExportData() {
  showLoading();

  try {
    await writeQueue;
    const data = await collectAccountData();
    downloadFile(
      `food-tracker-data_${formatDateForInput(new Date())}.json`,
      JSON.stringify(data, null, 2),
      'application/json'
    );
  } catch (error) {
    console.error('Export data error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to export your data: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

async function handleDeleteAccount() {
  if (!currentUser) return;

  // Typing the email keeps a stray click from erasing everything
  const typed = await swal({
    title: 'Delete your account?',
    text: `All your records will be erased for good. Type ${currentUser.email} to confirm.`,
    icon: 'warning',
    content: { element: 'input', attributes: { type: 'email', placeholder: 'Your email' } },
    dangerMode: true,
    buttons: ['Cancel', 'Delete my account'],
  });
  // null means cancelled; with an input, confirming it empty gives ''
  if (typed === null) return;
  if (String(typed).trim().toLowerCase() !== currentUser.email.toLowerCase()) {
    swal('Not deleted', 'The email did not match.', 'info');
    return;
  }

  showLoading();

  try {
    // A write still in flight would recreate data after it was erased
    await writeQueue;
    await deleteAccount();
    hideLoading();
    await swal('Account closed', 'Your records were erased. Your name and email will be removed within 15 days.', 'success');
    window.location.reload();
  } catch (error) {
    hideLoading();
    console.error('Delete account error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Account deletion failed: ' + error.message, 'error');
    }
  }
}

// The session may have expired, or another tab logged out or switched accounts
async function reloadIfSessionChanged() {
  if (document.visibilityState !== 'visible' || !currentUser) return;
  if (await AppwriteAuth.hasSessionChanged(currentUser.$id)) {
    window.location.reload();
  }
}

function isSettingsOpen(): boolean {
  return !getDivById('settings-content').classList.contains('hidden');
}

function setView(view: 'home' | 'settings') {
  getDivById('app-content').classList.toggle('hidden', view !== 'home');
  getDivById('settings-content').classList.toggle('hidden', view !== 'settings');
  for (const name of ['home', 'settings']) {
    for (const id of [`${name}Btn`, `${name}BtnMobile`]) {
      const button = getButtonById(id);
      if (name === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }
}

// Reloads the day, so that changed goals, metrics and preferences show
async function showHome() {
  setView('home');

  const { date, dateTime } = getCurrentDate(appState.userTimezone);
  // Another timezone can mean another today: follow it if today was on screen
  const wasViewingToday = isViewingToday();
  appState.todayDateString = date;

  // A reload before pending writes land would drop their entries from the screen
  await writeQueue;
  await selectDate(wasViewingToday ? dateTime : selectedDate);
}

async function showSettings() {
  if (isSettingsOpen()) return;

  showLoading();

  try {
    const allDocs = await AppwriteDB.getUserSettings();
    const globalSettings = allDocs.find((d: any) => !d.goalName);

    if (globalSettings) {
      getInputById('bodyWeight').value = globalSettings.bodyWeight ?? '';
      getInputById('height').value = globalSettings.height ?? '';
      getInputById('bmi').value = globalSettings.bmi ?? '';
      getInputById('bmiResult').value = globalSettings.bmiResult ?? '';
      (document.getElementById('timezone') as HTMLSelectElement).value = globalSettings.timezone ?? '';
      const autoLoadSuggestionsCheckbox = document.getElementById('autoLoadSuggestions') as HTMLInputElement;
      if (autoLoadSuggestionsCheckbox) {
        autoLoadSuggestionsCheckbox.checked = globalSettings.autoLoadSuggestions ?? true;
      }
      const workoutTime = parsePreWorkoutTime(globalSettings?.preWorkoutTime);
      (document.getElementById('workoutBefore') as HTMLSelectElement).value = workoutTime.before ?? '';
      (document.getElementById('workoutAfter') as HTMLSelectElement).value = workoutTime.after ?? '';
    } else {
      getInputById('bodyWeight').value = '';
      getInputById('height').value = '';
      getInputById('bmi').value = '';
      getInputById('bmiResult').value = '';
      (document.getElementById('timezone') as HTMLSelectElement).value = '';
      const autoLoadSuggestionsCheckbox = document.getElementById('autoLoadSuggestions') as HTMLInputElement;
      if (autoLoadSuggestionsCheckbox) {
        autoLoadSuggestionsCheckbox.checked = true;
      }
      (document.getElementById('workoutBefore') as HTMLSelectElement).value = '';
      (document.getElementById('workoutAfter') as HTMLSelectElement).value = '';
    }

    const goals: UserSettings[] = allDocs
      .filter((d: any) => !!d.goalName)
      .map((d: any) => ({
        id: d.$id,
        goalName: d.goalName,
        isActive: d.isActive,
        caloriesGoal: d.caloriesGoal,
        proteinGoal: d.proteinGoal,
        fatGoal: d.fatGoal,
        carboGoal: d.carboGoal,
        fiberGoal: d.fiberGoal,
      }));
    renderGoalsList(goals);

    await loadRegularItems();
    renderRegularItemsList();
    await loadSharedLinks();

    // Hide goal form if open
    const goalFormContainer = document.getElementById('goalFormContainer');
    if (goalFormContainer) goalFormContainer.classList.add('hidden');

    setView('settings');


    hideLoading();
  } catch (error) {
    hideLoading();
    console.error('Fetching settings failed:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Fetching settings failed: ' + error.message, 'error');
    }
  }
}

async function handleMobileHomeClick() {
  closeMobileMenu();
  await showHome();
}

async function handleMobileSettingsClick() {
  closeMobileMenu();
  await showSettings();
}

// The calendar is on the home view
async function handleCalendarClick() {
  closeMobileMenu();
  if (isSettingsOpen()) await showHome();
  scrollToCalendarView();
}

// Resolves once the user has accepted. Declining means leaving: log out or delete the account.
function askForConsent(): Promise<void> {
  const modal = getDivById('consent-modal');
  const form = document.getElementById('consentForm') as HTMLFormElement;
  const link = (id: string, action: () => void) => {
    document.getElementById(id)!.onclick = (e) => {
      e.preventDefault();
      action();
    };
  };
  link('consentLogout', handleLogout);
  link('consentExport', handleExportData);
  link('consentDelete', handleDeleteAccount);

  hideLoading();
  modal.classList.remove('hidden');

  return new Promise(resolve => {
    // The checkboxes are required, so a submit means both are ticked
    form.onsubmit = async (e) => {
      e.preventDefault();
      showLoading();
      try {
        currentUser = await recordConsent(currentUser);
        modal.classList.add('hidden');
        resolve();
      } catch (error) {
        hideLoading();
        console.error('Record consent error:', error);
        if (error instanceof Error) {
          swal('Oh no!', 'Saving your consent failed: ' + error.message, 'error');
        }
      }
    };
  });
}

async function showMainApp() {
  hideAuthForms();
  if (currentUser && !hasConsented(currentUser)) {
    await askForConsent();
  }
  getDivById('user-info').classList.remove('hidden');
  getDivById('app-content').classList.remove('hidden');

  if (currentUser) {
    getDivById('userName').textContent = `Welcome, ${currentUser.name}!`;
    getDivById('userNameMobile').textContent = `Welcome, ${currentUser.name}!`;
    showVerificationNotice(currentUser.emailVerification);
  }

  updateCurrentDate();
  initializeExportDates(appState.todayDateString);
}

function clearEditing() {
  getInputById('foodSearchInput').value = '';
  getInputById('gramAmount').value = '100';
  getInputById('periodGroup').value = '';
  setRegularCheckboxMode(false);
  showFoodPreview(false);
  hideAINutritionCard();
  hideAlternativesContainer();
  getDivById('add-foot-title').innerHTML = 'Add Food Entry';
  getButtonById('add-food-btn').innerHTML = 'Add Food';
  getButtonById('cancel-food-btn').style.display = 'none';

  // Clear edit-specific hidden inputs
  getInputById('foodIdToUpdate').value = '';
  getInputById('foodTimeToUpdate').value = '';
  getInputById('foodCaloriesToUpdate').value = '';

  selectedFood = null;
}

// ---- Smart Suggestions ----

// Fetch entries from the last 2 days and filter by time window
async function loadSmartSuggestions() {
  if (!currentUser) return;

  // Don't load if user has dismissed the panel
  if (isSuggestionsDismissed) return;

  const suggestionsSection = getDivById('suggestionsSection');
  const suggestionsList = getDivById('suggestionsList');
  const suggestionsEmpty = getDivById('suggestionsEmpty');
  const loadBtn = getButtonById('loadSuggestionsBtn');
  
  // Show the suggestions section, hide the load button
  suggestionsSection.classList.remove('hidden');
  loadBtn.classList.add('hidden');
  
  suggestionsList.innerHTML = '';
  suggestionsEmpty.classList.remove('show');

  try {
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const windowStart = currentMinutes - 120;
    const windowEnd = currentMinutes + 120;

    // Build start/end dates for the last 2 days (excluding today)
    const endDate = new Date(now);
    endDate.setDate(now.getDate() - 1);
    const startDate = new Date(now);
    startDate.setDate(now.getDate() - 2);

    const entries = await AppwriteDB.getFoodEntriesForDateRange(startDate, endDate);

    if (!entries || entries.length === 0) {
      suggestionsEmpty.classList.add('show');
      return;
    }

    // Filter by time window and deduplicate by food name (keep most recent)
    const seen = new Map<string, any>();
    entries.forEach((entry: any) => {
      if (!entry.time) return;
      const entryMinutes = timeToMinutes(entry.time);
      const inWindow = entryMinutes >= windowStart && entryMinutes <= windowEnd;
      if (!inWindow) return;
      if (dismissedSuggestions.has(entry.$id)) return;

      const existing = seen.get(entry.name);
      if (!existing || entry.$createdAt > existing.$createdAt) {
        seen.set(entry.name, entry);
      }
    });

    const suggestions = Array.from(seen.values());

    if (suggestions.length === 0) {
      suggestionsEmpty.classList.add('show');
      return;
    }

    suggestions.forEach((entry: any) => {
      const card = renderSuggestionCard(entry);
      suggestionsList.appendChild(card);
    });
  } catch (error) {
    console.error('Load smart suggestions error:', error);
    suggestionsEmpty.classList.add('show');
  }
}

// Render a single suggestion card
function renderSuggestionCard(entry: any): HTMLElement {
  const card = document.createElement('div');
  card.className = 'suggestion-card';
  card.setAttribute('data-suggestion-id', entry.$id);

  // Look up food category from the local database
  let category = '';
  try {
    const foodItem = getFoodItemByName(entry.name);
    category = foodItem.info.category;
  } catch {
    category = '';
  }

  const categoryBadge = category ? `<span class="suggestion-category">${category}</span>` : '';

  card.innerHTML = `
    <div class="suggestion-main">
      ${categoryBadge}
      <div class="suggestion-name">${escapeHtml(entry.name)}</div>
      <div class="suggestion-meta">${escapeHtml(entry.grams)}g • ${escapeHtml(entry.calories)} cal • ${escapeHtml(entry.time)}</div>
    </div>
    <div class="suggestion-actions">
      <button class="btn-suggestion-select" data-food-name="${escapeHtml(entry.name)}" data-food-grams="${escapeHtml(entry.grams)}">Select</button>
      <button class="btn-suggestion-dismiss" data-suggestion-id="${escapeHtml(entry.$id)}">Dismiss</button>
    </div>
  `;

  // Select button: fill form and scroll to it
  const selectBtn = card.querySelector('.btn-suggestion-select') as HTMLButtonElement;
  selectBtn.addEventListener('click', () => {
    const foodName = selectBtn.getAttribute('data-food-name');
    const foodGrams = selectBtn.getAttribute('data-food-grams');
    if (!foodName) return;
    try {
      const foodItem = getFoodItemByName(foodName);
      selectFood(foodItem);
      if (foodGrams) {
        getInputById('gramAmount').value = foodGrams;
        previewCalories(foodItem);
      }
      // Scroll to form
      const addFoodSection = document.querySelector('.add-food-section') as HTMLElement;
      if (addFoodSection) {
        addFoodSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) {
      console.error('Suggestion select error:', e);
    }
  });

  // Dismiss button: remove card and track dismissal
  const dismissBtn = card.querySelector('.btn-suggestion-dismiss') as HTMLButtonElement;
  dismissBtn.addEventListener('click', () => {
    const suggestionId = dismissBtn.getAttribute('data-suggestion-id');
    if (suggestionId) {
      dismissedSuggestions.add(suggestionId);
    }
    card.remove();
    // If no cards left, show empty state
    const suggestionsList = getDivById('suggestionsList');
    if (suggestionsList.children.length === 0) {
      getDivById('suggestionsEmpty').classList.add('show');
    }
  });

  return card;
}

// Dismiss entire suggestions panel
function dismissSuggestionsPanel() {
  isSuggestionsDismissed = true;
  const suggestionsSection = getDivById('suggestionsSection');
  const loadBtn = getButtonById('loadSuggestionsBtn');
  
  // Hide the entire section, show the load button
  suggestionsSection.classList.add('hidden');
  loadBtn.classList.remove('hidden');
}

// Load suggestions when user clicks the button
async function handleLoadSuggestions() {
  isSuggestionsDismissed = false;
  await loadSmartSuggestions();
}

// ---- End Smart Suggestions ----

const getFoodData = (grams: number, foodData: FoodItem): FoodItem => {
  const multiplier = grams / 100; // Database values are per 100g
  return {
    ...foodData,
    info: {
      calories: Math.round(foodData.info.calories * multiplier),
      protein: Math.round(foodData.info.protein * multiplier * 10) / 10,
      fat: Math.round(foodData.info.fat * multiplier * 10) / 10,
      carbs: Math.round(foodData.info.carbs * multiplier * 10) / 10,
      fiber: Math.round(foodData.info.fiber * multiplier * 10) / 10,
      category: foodData.info.category,
      alkaline: foodData.info.alkaline,
      bestFor: foodData.info.bestFor
    }
  };
}

const getFoodItemByName = (foodName: string): FoodItem => {
  const foodDataSearch: FoodItem[] = foodDatabase.filter(f => f.name === foodName);
  if (foodDataSearch.length === 0) {
    throw new Error(`Food not found for name ${foodName}`);
  }
  return foodDataSearch[0];
}

function findAlternatives(
  current: FoodItem,
  currentQuantityGrams: number,
  allFoods: FoodItem[]
): AlternativeResult[] {
  if (currentQuantityGrams <= 0) return [];

  const ratio = currentQuantityGrams / 100;
  const target = {
    calories: current.info.calories * ratio,
    protein:  current.info.protein  * ratio,
    carbs:    current.info.carbs    * ratio,
    fat:      current.info.fat      * ratio,
  };

  const sameBestFor = (a: string[], b: string[]) =>
    [...a].sort().join(',') === [...b].sort().join(',');

  // Consider different macros based in the food category
  let filtered = allFoods
    .filter(f =>
      f.name !== current.name &&
      f.info.category === current.info.category &&
      sameBestFor(f.info.bestFor, current.info.bestFor)
    );

  const alternativeResultList: AlternativeResult[] = [];

  // Consider calories and fat
  if (current.info.category === 'fats' || current.info.category === 'dairy') {
    alternativeResultList.push(...filtered
      .flatMap(candidate => {
        const p = candidate.info;

        const maxGrams = Math.min(
          p.calories > 0 ? (target.calories / p.calories) * 100 : Infinity,
          p.fat      > 0 ? (target.fat      / p.fat)      * 100 : Infinity,
        );

        return maxGrams > 0 ? [{
          food: candidate, 
          quantityGrams: Math.floor(maxGrams),
          
        }] : [];
      }));
  }
  // Consider calories and proteins
  else if (current.info.category === 'proteins') {
    alternativeResultList.push(...filtered
      .flatMap(candidate => {
        const p = candidate.info;

        const maxGrams = Math.min(
          p.calories > 0 ? (target.calories / p.calories) * 100 : Infinity,
          p.protein  > 0 ? (target.protein  / p.protein)  * 100 : Infinity,
        );

        return maxGrams > 0 ? [{
          food: candidate,
          quantityGrams: Math.floor(maxGrams)
        }] : [];
      }));
  }
  // Consider calories and carbs
  else if (current.info.category === 'carbs' || current.info.category === 'fruits' || current.info.category === 'low carb') {
    alternativeResultList.push(...filtered
      .flatMap(candidate => {
        const p = candidate.info;

        const maxGrams = Math.min(
          p.calories > 0 ? (target.calories / p.calories) * 100 : Infinity,
          p.carbs    > 0 ? (target.carbs    / p.carbs)    * 100 : Infinity,
        );

        return maxGrams > 0 ? [{
          ...candidate,
          food: candidate,
          quantityGrams: Math.floor(maxGrams)
        }] : [];
      }));
  }
  // Consider only calories
  else if (current.info.category === 'leaves') {
    alternativeResultList.push(...filtered
      .flatMap(candidate => {
        const p = candidate.info;

        const maxGrams = Math.min(
          p.calories > 0 ? (target.calories / p.calories) * 100 : Infinity,
        );

        return maxGrams > 0 ? [{
          food: candidate,
          quantityGrams: Math.floor(maxGrams)
        }] : [];
      }));
  }

  return alternativeResultList
    .filter(f => f.quantityGrams > 0)
    .sort((a, b) => a.food.name.localeCompare(b.food.name));
}

function showAlternativesContainer() {
  const container = document.getElementById('alternatives-container');
  if (container) {
    container.classList.remove('display-none');
    container.classList.add('display-block');
  }
}

function hideAlternativesContainer() {
  const container = document.getElementById('alternatives-container');
  if (container) {
    container.classList.add('display-none');
    container.classList.remove('display-block');
  }
  const list = document.getElementById('alternatives-list');
  if (list) {
    list.innerHTML = '';
  }
}

function updateAlternativesDisplay() {
  const checkbox = document.getElementById('enableAlternatives') as HTMLInputElement;
  if (!checkbox || !checkbox.checked) return;

  const list = document.getElementById('alternatives-list');
  if (!list) return;

  if (!selectedFood) {
    list.innerHTML = '';
    return;
  }

  // Adding or clearing a food hides the panel while its toggle stays on
  showAlternativesContainer();

  const gramsInput = getInputById('gramAmount');
  const grams = parseFloat(gramsInput.value);

  if (isNaN(grams) || grams <= 0) {
    list.innerHTML = '';
    return;
  }

  const alternatives = findAlternatives(selectedFood, grams, foodDatabase);
  currentAlternatives = alternatives;

  if (alternatives.length === 0) {
    list.innerHTML = '<div class="no-alternatives">No equivalent alternatives found</div>';
  } else {
    list.innerHTML = alternatives.map((alt, index) => `
      <div class="alternative-item" data-index="${index}" tabindex="0" title="Click to select this food">
        <span class="alternative-name">${escapeHtml(alt.food.name)}</span>
        <span class="alternative-quantity">${alt.quantityGrams}g</span>
      </div>
    `).join('');

    list.querySelectorAll<HTMLElement>('.alternative-item').forEach(item => {
      item.addEventListener('click', () => {
        const index = parseInt(item.dataset.index ?? '-1', 10);
        if (index >= 0 && currentAlternatives[index]) {
          selectAlternative(currentAlternatives[index].food, currentAlternatives[index].quantityGrams);
        }
      });
      item.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          item.click();
        }
      });
    });
  }
}

function handleAlternativesCheckboxChange(e: Event) {
  const checkbox = e.target as HTMLInputElement;
  if (checkbox.checked) {
    showAlternativesContainer();
    updateAlternativesDisplay();
  } else {
    hideAlternativesContainer();
  }
}

const previewCalories = (foodSelected?: FoodItem) => {
  const foodToPreview = foodSelected ?? selectedFood;
  const gramAmount = getInputById('gramAmount');
  
  if (!foodToPreview) {
    showFoodPreview(false);
    return;
  }

  let grams = 100;
  if (gramAmount && gramAmount.value && parseFloat(gramAmount.value) > 0) {
    grams = parseFloat(gramAmount.value);
  }

  const foodData: FoodItem = getFoodItemByName(foodToPreview.name);
  const proportion = getFoodData(grams, foodData);

  getDivById('calorieValuePreview').textContent = proportion.info.calories.toString();
  getDivById('proteinValuePreview').textContent = (Math.round(proportion.info.protein * 10) / 10).toString ();
  getDivById('fatValuePreview').textContent = (Math.round(proportion.info.fat * 10) / 10).toString ();
  getDivById('carboValuePreview').textContent = (Math.round(proportion.info.carbs * 10) / 10).toString ();
  getDivById('fiberValuePreview').textContent = (Math.round(proportion.info.fiber * 10) / 10).toString ();
  showFoodPreview(true);
  updateAlternativesDisplay();
}

const setCurrentMealPeriod = () => {
  const currTime: CurrentDateResult = getCurrentDate(appState.userTimezone);
  getInputById('periodGroup').value = getMealPeriod(currTime.timeString);
}

// ---- Goal management ----

function renderGoalsList(goals: UserSettings[]) {
  const container = document.getElementById('goalsContainer');
  if (!container) return;

  if (goals.length === 0) {
    container.innerHTML = '<div class="no-goals-msg">No goals yet. Create one below.</div>';
    return;
  }

  container.innerHTML = goals.map(goal => `
    <div class="goal-card ${goal.isActive ? 'goal-card-active' : ''}">
      <div class="goal-card-header">
        <div class="goal-name">${escapeHtml(goal.goalName)}</div>
        ${goal.isActive ? '<span class="goal-active-badge">&#10003; Active</span>' : ''}
      </div>
      <div class="goal-summary">
        ${goal.caloriesGoal ? `<span>${escapeHtml(goal.caloriesGoal)} cal</span>` : ''}
        ${goal.proteinGoal ? `<span>${escapeHtml(goal.proteinGoal)}g protein</span>` : ''}
        ${goal.fatGoal ? `<span>${escapeHtml(goal.fatGoal)}g fat</span>` : ''}
        ${goal.carboGoal ? `<span>${escapeHtml(goal.carboGoal)}g carbs</span>` : ''}
        ${goal.fiberGoal ? `<span>${escapeHtml(goal.fiberGoal)}g fiber</span>` : ''}
      </div>
      <div class="goal-actions">
        <button class="btn goal-edit-btn" data-goal-id="${escapeHtml(goal.id)}">Edit</button>
        <button class="btn goal-delete-btn" data-goal-id="${escapeHtml(goal.id)}">Delete</button>
        ${!goal.isActive ? `<button class="btn goal-select-btn" data-goal-id="${escapeHtml(goal.id)}">Select</button>` : ''}
      </div>
    </div>
  `).join('');

  document.querySelectorAll('.goal-edit-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const goalId = (e.currentTarget as HTMLElement).getAttribute('data-goal-id');
      const goal = goals.find(g => g.id === goalId);
      if (goal) handleEditGoal(goal);
    });
  });

  document.querySelectorAll('.goal-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const goalId = (e.currentTarget as HTMLElement).getAttribute('data-goal-id');
      if (goalId) handleDeleteGoal(goalId);
    });
  });

  document.querySelectorAll('.goal-select-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const goalId = (e.currentTarget as HTMLElement).getAttribute('data-goal-id');
      if (goalId) handleSelectGoal(goalId, goals);
    });
  });
}

function renderRegularItemsList() {
  const container = document.getElementById('regularItemsContainer');
  if (!container) return;

  const items = appState.regularItems;

  if (items.length === 0) {
    container.innerHTML = '<div class="no-goals-msg">No regular items yet. Check "Repeat daily" when adding a food.</div>';
    return;
  }

  container.innerHTML = items.map(item => `
    <div class="goal-card">
      <div class="goal-card-header">
        <div class="goal-name">${escapeHtml(item.name)}</div>
        <span class="goal-active-badge">${getMealLabel(item.periodGroup as MealPeriod)}</span>
      </div>
      <div class="goal-summary">
        <span>${escapeHtml(item.grams)}g</span>
      </div>
      <div class="goal-actions">
        <button class="btn goal-delete-btn regular-item-delete-btn" data-regular-id="${escapeHtml(item.id)}">Delete</button>
      </div>
    </div>
  `).join('');

  document.querySelectorAll('.regular-item-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const regularId = (e.currentTarget as HTMLElement).getAttribute('data-regular-id');
      if (regularId) handleDeleteRegularItem(regularId);
    });
  });
}

async function handleDeleteRegularItem(id: string) {
  const item = appState.regularItems.find(r => r.id === id);
  if (!item) return;

  const willDelete = await swal({
    title: "Are you sure?",
    text: `Remove "${item.name}" from your regular items? It will stop appearing every day.`,
    icon: 'warning',
    dangerMode: true,
    closeOnEsc: true,
    buttons: ["No, keep it", "Yes, remove it!"],
  });

  if (!willDelete) return;

  try {
    await AppwriteDB.deleteRegularItem(id);
    appState.regularItems = appState.regularItems.filter(r => r.id !== id);
    renderRegularItemsList();
    renderFoodEntries(currentFoodEntries);
  } catch (error) {
    console.error('Delete regular item error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to delete regular item: ' + error.message, 'error');
    }
  }
}

function handleAddGoal() {
  const container = document.getElementById('goalFormContainer');
  if (!container) return;
  container.classList.remove('hidden');

  getInputById('goalNameInput').value = '';
  getInputById('goalCaloriesInput').value = '';
  getInputById('goalProteinInput').value = '';
  getInputById('goalFatInput').value = '';
  getInputById('goalCarboInput').value = '';
  getInputById('goalFiberInput').value = '';
  getInputById('editingGoalId').value = '';
}

function handleEditGoal(goal: UserSettings) {
  const container = document.getElementById('goalFormContainer');
  if (!container) return;
  container.classList.remove('hidden');

  getInputById('goalNameInput').value = goal.goalName ?? '';
  getInputById('goalCaloriesInput').value = goal.caloriesGoal?.toString() ?? '';
  getInputById('goalProteinInput').value = goal.proteinGoal?.toString() ?? '';
  getInputById('goalFatInput').value = goal.fatGoal?.toString() ?? '';
  getInputById('goalCarboInput').value = goal.carboGoal?.toString() ?? '';
  getInputById('goalFiberInput').value = goal.fiberGoal?.toString() ?? '';
  getInputById('editingGoalId').value = goal.id ?? '';
}

async function handleSaveGoal(e: SubmitEvent) {
  e.preventDefault();
  showLoading();

  try {
    const goalName = getInputById('goalNameInput').value.trim();
    const caloriesGoal = getInputById('goalCaloriesInput').value;
    const proteinGoal = getInputById('goalProteinInput').value;
    const fatGoal = getInputById('goalFatInput').value;
    const carboGoal = getInputById('goalCarboInput').value;
    const fiberGoal = getInputById('goalFiberInput').value;
    const editingGoalId = getInputById('editingGoalId').value;

    const goalData: UserSettings = {
      goalName,
      caloriesGoal: caloriesGoal ? parseInt(caloriesGoal) : null,
      proteinGoal: proteinGoal ? parseInt(proteinGoal) : null,
      fatGoal: fatGoal ? parseInt(fatGoal) : null,
      carboGoal: carboGoal ? parseInt(carboGoal) : null,
      fiberGoal: fiberGoal ? parseInt(fiberGoal) : null,
    };

    if (editingGoalId) {
      await AppwriteDB.updateUserGoal(editingGoalId, goalData);
    } else {
      await AppwriteDB.saveUserGoal(goalData);
    }

    const allDocs = await AppwriteDB.getUserSettings();
    const goals: UserSettings[] = allDocs
      .filter((d: any) => !!d.goalName)
      .map((d: any) => ({
        id: d.$id,
        goalName: d.goalName,
        isActive: d.isActive,
        caloriesGoal: d.caloriesGoal,
        proteinGoal: d.proteinGoal,
        fatGoal: d.fatGoal,
        carboGoal: d.carboGoal,
        fiberGoal: d.fiberGoal,
      }));
    renderGoalsList(goals);

    const container = document.getElementById('goalFormContainer');
    if (container) container.classList.add('hidden');

    hideLoading();
  } catch (error) {
    hideLoading();
    console.error('Save goal error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Saving goal failed: ' + error.message, 'error');
    }
  }
}

async function handleDeleteGoal(id: string) {
  const willDelete = await swal({
    title: 'Delete Goal?',
    text: 'Are you sure you want to delete this goal?',
    icon: 'warning',
    dangerMode: true,
    buttons: ['Cancel', 'Delete'],
  });

  if (!willDelete) return;

  showLoading();
  try {
    await AppwriteDB.deleteUserGoal(id);

    const allDocs = await AppwriteDB.getUserSettings();
    const goals: UserSettings[] = allDocs
      .filter((d: any) => !!d.goalName)
      .map((d: any) => ({
        id: d.$id,
        goalName: d.goalName,
        isActive: d.isActive,
        caloriesGoal: d.caloriesGoal,
        proteinGoal: d.proteinGoal,
        fatGoal: d.fatGoal,
        carboGoal: d.carboGoal,
        fiberGoal: d.fiberGoal,
      }));
    renderGoalsList(goals);
    hideLoading();
  } catch (error) {
    hideLoading();
    console.error('Delete goal error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Deleting goal failed: ' + error.message, 'error');
    }
  }
}

async function handleSelectGoal(goalId: string, allGoals: UserSettings[]) {
  showLoading();
  try {
    await AppwriteDB.setActiveGoal(goalId, allGoals);

    const allDocs = await AppwriteDB.getUserSettings();
    const goals: UserSettings[] = allDocs
      .filter((d: any) => !!d.goalName)
      .map((d: any) => ({
        id: d.$id,
        goalName: d.goalName,
        isActive: d.isActive,
        caloriesGoal: d.caloriesGoal,
        proteinGoal: d.proteinGoal,
        fatGoal: d.fatGoal,
        carboGoal: d.carboGoal,
        fiberGoal: d.fiberGoal,
      }));
    renderGoalsList(goals);
    hideLoading();
  } catch (error) {
    hideLoading();
    console.error('Select goal error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Selecting goal failed: ' + error.message, 'error');
    }
  }
}

// ---- End goal management ----

const setupEventListeners = () => {
  getInputById('foodSearchInput').addEventListener('change', (e: Event) => {
    const target = e.target as HTMLInputElement;
    if (target.value === ''){
      showFoodPreview(false);
      hideAINutritionCard();
    }
  });

  getInputById('gramAmount').addEventListener('change', () => {
    previewCalories();
  });

  getInputById('gramAmount').addEventListener('input', () => {
    updateAlternativesDisplay();
  });

  getButtonById('add-food-btn').addEventListener('click', () => {
    if (getButtonById('add-food-btn').innerHTML === 'Add Food') {
      addFood();
    } else {
      updateFood();
    }
  });
  
  getButtonById('next-month-btn').addEventListener('click', () => {
    nextMonth();
  });
  
  getButtonById('previous-month-btn').addEventListener('click', () => {
    previousMonth();
  });

  getButtonById('cancel-food-btn').addEventListener('click', () => {
    clearEditing();
  });

  // Auth forms
  document.getElementById('loginForm')?.addEventListener('submit', handleLogin);
  
  setupPasswordAndVerification();
  setupShowPassword();

  document.querySelectorAll('.macro-filter').forEach(button => button.addEventListener('click', handleMacroCardClick));
  getButtonById('clearMacroFilterBtn').addEventListener('click', () => setMacroFilter(null));

  // Desktop header buttons
  getButtonById('logoutBtn').addEventListener('click', handleLogout);
  getButtonById('homeBtn').addEventListener('click', showHome);
  getButtonById('settingsBtn').addEventListener('click', showSettings);
  getButtonById('calendarBtn').addEventListener('click', handleCalendarClick);
  
  // Mobile header buttons
  getButtonById('logoutBtnMobile').addEventListener('click', handleLogout);
  getButtonById('homeBtnMobile').addEventListener('click', handleMobileHomeClick);
  getButtonById('settingsBtnMobile').addEventListener('click', handleMobileSettingsClick);
  getButtonById('calendarBtnMobile').addEventListener('click', handleCalendarClick);
  
  // Mobile menu toggle
  document.getElementById('mobileMenuToggle')?.addEventListener('click', toggleMobileMenu);
  
  // Settings form
  document.getElementById('settingsForm')?.addEventListener('submit', handleSaveSettings);
  document.getElementById('workoutTimeForm')?.addEventListener('submit', handleSaveWorkoutTime);

  // BMI calculator - recalculate on input change
  getInputById('bodyWeight').addEventListener('change', () => {
    setupBMICalculator();
  });
  getInputById('height').addEventListener('change', () => {
    setupBMICalculator();
  });

  // Your data buttons
  getButtonById('exportDataBtn').addEventListener('click', handleExportData);
  getButtonById('deleteAccountBtn').addEventListener('click', handleDeleteAccount);

  // Goal management buttons
  document.getElementById('addGoalBtn')?.addEventListener('click', handleAddGoal);
  document.getElementById('cancelGoalBtn')?.addEventListener('click', () => {
    const container = document.getElementById('goalFormContainer');
    if (container) container.classList.add('hidden');
  });
  document.getElementById('goalForm')?.addEventListener('submit', handleSaveGoal);

  // AI nutrition checkbox
  document.getElementById('enableAINutrition')?.addEventListener('change', handleAICheckboxChange);

  // Alternatives checkbox
  document.getElementById('enableAlternatives')?.addEventListener('change', handleAlternativesCheckboxChange);

  // Suggestions panel buttons
  getButtonById('dismissSuggestionsBtn')?.addEventListener('click', dismissSuggestionsPanel);
  getButtonById('loadSuggestionsBtn')?.addEventListener('click', handleLoadSuggestions);

  // Share button event listeners
  getButtonById('shareBtn').addEventListener('click', handleShareClick);
  getButtonById('shareBtnMobile').addEventListener('click', handleShareClick);
  getButtonById('close-share-modal').addEventListener('click', closeShareModal);
  document.getElementById('copy-share-link')?.addEventListener('click', copyShareLink);

  // Export button event listener
  getButtonById('exportBtn').addEventListener('click', () => {
    handleExportMarkdown(
      currentUser,
      appState.todayDateString,
      getFoodItemByName,
      groupFoodEntriesByMeal
    );
  });

  // Exercise event listeners
  getButtonById('trackExerciseBtn').addEventListener('click', () => openExerciseModal());
  getButtonById('cancelExerciseBtn').addEventListener('click', closeExerciseModal);
  document.getElementById('exerciseForm')?.addEventListener('submit', handleSaveExercise);
  getInputById('exerciseDuration').addEventListener('input', enforceIntegerInput);
  getInputById('exerciseCalories').addEventListener('input', enforceIntegerInput);
  getDivById('exerciseModal').addEventListener('click', (e) => {
    if (e.target === getDivById('exerciseModal')) {
      closeExerciseModal();
    }
  });

  // Landing page CTA button event listeners
  document.getElementById('cta-login-btn')?.addEventListener('click', () => {
    showLoginForm();
  });

  // Header auth button event listeners
  document.getElementById('open-login-btn')?.addEventListener('click', () => {
    showLoginForm();
  });
  // Close auth modal
  document.getElementById('close-auth-modal')?.addEventListener('click', () => {
    closeAuthModal();
  });

  // Search functionality
  getInputById('foodSearchInput').addEventListener('input', function(e: Event) {
    const target = e.target as HTMLInputElement;
    const query = target.value.trim();
    
    if (query.length === 0) {
      hideSearchResults();
      return;
    }

    // Show loading
    getDivById('searchLoading').classList.add('show');
    
    // Clear previous timeout
    if (appState.searchTimeout) {
      clearTimeout(appState.searchTimeout);
    }
    
    // Debounce search
    appState.searchTimeout = setTimeout(() => {
      performSearch(query);
    }, 300);
  });

  // Keyboard navigation
  getInputById('foodSearchInput').addEventListener('keydown', function(e) {
    if (!getDivById('searchResults').classList.contains('show')) return;
      
    switch(e.key) {
      case 'ArrowDown':
        e.preventDefault();
        navigateResultsKeyboard(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        navigateResultsKeyboard(-1);
        break;
      case 'Enter':
        e.preventDefault();
        if (appState.currentHighlightIndex >= 0 && appState.searchResults[appState.currentHighlightIndex]) {
          selectFood(appState.searchResults[appState.currentHighlightIndex]);
        }
        break;
      case 'Escape':
        hideSearchResults();
        break;
    }
  });

  // Click outside to close search results
  document.addEventListener('click', function(e: Event) {
    const target = e.target as HTMLElement;
    if (!getDivById('searchResults').contains(target) && !getInputById('foodSearchInput').contains(target)) {
      hideSearchResults();
    }
  });

  // Click outside to close mobile menu
  document.addEventListener('click', function(e: Event) {
    const target = e.target as HTMLElement;
    const mobileMenu = document.getElementById('mobileMenu');
    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
    
    if (mobileMenu && mobileMenuToggle && 
        !mobileMenu.contains(target) && 
        !mobileMenuToggle.contains(target)) {
      closeMobileMenu();
    }
  });

  // Logo click to reload app
  document.getElementById('appLogo')?.addEventListener('click', handleReloadApp);
}

async function handleReloadApp() {
  if (!currentUser) return;
  
  try {
    showLoading();
    setView('home');
    await initTimezone();
    await selectDate(selectedDate);
  } catch (error) {
    console.error('Logo reload failed:', error);
  } finally {
    hideLoading();
  }
}

function performSearch(query: string) {
  const results: FoodItem[] = foodDatabase.filter(food => {
    const cleanName = getCleanName(food.name);
    const cleanNameEn = getCleanName(food.nameEn);
    const category = food.info.category.toLowerCase();
    return cleanName.includes(query.toLowerCase())
        || cleanNameEn.includes(query.toLowerCase())
        || category.includes(query.toLowerCase())
        || food.name.toLowerCase().includes(query.toLowerCase().trim())
  }).slice(0, 5); // Limit to 5 results

  appState.searchResults = results;
  displaySearchResults(results);
  getDivById('searchLoading').classList.remove('show');
}

function displaySearchResults(results: FoodItem[]) {
  if (results.length === 0) {
    getDivById('searchResults').innerHTML = '<div class="no-results">No foods found. Try a different search term.</div>';
  } else {
    getDivById('searchResults').innerHTML = results.map((food, index) => `
        <div class="search-result-item" data-index="${index}">
            <div class="food-info">
                <div class="food-name">${getIcon(food.info.category)} ${food.name}</div>
                <div class="food-details">${food.info.category} • 100 g</div>
            </div>
            <div class="food-calories">${food.info.calories} cal</div>
        </div>
    `).join('');

    getDivById('searchResults').querySelectorAll<HTMLElement>('.search-result-item').forEach(item => {
      item.addEventListener('click', () => selectFood(results[Number(item.dataset.index)]));
    });
  }
    
  getDivById('searchResults').classList.add('show');
  appState.currentHighlightIndex = -1;
}

// AI Nutrition Card Functions
function showAINutritionCard() {
  const card = getDivById('ai-nutrition-card');
  card.classList.remove('display-none');
  card.classList.add('display-block');
}

function hideAINutritionCard() {
  const card = getDivById('ai-nutrition-card');
  card.classList.add('display-none');
  card.classList.remove('display-block');
}

function showAILoading() {
  getDivById('ai-nutrition-loading').classList.remove('hidden');
  getDivById('ai-nutrition-error').classList.add('hidden');
  getDivById('ai-nutrition-content').classList.add('hidden');
}

function showAIError() {
  getDivById('ai-nutrition-loading').classList.add('hidden');
  getDivById('ai-nutrition-error').classList.remove('hidden');
  getDivById('ai-nutrition-content').classList.add('hidden');
}

function showAIContent(nutritionInfo: NutritionInfo) {
  getDivById('ai-nutrition-loading').classList.add('hidden');
  getDivById('ai-nutrition-error').classList.add('hidden');
  getDivById('ai-nutrition-content').classList.remove('hidden');

  // Populate daily intake context
  const dailyIntakeText = document.getElementById('ai-daily-intake-text');
  const dailyIntakeSection = document.getElementById('ai-daily-intake-section');
  if (dailyIntakeText && dailyIntakeSection && nutritionInfo.dailyIntake) {
    dailyIntakeText.textContent = nutritionInfo.dailyIntake;
    dailyIntakeSection.classList.remove('hidden');
  } else if (dailyIntakeSection) {
    dailyIntakeSection.classList.add('hidden');
  }

  // Populate fat loss info
  const fatLossDensity = document.getElementById('ai-fat-loss-density');
  const fatLossNotes = document.getElementById('ai-fat-loss-notes');
  const fatLossSection = document.getElementById('ai-fat-loss-section');
  if (fatLossSection && nutritionInfo.fatLoss) {
    if (fatLossDensity) {
      fatLossDensity.textContent = nutritionInfo.fatLoss.caloricDensity || 'N/A';
    }
    if (fatLossNotes) {
      fatLossNotes.textContent = nutritionInfo.fatLoss.notes || '';
    }
    fatLossSection.classList.remove('hidden');
  } else if (fatLossSection) {
    fatLossSection.classList.add('hidden');
  }

  // Populate muscle building info
  const muscleBuildingProtein = document.getElementById('ai-muscle-building-protein');
  const muscleBuildingNotes = document.getElementById('ai-muscle-building-notes');
  const muscleBuildingSection = document.getElementById('ai-muscle-building-section');
  if (muscleBuildingSection && nutritionInfo.muscleBuilding) {
    if (muscleBuildingProtein) {
      muscleBuildingProtein.textContent = nutritionInfo.muscleBuilding.proteinQuality || 'N/A';
    }
    if (muscleBuildingNotes) {
      muscleBuildingNotes.textContent = nutritionInfo.muscleBuilding.notes || '';
    }
    muscleBuildingSection.classList.remove('hidden');
  } else if (muscleBuildingSection) {
    muscleBuildingSection.classList.add('hidden');
  }

  // Populate vitamins
  const vitaminsList = document.getElementById('ai-vitamins-list');
  if (vitaminsList) {
    vitaminsList.innerHTML = nutritionInfo.vitamins.map(v => `<li>${escapeHtml(v)}</li>`).join('');
  }

  // Populate minerals
  const mineralsList = document.getElementById('ai-minerals-list');
  if (mineralsList) {
    mineralsList.innerHTML = nutritionInfo.minerals.map(m => `<li>${escapeHtml(m)}</li>`).join('');
  }

  // Populate benefits
  const benefitsList = document.getElementById('ai-benefits-list');
  if (benefitsList) {
    benefitsList.innerHTML = nutritionInfo.benefits.map(b => `<li>${escapeHtml(b)}</li>`).join('');
  }

  // Populate notes
  const notesText = document.getElementById('ai-notes-text');
  const notesSection = document.getElementById('ai-notes-section');
  if (notesText && notesSection && nutritionInfo.notes) {
    notesText.textContent = nutritionInfo.notes;
    notesSection.classList.remove('hidden');
  } else if (notesSection) {
    notesSection.classList.add('hidden');
  }
}

async function loadAINutritionInfo(foodName: string) {
  showAINutritionCard();
  showAILoading();

  try {
    const nutritionInfo = await getNutritionInfo(foodName);
    showAIContent(nutritionInfo);
  } catch (error) {
    console.error('Error loading AI nutrition info:', error);
    showAIError();
  }
}

function selectFood(food: FoodItem) {
  selectedFood = food;

  getInputById('foodSearchInput').value = food.name;
  hideSearchResults();
  getInputById('gramAmount').focus();
  // An entry being edited keeps its meal period when the food changes
  if (!getInputById('foodIdToUpdate').value) {
    setCurrentMealPeriod();
  }
  previewCalories(food);

  // Show cancel button so user can clear selection
  getButtonById('cancel-food-btn').style.display = 'inline-block';

  // Load AI nutrition info only if checkbox is checked
  const aiCheckbox = document.getElementById('enableAINutrition') as HTMLInputElement;
  if (aiCheckbox && aiCheckbox.checked) {
    loadAINutritionInfo(food.name);
  } else {
    hideAINutritionCard();
  }
}

function selectAlternative(food: FoodItem, grams: number) {
  selectFood(food);
  getInputById('gramAmount').value = grams.toString();
  previewCalories(food);
}

async function setFoodToEdit(foodId: string) {
  showLoading();

  try {
    // get food item
    const entries = await AppwriteDB.getFoodEntries(selectedDate);
    const foodToEdit = entries.filter(entry => entry.$id === foodId);
    if (foodToEdit.length === 0) {
      swal('Hey!', 'Unable to get food entry from server', 'error');
      return;
    }

    // set the selected food name and quantity
    const foodData: FoodItem = getFoodItemByName(foodToEdit[0].name);
    selectedFood = foodData;
    getInputById('foodSearchInput').value = foodToEdit[0].name;
    getInputById('gramAmount').value = foodToEdit[0].grams;
    previewCalories(foodData)

    getDivById('add-foot-title').innerHTML = 'Edit Food Entry';
    getButtonById('add-food-btn').innerHTML = 'Save Food';
    getButtonById('cancel-food-btn').style.display = 'inline-block';
    getInputById('foodIdToUpdate').value = foodId;
    getInputById('foodTimeToUpdate').value = foodToEdit[0].time;
    getInputById('foodCaloriesToUpdate').value = foodToEdit[0].calories;
    getInputById('periodGroup').value = foodToEdit[0].periodGroup ?? '';

    // Matching regular item: offer to update it too (unchecked by default)
    const editPeriod = foodToEdit[0].periodGroup || getMealPeriod(foodToEdit[0].time);
    setRegularCheckboxMode(hasRegularItem(foodToEdit[0].name, editPeriod));

    // Scroll to top
    const titleDiv = getDivById('add-foot-title') as HTMLElement;
    if (titleDiv) {
      titleDiv.scrollIntoView({ 
        behavior: 'smooth',
        block: 'start'
      });
    }

    hideLoading();
  } catch (error) {
    console.error('Set food to edit error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to load food entry: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

async function setFoodToCopy(foodId: string) {
  showLoading();

  try {
    // get food item
    const entries = await AppwriteDB.getFoodEntries(selectedDate);
    const foodToCopy = entries.filter(entry => entry.$id === foodId);
    if (foodToCopy.length === 0) {
      swal('Hey!', 'Unable to get food entry from server', 'error');
      return;
    }

    // set the selected food name and quantity (same as original)
    const foodData: FoodItem = getFoodItemByName(foodToCopy[0].name);
    selectedFood = foodData;
    getInputById('foodSearchInput').value = foodToCopy[0].name;
    getInputById('gramAmount').value = foodToCopy[0].grams;
    previewCalories(foodData)
    setCurrentMealPeriod();

    // Set UI to copy mode (not edit mode)
    getDivById('add-foot-title').innerHTML = 'Copy Food Entry';
    getButtonById('add-food-btn').innerHTML = 'Add Food';
    getButtonById('cancel-food-btn').style.display = 'inline-block';
    
    // Clear edit-specific hidden inputs to ensure we're in add mode
    getInputById('foodIdToUpdate').value = '';
    getInputById('foodTimeToUpdate').value = '';
    getInputById('foodCaloriesToUpdate').value = '';

    // Matching regular item: offer to update it too (unchecked by default)
    const copyPeriod = foodToCopy[0].periodGroup || getMealPeriod(foodToCopy[0].time);
    setRegularCheckboxMode(hasRegularItem(foodToCopy[0].name, copyPeriod));

    // Scroll to top
    const titleDiv = getDivById('add-foot-title') as HTMLElement;
    if (titleDiv) {
      titleDiv.scrollIntoView({ 
        behavior: 'smooth',
        block: 'start'
      });
    }

    hideLoading();
  } catch (error) {
    console.error('Set food to copy error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to load food entry: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

function deleteCardHandler(e: Event) {
  e.preventDefault();
  e.stopPropagation();

  const card = e.currentTarget as HTMLElement;
  const foodId = card.getAttribute('data-food-id');

  if (foodId) {
    handleDeleteFood(foodId);
  }
}

function editCardHandler(e: Event) {
  e.preventDefault();
  e.stopPropagation();

  const card = e.currentTarget as HTMLElement;
  const foodId = card.getAttribute('data-food-id');

  if (foodId) {
    setFoodToEdit(foodId);
  }
}

function copyCardHandler(e: Event) {
  e.preventDefault();
  e.stopPropagation();

  const card = e.currentTarget as HTMLElement;
  const foodId = card.getAttribute('data-food-id');

  if (foodId) {
    setFoodToCopy(foodId);
  }
}

function addRegularCardHandler(e: Event) {
  e.preventDefault();
  e.stopPropagation();

  const button = e.currentTarget as HTMLElement;
  const name = button.getAttribute('data-name');
  const period = button.getAttribute('data-period');

  if (name && period) {
    handleConvertRegular(name, period);
  }
}

function removeRegularCardHandler(e: Event) {
  e.preventDefault();
  e.stopPropagation();

  const button = e.currentTarget as HTMLElement;
  const name = button.getAttribute('data-name');
  const period = button.getAttribute('data-period');

  if (name && period) {
    handleRemoveRegular(name, period);
  }
}

const setupEditAndDeleteEvents = () => {
  // Setup toggle show cards events
  const cards = getButtonListByClassName('card-header-toggle');
  Array.from(cards).forEach((card: HTMLElement) => {
    card.removeEventListener('click', toggleCardHandler);
    card.addEventListener('click', toggleCardHandler);
  });

  // Setup copy card events
  const copyCards = getButtonListByClassName('btn-copy');
  Array.from(copyCards).forEach((card: HTMLElement) => {
    card.removeEventListener('click', copyCardHandler);
    card.addEventListener('click', copyCardHandler);
  });

  // Setup delete card events
  const deleteCards = getButtonListByClassName('btn-delete');
  Array.from(deleteCards).forEach((card: HTMLElement) => {
    card.removeEventListener('click', deleteCardHandler);
    card.addEventListener('click', deleteCardHandler);
  });

  // Setup edit card events
  const editCards = getButtonListByClassName('btn-edit');
  Array.from(editCards).forEach((card: HTMLElement) => {
    card.removeEventListener('click', editCardHandler);
    card.addEventListener('click', editCardHandler);
  });

  // Setup regular item convert events
  const addRegularButtons = getButtonListByClassName('btn-add-regular');
  Array.from(addRegularButtons).forEach((button: HTMLElement) => {
    button.removeEventListener('click', addRegularCardHandler);
    button.addEventListener('click', addRegularCardHandler);
  });

  // Setup regular item remove events
  const removeRegularButtons = getButtonListByClassName('btn-remove-regular');
  Array.from(removeRegularButtons).forEach((button: HTMLElement) => {
    button.removeEventListener('click', removeRegularCardHandler);
    button.addEventListener('click', removeRegularCardHandler);
  });
}

const updateCurrentDate = () => {
  const date = new Date(selectedDate);
  getDivById('currentDate').textContent = date.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

const updateFood = async () => {
  if (!currentUser) {
    swal('Hey!', 'Please log in to add food entries.', 'info');
    return;
  }

  const gramAmount = getInputById('gramAmount');

  if (!selectedFood || !gramAmount.value) {
    swal('Hey!', 'Please select a food item and enter the amount', 'error');
    return;
  }

  const foodId = getInputById('foodIdToUpdate').value;
  const grams = readGrams(gramAmount.value);
  if (grams === null) return;
  const foodData: FoodItem = getFoodItemByName(selectedFood.name);

  // Current date, with timezone
  const date = new Date(selectedDate.getTime() - (selectedDate.getTimezoneOffset() * 60000)).toISOString();

  // Calculate nutrition for the amount
  const proportion: FoodItem = getFoodData(grams, foodData);

  const entryIndex = currentFoodEntries.findIndex(e => e.id === foodId);
  const originalEntry = entryIndex !== -1 ? { ...currentFoodEntries[entryIndex] } : null;
  const markAsRegular = getInputById('markAsRegular').checked;

  const entry: FoodStorage = {
    id: foodId,
    name: selectedFood.name,
    grams: grams,
    calories: proportion.info.calories,
    protein: proportion.info.protein,
    fat: proportion.info.fat,
    carbs: proportion.info.carbs,
    fiber: proportion.info.fiber,
    time: originalEntry?.time ?? '',
    date: date.split('T')[0],
    alkaline: selectedFood.info.alkaline,
    periodGroup: getInputById('periodGroup').value,
  };

  if (entryIndex !== -1) {
    currentFoodEntries[entryIndex] = entry;
  }

  renderFoodEntries(currentFoodEntries);
  clearEditing();

  const saved = await serializeWrite(async () => {
    try {
      const { id: _id, ...entryPayload } = entry;
      await AppwriteDB.updateFoodEntry(foodId, entryPayload as FoodStorage);
      renderCalendar();
      return true;
    } catch (error) {
      // The user may have changed day meanwhile, so look the entry up again
      const currentIndex = currentFoodEntries.findIndex(e => e.id === foodId);
      if (originalEntry && currentIndex !== -1) {
        currentFoodEntries[currentIndex] = originalEntry;
      }
      renderFoodEntries(currentFoodEntries);
      console.error('Update food error:', error);
      if (error instanceof Error) {
        swal('Oh no!', 'Failed to update food entry: ' + error.message, 'error');
      }
      return false;
    }
  });

  // Unchecked: only this entry changes; the regular item is left untouched.
  // Checked: the regular item follows the edit (moving to the new food/period if they changed).
  if (!saved || !markAsRegular) return;

  const newPeriod = getEffectivePeriod(entry);
  if (originalEntry) {
    const oldPeriod = getEffectivePeriod(originalEntry);
    if (originalEntry.name !== entry.name || oldPeriod !== newPeriod) {
      await removeRegularItemByKey(originalEntry.name, oldPeriod);
    }
  }
  await upsertRegularItem(entry.name, entry.grams, newPeriod);
  // Regular items changed after the optimistic render: refresh pending cards
  renderFoodEntries(currentFoodEntries);
}

// Writes run one at a time, so they reach the server in the order the user made them.
let writeQueue: Promise<unknown> = Promise.resolve();

function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task);
  writeQueue = run.catch(() => undefined);
  return run;
}

// Persist a new food entry (save + calendar) with optimistic rollback.
// Returns true when the entry was saved successfully.
const persistNewFoodEntry = (entry: FoodStorage): Promise<boolean> =>
  serializeWrite(() => persistNewFoodEntryNow(entry));

const persistNewFoodEntryNow = async (entry: FoodStorage): Promise<boolean> => {
  try {
    const { id: _id, ...entryPayload } = entry;
    const savedEntry = await AppwriteDB.saveFoodEntry(entryPayload as FoodStorage);
    entry.id = savedEntry.$id;
    renderFoodEntries(currentFoodEntries);

    renderCalendar();
    return true;
  } catch (error) {
    currentFoodEntries = currentFoodEntries.filter(e => e.id !== entry.id);
    renderFoodEntries(currentFoodEntries);
    console.error('Add food error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to add food entry: ' + error.message, 'error');
    }
    return false;
  }
}

// Matches the input's min and max and the database column (scripts/apply-schema.mjs)
const MAX_GRAMS = 10000;

// Whole grams within range, or null after telling the user
function readGrams(value: string): number | null {
  const grams = Math.round(Number(value));
  if (grams >= 1 && grams <= MAX_GRAMS) return grams;
  swal('Hey!', `Enter an amount between 1 and ${MAX_GRAMS} grams`, 'error');
  return null;
}

const addFood = async () => {
  if (!currentUser) {
    swal('Hey!', 'Please log in to add food entries.', 'info');
    return;
  }

  const gramAmount = getInputById('gramAmount');

  if (!selectedFood || !gramAmount.value) {
    swal('Hey!', 'Please select a food item and enter the amount', 'error');
    return;
  }

  const grams = readGrams(gramAmount.value);
  if (grams === null) return;
  const foodData: FoodItem = getFoodItemByName(selectedFood.name);

  // Current date, with timezone
  const date = new Date(selectedDate.getTime() - (selectedDate.getTimezoneOffset() * 60000)).toISOString();

  // Calculate nutrition for the amount
  const proportion: FoodItem = getFoodData(grams, foodData);
  const entry: FoodStorage = {
    id: `optimistic-${Date.now()}`,
    name: selectedFood.name,
    grams: grams,
    calories: proportion.info.calories,
    protein: proportion.info.protein,
    fat: proportion.info.fat,
    carbs: proportion.info.carbs,
    fiber: proportion.info.fiber,
    date: date.split('T')[0],
    alkaline: selectedFood.info.alkaline,
    time: getCurrentDate(appState.userTimezone).timeString,
    periodGroup: getInputById('periodGroup').value
  };

  const markAsRegular = getInputById('markAsRegular').checked;

  appState.macroFilter = null;
  currentFoodEntries.push(entry);
  renderFoodEntries(currentFoodEntries);

  // Reset form
  selectedFood = null;
  getInputById('foodSearchInput').value = '';
  gramAmount.value = '100';
  getInputById('periodGroup').value = '';
  setRegularCheckboxMode(false);
  showFoodPreview(false);
  hideAlternativesContainer();
  hideAINutritionCard();

  const saved = await persistNewFoodEntry(entry);
  if (saved && markAsRegular) {
    await upsertRegularItem(entry.name, entry.grams, getEffectivePeriod(entry));
  }
}

// Meal grouping utility functions
function getMealPeriod(time: string): MealPeriod {
  // Parse HH:MM format (24-hour time)
  const [hours, minutes] = time.split(':').map(Number);
  const totalMinutes = hours * 60 + minutes;

  // Before 7 AM (0:00 - 6:59) = 0 - 419 minutes
  if (totalMinutes < 420) return 'pre-workout';

  // 7 AM - 9 AM (7:00 - 8:59) = 420 - 539 minutes
  if (totalMinutes < 540) return 'breakfast';

  // 9 AM - 12 PM (9:00 - 11:59) = 540 - 719 minutes
  if (totalMinutes < 720) return 'second-breakfast';

  // 12 PM - 3 PM (12:00 - 14:59) = 720 - 899 minutes
  if (totalMinutes < 900) return 'lunch';

  // 3 PM - 6 PM (15:00 - 17:59) = 900 - 1079 minutes
  if (totalMinutes < 1080) return 'snacks';

  // 6 PM - 8 PM (18:00 - 19:59) = 1080 - 1199 minutes
  if (totalMinutes < 1200) return 'dinner';

  // After 8 PM (20:00 - 23:59) = 1200+ minutes
  return 'night-snacks';
}

function getMealLabel(period: MealPeriod): string {
  const labels: Record<MealPeriod, string> = {
    'pre-workout': '🏋️ Pre-Workout',
    'breakfast': '🌅 Breakfast',
    'second-breakfast': '☕ Second Breakfast',
    'lunch': '🍽️ Lunch',
    'snacks': '🍪 Snacks',
    'dinner': '🌙 Dinner',
    'night-snacks': '🌃 Night Snacks'
  };
  return labels[period];
}

const BASE_MEAL_PERIODS: MealPeriod[] = ['breakfast', 'second-breakfast', 'lunch', 'snacks', 'dinner', 'night-snacks'];

function parsePreWorkoutTime(value?: string): PreWorkoutTime {
  try {
    if (!value) return {};
    const parsed = JSON.parse(value);
    return {
      before: BASE_MEAL_PERIODS.includes(parsed.before) ? parsed.before : undefined,
      after: BASE_MEAL_PERIODS.includes(parsed.after) ? parsed.after : undefined,
    };
  } catch {
    return {};
  }
}

function getOrderedMealPeriods(preWorkoutTime?: PreWorkoutTime): MealPeriod[] {
  const { before, after } = preWorkoutTime ?? {};
  let insertIndex = 0;

  if (before && after) {
    insertIndex = BASE_MEAL_PERIODS.indexOf(before);
  } else if (before) {
    insertIndex = BASE_MEAL_PERIODS.indexOf(before);
  } else if (after) {
    insertIndex = BASE_MEAL_PERIODS.indexOf(after) + 1;
  }

  if (insertIndex < 0) insertIndex = 0;

  return [...BASE_MEAL_PERIODS.slice(0, insertIndex), 'pre-workout', ...BASE_MEAL_PERIODS.slice(insertIndex)];
}

function groupFoodEntriesByMeal(entries: FoodStorage[]): MealGroup[] {
  // Initialize all meal groups
  const groups: Record<MealPeriod, MealGroup> = {
    'pre-workout': {
      period: 'pre-workout',
      label: getMealLabel('pre-workout'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'breakfast': {
      period: 'breakfast',
      label: getMealLabel('breakfast'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'second-breakfast': {
      period: 'second-breakfast',
      label: getMealLabel('second-breakfast'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'lunch': {
      period: 'lunch',
      label: getMealLabel('lunch'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'snacks': {
      period: 'snacks',
      label: getMealLabel('snacks'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'dinner': {
      period: 'dinner',
      label: getMealLabel('dinner'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    },
    'night-snacks': {
      period: 'night-snacks',
      label: getMealLabel('night-snacks'),
      entries: [],
      totalCalories: 0,
      totalProtein: 0,
      totalFat: 0,
      totalCarbs: 0,
      isExpanded: false
    }
  };

  // Group entries and calculate totals
  entries.forEach((entry: FoodStorage) => {
    const period: MealPeriod = entry.periodGroup as MealPeriod || getMealPeriod(entry.time);
    groups[period].entries.push(entry);
    groups[period].totalCalories += entry.calories;
    groups[period].totalProtein += entry.protein;
    groups[period].totalFat += entry.fat;
    groups[period].totalCarbs += entry.carbs;
  });

  // Return only groups that have entries, in chronological order
  const orderedPeriods = getOrderedMealPeriods(appState.preWorkoutTime);

  return orderedPeriods
    .map(period => groups[period])
    .filter(group => group.entries.length > 0);
}

// ---- Regular Items ----

const hasRegularItem = (name: string, periodGroup: string): boolean =>
  appState.regularItems.some(r => r.name === name && r.periodGroup === periodGroup);

// The form checkbox has two meanings: "Repeat daily" creates a regular item;
// "Also update regular item" (entry already matches one) propagates the change to it.
// Both start unchecked.
function setRegularCheckboxMode(matchesRegular: boolean) {
  getInputById('markAsRegular').checked = false;
  const label = document.getElementById('markAsRegularLabel');
  if (label) {
    label.textContent = matchesRegular ? 'Also update regular item' : 'Repeat daily (regular item)';
  }
}

const getEffectivePeriod = (entry: FoodStorage): string =>
  entry.periodGroup || getMealPeriod(entry.time);

const isViewingToday = (): boolean => {
  const selectedDateString = new Date(selectedDate.getTime() - (selectedDate.getTimezoneOffset() * 60000))
    .toISOString()
    .split('T')[0];
  // Recompute every time: the app may stay open across midnight
  appState.todayDateString = getCurrentDate(appState.userTimezone).date;
  return selectedDateString === appState.todayDateString;
};

// Returns true when appState.regularItems reflects the database
async function loadRegularItems(force: boolean = false): Promise<boolean> {
  if (!currentUser) return false;
  if (appState.regularItemsLoaded && !force) return true;
  if (!REGULAR_ITEMS_COLLECTION_ID) {
    console.error('VITE_APPWRITE_REGULARITEMSID is not set; regular items are disabled.');
    return false;
  }

  try {
    const documents = await AppwriteDB.getRegularItems();
    appState.regularItems = documents.map((doc: any) => ({
      id: doc.$id,
      name: doc.name,
      grams: doc.grams,
      periodGroup: doc.periodGroup,
    }));
    appState.regularItemsLoaded = true;
    return true;
  } catch (error) {
    console.error('Load regular items error:', error);
    return false;
  }
}

async function upsertRegularItem(name: string, grams: number, periodGroup: string) {
  // Never create from an unknown state: a failed load would otherwise produce duplicates
  if (!(await loadRegularItems())) {
    swal('Oh no!', 'Could not load your regular items, so this one was not saved. Please try again.', 'error');
    return;
  }

  const roundedGrams = Math.round(grams);
  const existing = appState.regularItems.find(r => r.name === name && r.periodGroup === periodGroup);

  try {
    if (existing?.id) {
      // Last wins: same food and period updates the quantity
      if (existing.grams === roundedGrams) return;
      await AppwriteDB.updateRegularItem(existing.id, { grams: roundedGrams });
      existing.grams = roundedGrams;
    } else {
      const saved = await AppwriteDB.saveRegularItem({ name, grams: roundedGrams, periodGroup });
      appState.regularItems.push({ id: saved.$id, name, grams: roundedGrams, periodGroup });
    }
  } catch (error) {
    console.error('Upsert regular item error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to save regular item: ' + error.message, 'error');
    }
  }
}

async function removeRegularItemByKey(name: string, periodGroup: string) {
  await loadRegularItems();
  const existing = appState.regularItems.find(r => r.name === name && r.periodGroup === periodGroup);
  if (!existing?.id) return;

  try {
    await AppwriteDB.deleteRegularItem(existing.id);
    appState.regularItems = appState.regularItems.filter(r => r.id !== existing.id);
  } catch (error) {
    console.error('Remove regular item error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to remove regular item: ' + error.message, 'error');
    }
  }
}

// Regular items not yet logged for the selected date (only shown for today)
function getPendingRegularItems(entries: FoodStorage[]): RegularItem[] {
  if (!isViewingToday()) return [];
  return appState.regularItems.filter(regular =>
    !entries.some(entry => entry.name === regular.name && getEffectivePeriod(entry) === regular.periodGroup)
  );
}

// Load food entries from Appwrite for a given date
async function loadFoodEntries(date: Date) {
  if (!currentUser) return;

  showLoading();

  try {
    const entries = await AppwriteDB.getFoodEntries(date);

    currentFoodEntries = entries.map(entry => ({
      id: entry.$id,
      name: entry.name,
      grams: entry.grams,
      calories: entry.calories,
      protein: entry.protein,
      fat: entry.fat,
      carbs: entry.carbs,
      fiber: entry.fiber,
      time: entry.time,
      date: entry.date,
      alkaline: entry.alkaline,
      periodGroup: entry.periodGroup,
    }));

    renderFoodEntries(currentFoodEntries);

    // Update goals
    const allDocs = await AppwriteDB.getUserSettings();
    const globalSettings = allDocs.find((d: any) => !d.goalName);
    const activeGoal = allDocs.find((d: any) => d.goalName && d.isActive);

    if (activeGoal) {
      const bodyWeight = globalSettings ? parseInt(globalSettings.bodyWeight) : 0;

      getDivById('caloriesGoalText').classList.add('hidden');
      if (activeGoal.caloriesGoal && parseInt(activeGoal.caloriesGoal) > 0) {
        getDivById('caloriesGoalText').textContent = `of ${activeGoal.caloriesGoal}`;
        getDivById('caloriesGoalText').classList.remove('hidden');
      }

      getDivById('proteinGoalText').classList.add('hidden');
      if (activeGoal.proteinGoal && parseInt(activeGoal.proteinGoal) > 0) {
        let percent = '';
        if (bodyWeight > 0) {
          const proteinPerKgGoal = Math.round((parseInt(activeGoal.proteinGoal) / bodyWeight) * 10) / 10;
          const proteinPerKgReached = Math.round((parseFloat(getDivById('proteinValue').textContent) / bodyWeight) * 10) / 10;
          percent = ` (${proteinPerKgReached} of ${proteinPerKgGoal} g/kg)`;
        }
        getDivById('proteinGoalText').textContent = `of ${activeGoal.proteinGoal}${percent}`;
        getDivById('proteinGoalText').classList.remove('hidden');
      }

      getDivById('fatGoalText').classList.add('hidden');
      if (activeGoal.fatGoal && parseInt(activeGoal.fatGoal) > 0) {
        getDivById('fatGoalText').textContent = `of ${activeGoal.fatGoal}`;
        getDivById('fatGoalText').classList.remove('hidden');
      }

      getDivById('carboGoalText').classList.add('hidden');
      if (activeGoal.carboGoal && parseInt(activeGoal.carboGoal) > 0) {
        let percent = '';
        if (bodyWeight > 0) {
          const carboPerKgGoal = Math.round((parseInt(activeGoal.carboGoal) / bodyWeight) * 10) / 10;
          const carboPerKgReached = Math.round((parseFloat(getDivById('carboValue').textContent) / bodyWeight) * 10) / 10;
          percent = ` (${carboPerKgReached} of ${carboPerKgGoal} g/kg)`;
        }
        getDivById('carboGoalText').textContent = `of ${activeGoal.carboGoal}${percent}`;
        getDivById('carboGoalText').classList.remove('hidden');
      }

      getDivById('fiberGoalText').classList.add('hidden');
      if (activeGoal.fiberGoal && parseInt(activeGoal.fiberGoal) > 0) {
        getDivById('fiberGoalText').textContent = `of ${activeGoal.fiberGoal}`;
        getDivById('fiberGoalText').classList.remove('hidden');
      }
    } else {
      getDivById('caloriesGoalText').classList.add('hidden');
      getDivById('proteinGoalText').classList.add('hidden');
      getDivById('fatGoalText').classList.add('hidden');
      getDivById('carboGoalText').classList.add('hidden');
      getDivById('fiberGoalText').classList.add('hidden');
    }
  } catch (error) {
      console.error('Load food entries error:', error);
      if (error instanceof Error) {
        swal('Oh no!', 'Failed to load food entries: ' + error.message, 'error');
      }
  } finally {
      hideLoading();
  }
}

// Hides rather than removes: the day's totals are read back from the cards
function applyMacroFilter() {
  const filter = appState.macroFilter;

  document.querySelectorAll<HTMLButtonElement>('.macro-filter').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.macro === filter));
  });

  let shown = 0;
  getDivById('foodCardsContainer').querySelectorAll<HTMLElement>('.meal-group').forEach(group => {
    let matches = 0;
    group.querySelectorAll<HTMLElement>('.food-card').forEach(card => {
      const match = !filter || card.dataset.macro === filter;
      card.classList.toggle('hidden', !match);
      if (match) matches++;
    });
    group.classList.toggle('hidden', matches === 0);
    shown += matches;

    // A filtered food must be visible without opening its meal
    if (filter) {
      group.querySelectorAll('.collapsed').forEach(element => element.classList.remove('collapsed'));
      group.querySelector('.meal-group-toggle')?.classList.remove('rotated');
    }
  });

  getDivById('macroFilterStatus').classList.toggle('hidden', !filter);
  getDivById('macroFilterText').textContent = !filter ? ''
    : shown > 0 ? `Showing foods that are mostly ${filter}` : `No foods logged that are mostly ${filter}`;
}

function setMacroFilter(macro: Macro | null) {
  appState.macroFilter = macro;
  // Drawn again so that clearing the filter closes the meals it opened
  renderFoodEntries(currentFoodEntries);
}

function handleMacroCardClick(e: Event) {
  const macro = (e.currentTarget as HTMLElement).dataset.macro as Macro;
  if (appState.macroFilter === macro) {
    setMacroFilter(null);
    return;
  }
  setMacroFilter(macro);
  // The log is below the Add Food panel, usually off screen
  getDivById('macroFilterStatus').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderFoodEntries(entries: FoodStorage[]) {
  const container = getDivById('foodCardsContainer');
  container.innerHTML = '';

  const pendingRegulars = getPendingRegularItems(entries);

  if (entries.length === 0 && pendingRegulars.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">🍽️</div>
        <div>No food items logged yet.</div>
        <div style="margin-top: 8px; font-size: 14px; opacity: 0.7;">Add your first item to get started!</div>
      </div>
    `;
  } else {
    const pendingByPeriod = new Map<string, RegularItem[]>();
    pendingRegulars.forEach(item => {
      const list = pendingByPeriod.get(item.periodGroup) ?? [];
      list.push(item);
      pendingByPeriod.set(item.periodGroup, list);
    });

    const mealGroups = groupFoodEntriesByMeal(entries);
    const renderedPeriods = new Set<string>();

    mealGroups.forEach(group => {
      renderedPeriods.add(group.period);
      renderMealGroup(group, pendingByPeriod.get(group.period) ?? []);
    });

    // Render meal groups that contain only pending regular items
    const orderedPeriods = getOrderedMealPeriods(appState.preWorkoutTime);
    orderedPeriods.forEach(period => {
      if (renderedPeriods.has(period)) return;
      const pending = pendingByPeriod.get(period);
      if (!pending || pending.length === 0) return;
      renderMealGroup({
        period,
        label: getMealLabel(period),
        entries: [],
        totalCalories: 0,
        totalProtein: 0,
        totalFat: 0,
        totalCarbs: 0,
        isExpanded: false
      }, pending);
    });

    setupEditAndDeleteEvents();
    updateTotalCalories();
  }

  // Update counters
  let totalProtein = 0;
  let totalFat = 0;
  let totalCarbs = 0;
  let totalFiber = 0;

  entries.forEach(entry => {
    totalProtein += entry.protein;
    totalFat += entry.fat;
    totalCarbs += entry.carbs;
    totalFiber += entry.fiber;
  });

  getDivById('proteinValue').textContent = (Math.round(totalProtein * 10) / 10).toString();
  getDivById('fatValue').textContent = (Math.round(totalFat * 10) / 10).toString();
  getDivById('carboValue').textContent = (Math.round(totalCarbs * 10) / 10).toString();
  getDivById('fiberValue').textContent = (Math.round(totalFiber * 10) / 10).toString();

  applyMacroFilter();
}

// ---- Exercise Check-in ----

async function loadExerciseEntries(date: Date) {
  if (!currentUser) return;

  const container = getDivById('exerciseListContainer');
  container.innerHTML = '';

  try {
    const entries = await AppwriteDB.getExerciseEntries(date);

    if (!entries || entries.length === 0) {
      container.innerHTML = '<div class="exercise-empty">No exercises recorded</div>';
      return;
    }

    const exerciseEntries: ExerciseEntry[] = entries.map((entry: any) => ({
      id: entry.$id,
      name: entry.name,
      duration: entry.duration,
      calories: entry.calories,
      distance: entry.distance,
      observations: entry.observations,
      date: entry.date,
    }));

    exerciseEntries.forEach(entry => {
      container.appendChild(createExerciseCard(entry));
    });
  } catch (error) {
    console.error('Load exercise entries error:', error);
    container.innerHTML = '<div class="exercise-empty">Unable to load exercises</div>';
  }
}

async function loadBMIInfo() {
  if (!currentUser) return;

  const weightEl = getDivById('bmiWeight');
  const heightEl = getDivById('bmiHeight');
  const bmiEl = getDivById('bmiValue');
  const lastUpdateEl = getDivById('bmiLastUpdate');

  weightEl.textContent = '—';
  heightEl.textContent = '—';
  bmiEl.textContent = '—';
  lastUpdateEl.textContent = '';

  try {
    const allDocs = await AppwriteDB.getUserSettings();
    const globalSettings = allDocs.find((d: any) => !d.goalName);

    if (!globalSettings) {
      lastUpdateEl.textContent = 'No body metrics saved yet';
      return;
    }

    const bodyWeight = parseFloat(globalSettings.bodyWeight);
    const height = parseFloat(globalSettings.height);
    let bmi: number | null = null;

    if (!isNaN(bodyWeight) && bodyWeight > 0 && !isNaN(height) && height > 0) {
      bmi = bodyWeight / ((height / 100) ** 2);
    } else if (globalSettings.bmi) {
      const storedBmi = parseFloat(globalSettings.bmi);
      if (!isNaN(storedBmi) && storedBmi > 0) {
        bmi = storedBmi;
      }
    }

    weightEl.textContent = !isNaN(bodyWeight) && bodyWeight > 0 ? `${bodyWeight.toFixed(1)} kg` : '—';
    heightEl.textContent = !isNaN(height) && height > 0 ? `${height.toFixed(1)} cm` : '—';
    bmiEl.textContent = bmi !== null && !isNaN(bmi) ? bmi.toFixed(2) : '—';

    if (globalSettings.$updatedAt) {
      const date = new Date(globalSettings.$updatedAt);
      lastUpdateEl.textContent = `Last update: ${date.toLocaleString('pt-BR')}`;
    }
  } catch (error) {
    console.error('Load BMI info error:', error);
    lastUpdateEl.textContent = 'Unable to load BMI info';
  }
}

function createExerciseCard(entry: ExerciseEntry): HTMLElement {
  const card = document.createElement('div');
  card.className = 'exercise-card';
  card.setAttribute('data-exercise-id', entry.id || '');

  const metaParts: string[] = [];
  if (entry.duration !== undefined && entry.duration !== null && entry.duration > 0) {
    metaParts.push(`<span>${escapeHtml(entry.duration)} min</span>`);
  }
  if (entry.calories !== undefined && entry.calories !== null && entry.calories > 0) {
    metaParts.push(`<span>${escapeHtml(entry.calories)} cal</span>`);
  }
  if (entry.distance !== undefined && entry.distance !== null && entry.distance > 0) {
    metaParts.push(`<span>${escapeHtml(entry.distance)} km</span>`);
  }

  const metaHtml = metaParts.length > 0
    ? `<div class="exercise-card-meta">${metaParts.join('')}</div>`
    : '';
  const observationsHtml = entry.observations
    ? `<div class="exercise-card-observations">${escapeHtml(entry.observations)}</div>`
    : '';

  card.innerHTML = `
    <div class="exercise-card-info">
      <div class="exercise-card-name">${escapeHtml(entry.name)}</div>
      ${metaHtml}
      ${observationsHtml}
    </div>
    <div class="exercise-actions">
      <button class="btn btn-edit exercise-edit-btn" data-exercise-id="${escapeHtml(entry.id)}">Edit</button>
      <button class="btn btn-delete exercise-delete-btn" data-exercise-id="${escapeHtml(entry.id)}">Delete</button>
    </div>
  `;

  const editBtn = card.querySelector('.exercise-edit-btn') as HTMLButtonElement;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openExerciseModal(entry);
  });

  const deleteBtn = card.querySelector('.exercise-delete-btn') as HTMLButtonElement;
  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    handleDeleteExercise(entry.id);
  });

  return card;
}

function openExerciseModal(entry?: ExerciseEntry) {
  const modal = getDivById('exerciseModal');
  const title = document.getElementById('exerciseModalTitle') as HTMLElement;

  getInputById('exerciseIdToUpdate').value = entry?.id ?? '';
  getInputById('exerciseName').value = entry?.name ?? '';
  getInputById('exerciseDuration').value = entry?.duration?.toString() ?? '';
  getInputById('exerciseCalories').value = entry?.calories?.toString() ?? '';
  getInputById('exerciseDistance').value = entry?.distance?.toString() ?? '';
  (document.getElementById('exerciseObservations') as HTMLTextAreaElement).value = entry?.observations ?? '';

  title.textContent = entry ? 'Edit Exercise' : 'Track Exercise';
  modal.classList.remove('hidden');
  getInputById('exerciseName').focus();
}

function closeExerciseModal() {
  getDivById('exerciseModal').classList.add('hidden');
  (document.getElementById('exerciseForm') as HTMLFormElement).reset();
  getInputById('exerciseIdToUpdate').value = '';
}

async function handleSaveExercise(e: SubmitEvent) {
  e.preventDefault();

  if (!currentUser) {
    swal('Hey!', 'Please log in to track exercises.', 'info');
    return;
  }

  const name = getInputById('exerciseName').value.trim();
  if (!name) {
    swal('Hey!', 'Exercise name is required.', 'error');
    return;
  }

  const duration = getInputById('exerciseDuration').value;
  const calories = getInputById('exerciseCalories').value;
  const distance = getInputById('exerciseDistance').value;
  const observations = (document.getElementById('exerciseObservations') as HTMLTextAreaElement).value.trim();
  const editingId = getInputById('exerciseIdToUpdate').value;

  const date = new Date(selectedDate.getTime() - (selectedDate.getTimezoneOffset() * 60000)).toISOString();

  const entry: ExerciseEntry = {
    name,
    duration: duration ? parseInt(duration, 10) : null,
    calories: calories ? parseInt(calories, 10) : null,
    distance: distance ? parseFloat(distance) : null,
    observations: observations || null,
    date: date.split('T')[0],
  };

  showLoading();
  try {
    if (editingId) {
      await AppwriteDB.updateExerciseEntry(editingId, entry);
    } else {
      await AppwriteDB.saveExerciseEntry(entry);
    }
    closeExerciseModal();
    await loadExerciseEntries(selectedDate);
  } catch (error) {
    console.error('Save exercise error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to save exercise: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

async function handleDeleteExercise(id: string | undefined) {
  if (!id) return;

  const willDelete = await swal({
    title: 'Delete Exercise?',
    text: 'Are you sure you want to delete this exercise record?',
    icon: 'warning',
    dangerMode: true,
    buttons: ['Cancel', 'Delete'],
  });

  if (!willDelete) return;

  showLoading();
  try {
    await AppwriteDB.deleteExerciseEntry(id);
    await loadExerciseEntries(selectedDate);
  } catch (error) {
    console.error('Delete exercise error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to delete exercise: ' + error.message, 'error');
    }
  } finally {
    hideLoading();
  }
}

// ---- End Exercise Check-in ----

// Handle food deletion
async function handleDeleteFood(documentId: string) {
  if (!documentId) return;

  const willDelete = await swal({
    title: "Are you sure?",
    text: 'You want to delete this food entry?',
    icon: 'warning',
    dangerMode: true,
    closeOnEsc: true,
    buttons:["No, abort", "Yes, Do it!"],
  });
  
  if (!willDelete) return;

  const entryIndex = currentFoodEntries.findIndex(e => e.id === documentId);
  const deletedEntry = entryIndex !== -1 ? currentFoodEntries[entryIndex] : null;

  if (entryIndex !== -1) {
    currentFoodEntries.splice(entryIndex, 1);
  }

  renderFoodEntries(currentFoodEntries);

  await serializeWrite(async () => {
    try {
      await AppwriteDB.deleteFoodEntry(documentId);

      renderCalendar();
    } catch (error) {
      // Only restore the card if its day is still the one on screen
      if (deletedEntry && deletedEntry.date.startsWith(formatDateForInput(selectedDate))) {
        currentFoodEntries.splice(entryIndex, 0, deletedEntry);
      }
      renderFoodEntries(currentFoodEntries);
      console.error('Delete food error:', error);
      if (error instanceof Error) {
        swal('Oh no!', 'Failed to delete food entry: ' + error.message, 'error');
      }
    }
  });
}

// Convert a pending regular item into a real food entry for the selected date
async function handleConvertRegular(name: string, periodGroup: string) {
  if (!currentUser) return;

  const item = appState.regularItems.find(r => r.name === name && r.periodGroup === periodGroup);
  if (!item) return;

  let foodData: FoodItem;
  try {
    foodData = getFoodItemByName(item.name);
  } catch (error) {
    swal('Oh no!', `"${item.name}" is no longer in the food database. Remove it from your regular items in Settings.`, 'error');
    console.error('Convert regular item error:', error);
    return;
  }

  const proportion: FoodItem = getFoodData(item.grams, foodData);
  const date = new Date(selectedDate.getTime() - (selectedDate.getTimezoneOffset() * 60000)).toISOString();

  const entry: FoodStorage = {
    id: `optimistic-${Date.now()}`,
    name: item.name,
    grams: item.grams,
    calories: proportion.info.calories,
    protein: proportion.info.protein,
    fat: proportion.info.fat,
    carbs: proportion.info.carbs,
    fiber: proportion.info.fiber,
    date: date.split('T')[0],
    alkaline: foodData.info.alkaline,
    time: getCurrentDate(appState.userTimezone).timeString,
    periodGroup: item.periodGroup
  };

  currentFoodEntries.push(entry);
  renderFoodEntries(currentFoodEntries);
  await persistNewFoodEntry(entry);
}

// Permanently remove a regular item so it stops appearing every day
async function handleRemoveRegular(name: string, periodGroup: string) {
  const willRemove = await swal({
    title: "Are you sure?",
    text: `Remove "${name}" from your regular items? It will stop appearing every day.`,
    icon: 'warning',
    dangerMode: true,
    closeOnEsc: true,
    buttons: ["No, keep it", "Yes, remove it!"],
  });

  if (!willRemove) return;

  await removeRegularItemByKey(name, periodGroup);
  renderFoodEntries(currentFoodEntries);
}

// Create a food card element (without appending it to the DOM)
function createFoodCard(foodData: FoodStorage): HTMLElement {
  const card = document.createElement('div');
  card.className = 'food-card';
  card.setAttribute('data-id', foodData.id || '');
  card.dataset.macro = mainMacro(foodData) ?? '';

  const foodFromDatabase = getFoodItemByName(foodData.name);
  const isAlkalineStr = foodFromDatabase.info.alkaline ? '-A' : '';

  card.innerHTML = `
    <div class="card-header card-header-toggle">
      <div class="card-main-info">
          <div class="food-name-time">
            <div class="food-name">${escapeHtml(foodData.name)}</div>
            <div class="food-time">${escapeHtml(foodData.time || new Date().toLocaleTimeString())} • ${escapeHtml(foodData.grams)}g</div>
          </div>
          <div class="calories-display">${escapeHtml(foodData.calories)} cal</div>
      </div>
      <div class="expand-icon">▼</div>
    </div>
    <div class="card-details">
      <div class="details-content">
          <div class="nutrition-grid">
            <div class="nutrition-item">
                <div class="nutrition-label">Protein</div>
                <div class="nutrition-value">${escapeHtml(foodData.protein)}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Fat</div>
                <div class="nutrition-value">${escapeHtml(foodData.fat)}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Carbs</div>
                <div class="nutrition-value">${escapeHtml(foodData.carbs)}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Fiber</div>
                <div class="nutrition-value">${escapeHtml(foodData.fiber)}g</div>
            </div>
            <div class="food-is-alkaline hidden">${foodData.alkaline ? 'alkaline' : ''}</div>
          </div>
          <div class="card-actions">
            <span class="muted">${foodFromDatabase.info.category} ${isAlkalineStr}</span>
            <div>
              <button class="btn btn-copy" data-food-id="${escapeHtml(foodData.id)}">Copy</button>
              <button class="btn btn-edit" data-food-id="${escapeHtml(foodData.id)}">Edit</button>
              <button class="btn btn-delete" data-food-id="${escapeHtml(foodData.id)}">Delete</button>
            </div>
          </div>
      </div>
    </div>
  `;

  return card;
}

// Create a grayed-out card for a regular item not yet logged today.
// Uses distinct CSS classes so it is excluded from all totals.
function createRegularCard(item: RegularItem): HTMLElement {
  const card = document.createElement('div');
  card.className = 'food-card regular-pending-card';
  card.setAttribute('data-name', item.name);
  card.setAttribute('data-period', item.periodGroup);

  let calories = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;

  try {
    const foodFromDatabase = getFoodItemByName(item.name);
    const proportion = getFoodData(item.grams, foodFromDatabase);
    calories = proportion.info.calories;
    protein = proportion.info.protein;
    fat = proportion.info.fat;
    carbs = proportion.info.carbs;
    fiber = proportion.info.fiber;
  } catch (error) {
    console.error('Regular item food not found in database:', item.name, error);
  }

  card.innerHTML = `
    <div class="card-header card-header-toggle">
      <div class="card-main-info">
          <div class="food-name-time">
            <div class="food-name">${escapeHtml(item.name)} <span class="regular-badge">Regular</span></div>
            <div class="food-time-pending">Planned • ${escapeHtml(item.grams)}g</div>
          </div>
          <div class="calories-display-pending">${calories} cal</div>
      </div>
      <div class="expand-icon">▼</div>
    </div>
    <div class="card-details">
      <div class="details-content">
          <div class="nutrition-grid">
            <div class="nutrition-item">
                <div class="nutrition-label">Protein</div>
                <div class="nutrition-value">${protein}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Fat</div>
                <div class="nutrition-value">${fat}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Carbs</div>
                <div class="nutrition-value">${carbs}g</div>
            </div>
            <div class="nutrition-item">
                <div class="nutrition-label">Fiber</div>
                <div class="nutrition-value">${fiber}g</div>
            </div>
          </div>
          <div class="card-actions">
            <span class="muted">Not counted in totals yet</span>
            <div>
              <button class="btn btn-add-regular" data-name="${escapeHtml(item.name)}" data-period="${escapeHtml(item.periodGroup)}">Add</button>
              <button class="btn btn-remove-regular" data-name="${escapeHtml(item.name)}" data-period="${escapeHtml(item.periodGroup)}">Remove</button>
            </div>
          </div>
      </div>
    </div>
  `;

  return card;
}

// Render a meal group with header and food items
function renderMealGroup(group: MealGroup, pendingRegulars: RegularItem[] = []) {
  const container = getDivById('foodCardsContainer');

  // Create meal group container
  const groupDiv = document.createElement('div');
  groupDiv.className = 'meal-group';
  groupDiv.setAttribute('data-meal-period', group.period);

  // Create meal group header (collapsible)
  const headerDiv = document.createElement('div');
  headerDiv.className = 'meal-group-header';

  // Round nutritional values to 1 decimal place
  const roundedProtein = Math.round(group.totalProtein * 10) / 10;
  const roundedFat = Math.round(group.totalFat * 10) / 10;
  const roundedCarbs = Math.round(group.totalCarbs * 10) / 10;

  headerDiv.innerHTML = `
    <div class="meal-group-info">
      <div class="meal-group-label">${group.label}</div>
      <div class="meal-group-summary">
        <span class="meal-summary-item">${group.totalCalories} cal</span>
        <span class="meal-summary-divider">•</span>
        <span class="meal-summary-item">${roundedProtein}g protein</span>
        <span class="meal-summary-divider">•</span>
        <span class="meal-summary-item">${roundedFat}g fat</span>
        <span class="meal-summary-divider">•</span>
        <span class="meal-summary-item">${roundedCarbs}g carbs</span>
      </div>
    </div>
    <div class="meal-group-toggle rotated">▲</div>
  `;

  // Create food items container (collapsible)
  const itemsDiv = document.createElement('div');
  itemsDiv.className = 'meal-group-items';
  if (!group.isExpanded) {
    itemsDiv.classList.add('collapsed');
    headerDiv.classList.add('collapsed');
  }

  // Add each food entry to the group
  group.entries.forEach(entry => {
    const card = createFoodCard(entry);
    itemsDiv.appendChild(card);
  });

  // Add pending regular items (grayed out) after the real entries
  pendingRegulars.forEach(item => {
    const card = createRegularCard(item);
    itemsDiv.appendChild(card);
  });

  // Add click handler for collapsing/expanding
  headerDiv.addEventListener('click', () => {
    itemsDiv.classList.toggle('collapsed');
    headerDiv.classList.toggle('collapsed');

    // Rotate the toggle icon
    const toggleIcon = headerDiv.querySelector('.meal-group-toggle');
    if (toggleIcon) {
      toggleIcon.classList.toggle('rotated');
    }
  });

  groupDiv.appendChild(headerDiv);
  groupDiv.appendChild(itemsDiv);
  container.appendChild(groupDiv);
}

// Update total calories and display it in the counter
// Also updates alkaline level percentage
function updateTotalCalories() {
  const caloriesDiv = document.querySelectorAll('.calories-display');
  let total = 0;

  caloriesDiv.forEach((innerDiv: Element) => {
    total += parseInt(innerDiv.innerHTML.replace(' cal', '')) || 0;
  });

  getDivById('caloriesCounter').textContent = total.toString();
  // Update alkaline level
  const gramsDivs = document.querySelectorAll('.food-time');
  let totalGrams = 0;
  let indexMap: {index: number, grams: number}[] = [];
  gramsDivs.forEach((innerDiv: Element, key: number) => {
    const totalGramDiv = parseInt(innerDiv.innerHTML.split(' ')[2].replace('g', ''));
    totalGrams += totalGramDiv || 0;
    indexMap.push({
      index: key,
      grams: totalGramDiv || 0
    });
  });

  const alkalineDivs = document.querySelectorAll('.food-is-alkaline');
  let totalAlkaline = 0;
  alkalineDivs.forEach((alkaDiv: Element, key: number) => {
    if (alkaDiv.innerHTML === 'alkaline') {
      for (let ob of indexMap) {
        if (ob.index === key) {
          totalAlkaline += ob.grams;
          break;
        }
      }
    }
  });

  const alkalinePercent = totalAlkaline / totalGrams * 100;
  getDivById('alkaline-level').textContent = (Math.round(alkalinePercent * 10) / 10).toString() + '% Alkaline';
}

// Calendar functions
const previousMonth = () => {
  currentViewDate = new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() - 1, 1);
  renderCalendar();
}

const nextMonth = () => {
  currentViewDate = new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() + 1, 1);
  renderCalendar();
}

const selectDate = async (date: Date) => {
  // An edit belongs to the day it started on. A copy is kept, to allow copying across days.
  if (getInputById('foodIdToUpdate').value && formatDateForInput(date) !== formatDateForInput(selectedDate)) {
    clearEditing();
  }
  if (formatDateForInput(date) !== formatDateForInput(selectedDate)) {
    appState.macroFilter = null;
  }
  selectedDate = date;
  updateCurrentDate();
  await loadRegularItems();
  await loadFoodEntries(date);
  await loadExerciseEntries(date);
  await loadBMIInfo();
  if (autoLoadSuggestions && !isSuggestionsDismissed) {
    await loadSmartSuggestions();
  }
  await renderCalendar();
}

let calendarRequestId = 0;

// Draws the grid right away, then again once the month's totals arrive.
const renderCalendar = async () => {
  drawCalendar();
  if (!currentUser || appState.isSharedView) return;

  const requestId = ++calendarRequestId;
  const year = currentViewDate.getFullYear();
  const month = currentViewDate.getMonth();

  try {
    const totals = await AppwriteDB.getDailyCalories(new Date(year, month, 1), new Date(year, month + 1, 0));
    // A newer request (other month, or a later write) supersedes this one
    if (requestId !== calendarRequestId) return;
    appState.calendarDailyCalories = totals;
    drawCalendar();
  } catch (error) {
    console.error('Load calendar totals error:', error);
  }
}

const drawCalendar = () => {
  const year = currentViewDate.getFullYear();
  const month = currentViewDate.getMonth();
  
  // Update calendar title
  const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ];
  getDivById('calendarTitle').textContent = `${monthNames[month]} ${year}`;
  
  // Clear calendar
  const grid = getDivById('calendarGrid');
  grid.innerHTML = '';
  
  // Add day headers
  const dayHeaders = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  dayHeaders.forEach(day => {
    const header = document.createElement('div');
    header.className = 'calendar-day-header';
    header.textContent = day;
    grid.appendChild(header);
  });
  
  // Get first day of month and number of days
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const daysInMonth = lastDay.getDate();
  const startingDayOfWeek = firstDay.getDay();
  
  // Add empty cells for previous month
  const prevMonth = new Date(year, month, 0);
  const daysInPrevMonth = prevMonth.getDate();
  
  for (let i = startingDayOfWeek - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    const dayElement = createDayElement(day, true, year, month - 1, 0);
    grid.appendChild(dayElement);
  }
  
  // Add days of current month
  for (let day = 1; day <= daysInMonth; day++) {
    const dayCalories = appState.calendarDailyCalories[formatDateForInput(new Date(year, month, day))] ?? 0;
    const dayElement = createDayElement(day, false, year, month, dayCalories);
    grid.appendChild(dayElement);
  }
  
  // Add days from next month to fill the grid
  const totalCells = grid.children.length - 7;
  const remainingCells = 42 - totalCells;
  
  for (let day = 1; day <= remainingCells; day++) {
    const dayElement = createDayElement(day, true, year, month + 1, 0);
    grid.appendChild(dayElement);
  }
}

function createDayElement(day: number, isOtherMonth: boolean, year: number, month: number, calories: number) {
  const dayElement = document.createElement('div') as HTMLElement;
  dayElement.className = 'calendar-day';
  
  const dayDate = new Date(year, month, day);
  const dateString = formatDateForInput(dayDate);
  
  if (isOtherMonth) {
    dayElement.classList.add('other-month');
  } else {
    dayElement.onclick = () => selectDate(dayDate);
  }
  
  // Check if this is today
  const today = appState.todayDateString || formatDateForInput(new Date());
  if (!isOtherMonth && dateString === today) {
    dayElement.classList.add('today');
  }
  
  // Check if this is selected date
  if (!isOtherMonth && dateString === formatDateForInput(selectedDate)) {
    dayElement.classList.add('selected');
  }
  
  // Check if this day has data
  if (calories > 0) {
    dayElement.innerHTML = `
      ${day}
      <small class="muted">${calories}</small>
    `;
  } else {
    dayElement.textContent = day.toString();
  }
  
  return dayElement;
}

// Share functionality
async function handleShareClick() {
  if (!currentUser) {
    swal('Hey!', 'Please log in to share your food log.', 'info');
    return;
  }

  if (appState.isSharedView) {
    swal('Info', 'You cannot share a shared view.', 'info');
    return;
  }

  closeMobileMenu();
  showLoading();

  try {
    // Get current day's food entries
    const entries = await AppwriteDB.getFoodEntries(selectedDate);

    if (entries.length === 0) {
      hideLoading();
      swal('Info', 'No food entries to share for this day.', 'info');
      return;
    }

    // Convert entries to FoodStorage format
    const foodEntries: FoodStorage[] = [];
    entries.forEach(entry => {
      const entryFor: FoodStorage = {
        id: undefined,
        name: entry.name,
        grams: entry.grams,
        calories: entry.calories,
        protein: entry.protein,
        fat: entry.fat,
        carbs: entry.carbs,
        fiber: entry.fiber,
        time: entry.time,
        date: entry.date,
        alkaline: entry.alkaline,
        periodGroup: null,
      };
  
      foodEntries.push(entryFor);
    });

    // Create shared day snapshot
    const sharedDay = await AppwriteDB.createSharedDay(selectedDate, foodEntries);

    // Generate share URL
    const shareUrl = buildShareUrl(sharedDay.shareId);

    // Show modal with link
    getInputById('share-link-input').value = shareUrl;
    getDivById('share-modal').classList.remove('hidden');

    hideLoading();
  } catch (error) {
    hideLoading();
    console.error('Share error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to create share link: ' + error.message, 'error');
    }
  }
}

const buildShareUrl = (shareId: string) =>
  `${window.location.origin}${window.location.pathname}?share=${shareId}`;

async function loadSharedLinks() {
  const container = getDivById('sharedLinksContainer');

  try {
    const links = await AppwriteDB.getSharedDays();
    if (links.length === 0) {
      container.innerHTML = '<div class="no-goals-msg">No shared links.</div>';
      return;
    }

    container.innerHTML = links.map(link => {
      const expires = new Date(Date.parse(link.$createdAt) + SHARE_TTL_DAYS * 24 * 60 * 60 * 1000);
      const expired = expires.getTime() <= Date.now();
      return `
        <div class="goal-card">
          <div class="goal-card-header">
            <div class="goal-name">${escapeHtml(link.date)}</div>
          </div>
          <div class="goal-summary">
            <span>${expired ? 'Expired' : `Works until ${escapeHtml(expires.toLocaleDateString('en-US'))}`}</span>
          </div>
          <div class="goal-actions">
            ${expired ? '' : `<button class="btn shared-copy-btn" data-share-id="${escapeHtml(link.shareId)}">Copy link</button>`}
            <button class="btn goal-delete-btn shared-revoke-btn" data-row-id="${escapeHtml(link.$id)}">${expired ? 'Delete' : 'Revoke'}</button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll<HTMLButtonElement>('.shared-copy-btn').forEach(button => {
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(buildShareUrl(button.dataset.shareId ?? ''));
          button.textContent = 'Copied!';
        } catch (error) {
          console.error('Copy error:', error);
          swal('Oh no!', 'Failed to copy link to clipboard', 'error');
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.shared-revoke-btn').forEach(button => {
      button.addEventListener('click', () => handleRevokeShare(button.dataset.rowId ?? ''));
    });
  } catch (error) {
    console.error('Load shared links error:', error);
    container.innerHTML = '<div class="no-goals-msg">Unable to load shared links.</div>';
  }
}

async function handleRevokeShare(id: string) {
  const willDelete = await swal({
    title: 'Are you sure?',
    text: 'Anyone who has this link will no longer be able to open it.',
    icon: 'warning',
    dangerMode: true,
    closeOnEsc: true,
    buttons: ['No, keep it', 'Yes, remove it!'],
  });
  if (!willDelete) return;

  try {
    await AppwriteDB.deleteSharedDay(id);
    await loadSharedLinks();
  } catch (error) {
    console.error('Revoke share error:', error);
    if (error instanceof Error) {
      swal('Oh no!', 'Failed to remove the link: ' + error.message, 'error');
    }
  }
}

function closeShareModal() {
  getDivById('share-modal').classList.add('hidden');
}

async function copyShareLink() {
  const shareInput = getInputById('share-link-input');

  try {
    await navigator.clipboard.writeText(shareInput.value);
    const copyBtn = document.getElementById('copy-share-link');
    if (copyBtn) {
      const originalText = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = originalText;
      }, 2000);
    }
  } catch (error) {
    console.error('Copy error:', error);
    swal('Oh no!', 'Failed to copy link to clipboard', 'error');
  }
}

// Check for share parameter on page load
async function checkSharedView() {
  const urlParams = new URLSearchParams(window.location.search);
  const shareId = urlParams.get('share');

  if (shareId) {
    showLoading();

    try {
      const sharedDay = await AppwriteDB.getSharedDay(shareId);

      // Set shared view mode
      appState.isSharedView = true;
      appState.sharedData = sharedDay;

      // Parse the date and set as selected date (as local date, not UTC)
      const [year, month, day] = sharedDay.date.split('-').map(Number);
      selectedDate = new Date(year, month - 1, day);
      currentViewDate = new Date(year, month - 1, day);

      // Show shared view banner
      const banner = getDivById('shared-view-banner');
      banner.classList.remove('hidden');
      getDivById('shared-user-name').textContent = sharedDay.userName;
      getDivById('shared-date').textContent = selectedDate.toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });

      // Hide auth section and show app content
      getDivById('auth-buttons').classList.add('hidden');
      getDivById('user-info').classList.add('hidden');
      getDivById('app-content').classList.remove('hidden');

      // Render shared day view
      renderSharedDayView();

      // Apply read-only mode
      applyReadOnlyMode();

      hideLoading();
    } catch (error) {
      hideLoading();
      console.error('Load shared day error:', error);
      swal('Oh no!', 'Failed to load shared day: ' + (error instanceof Error ? error.message : 'Unknown error'), 'error');
    }
  }
}

function renderSharedDayView() {
  if (!appState.sharedData) return;

  updateCurrentDate();

  // Parse food entries
  const foodEntries = parseSharedEntries(appState.sharedData.foodEntries);

  // Clear container
  const container = getDivById('foodCardsContainer');
  container.innerHTML = '';

  if (foodEntries.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">🍽️</div>
        <div>No food items logged yet.</div>
      </div>
    `;
  } else {
    // Group by meal period
    const mealGroups = groupFoodEntriesByMeal(foodEntries);

    // Render each meal group
    mealGroups.forEach(group => {
      renderMealGroup(group);
    });

    setupEditAndDeleteEvents();
    updateTotalCalories();
  }

  // Calculate and display totals
  let totalCalories = 0;
  let totalProtein = 0;
  let totalFat = 0;
  let totalCarbs = 0;
  let totalFiber = 0;

  foodEntries.forEach(entry => {
    totalCalories += entry.calories;
    totalProtein += entry.protein;
    totalFat += entry.fat;
    totalCarbs += entry.carbs;
    totalFiber += entry.fiber;
  });

  getDivById('caloriesCounter').textContent = totalCalories.toString();
  getDivById('proteinValue').textContent = (Math.round(totalProtein * 10) / 10).toString();
  getDivById('fatValue').textContent = (Math.round(totalFat * 10) / 10).toString();
  getDivById('carboValue').textContent = (Math.round(totalCarbs * 10) / 10).toString();
  getDivById('fiberValue').textContent = (Math.round(totalFiber * 10) / 10).toString();

  // Update alkaline level
  updateTotalCalories();

  renderCalendar();
}

function applyReadOnlyMode() {
  // Filtering belongs to the owner's log
  document.querySelectorAll<HTMLButtonElement>('.macro-filter').forEach(button => button.disabled = true);

  // Hide add food section
  const addFoodSection = document.querySelector('.add-food-section');
  if (addFoodSection) {
    addFoodSection.classList.add('read-only-disabled');
  }

  // Hide export section
  const exportSection = document.querySelector('.export-section');
  if (exportSection) {
    exportSection.classList.add('read-only-disabled');
  }

  // Hide edit/delete/copy buttons
  const actionButtons = document.querySelectorAll('.card-actions button');
  actionButtons.forEach(button => {
    (button as HTMLElement).style.display = 'none';
  });

  // Hide calendar navigation
  const calendarSection = document.querySelector('.calendar-section');
  if (calendarSection) {
    calendarSection.classList.add('read-only-disabled');
  }

  // Hide exercise section
  const exerciseSection = document.querySelector('.exercise-section');
  if (exerciseSection) {
    exerciseSection.classList.add('hidden');
  }

  // Hide BMI section
  const bmiSection = document.querySelector('.bmi-section');
  if (bmiSection) {
    bmiSection.classList.add('hidden');
  }
}

