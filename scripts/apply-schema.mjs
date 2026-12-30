#!/usr/bin/env node
// Applies the column limits and indexes the app relies on. Safe to run again: it only
// changes what differs. See scripts/apply-schema.md.
//
// Usage: node --env-file=schema.env scripts/apply-schema.mjs         reports what would change
//        node --env-file=schema.env scripts/apply-schema.mjs --yes   applies it
import { createClient } from './backup/appwrite.mjs';

// [min, max] per numeric column. Keep in step with the inputs in index.html.
// `optional` also stops requiring the column, so that the field can be left empty.
const macro = { range: [0, 10000] };
const goal = { range: [0, 10000], optional: true };

// The table IDs are the same in the dev and production projects
const TABLES = {
  '684b38e300336fc605dc': { // food entries
    columns: {
      grams: { range: [1, 10000] },
      calories: { range: [0, 100000] },
      protein: macro, fat: macro, carbs: macro, fiber: macro,
    },
  },
  '684c75140026689fe603': { // user settings and goals
    columns: {
      caloriesGoal: { range: [0, 100000] },
      proteinGoal: goal, fatGoal: goal, carboGoal: goal, fiberGoal: goal,
      bodyWeight: { range: [1, 500] },
      height: { range: [30, 300] },
      // The widest the two limits above can produce
      bmi: { range: [0, 6000] },
    },
  },
  exercise_entries: {
    columns: {
      duration: { range: [0, 1440] },
      calories: { range: [0, 20000] },
      distance: { range: [0, 1000] },
    },
  },
  '6ae7b9a600297b74e56c': { // regular items
    columns: { grams: { range: [1, 10000] } },
    indexes: { userId: ['userId'] },
  },
  shareddays: {
    indexes: { userId: ['userId'] },
  },
};

// Appwrite calls the column type "double" but its endpoint "float"
const ENDPOINTS = { integer: 'integer', double: 'float' };

async function main() {
  const apply = process.argv.includes('--yes');
  const client = createClient();
  const existing = await client.listAll(client.tables, 'tables');
  const changes = [];
  let badRows = 0;

  for (const [tableId, wanted] of Object.entries(TABLES)) {
    const table = existing.find(t => t.$id === tableId);
    if (!table) throw new Error(`No table ${tableId} in project ${client.projectId}`);
    const path = `${client.tables}/${tableId}`;
    const columns = Object.entries(wanted.columns ?? {});
    const rows = columns.length ? await client.listAll(`${path}/rows`, 'rows') : [];

    for (const [key, { range: [min, max], optional }] of columns) {
      const column = table.columns.find(c => c.key === key);
      const endpoint = ENDPOINTS[column?.type];
      if (!endpoint) throw new Error(`${table.name}.${key} is not a numeric column`);

      // An update revalidates the whole row, so a bad value would make its row read-only
      for (const row of rows) {
        if (row[key] != null && (row[key] < min || row[key] > max)) {
          console.log(`Out of range: ${table.name} row ${row.$id}, ${key} = ${row[key]}`);
          badRows++;
        }
      }

      const required = optional ? false : column.required;
      if (column.min === min && column.max === max && column.required === required) continue;
      changes.push({
        label: `${table.name}.${key}: ${min} to ${max}${required === column.required ? '' : ', optional'}`,
        run: () => client.request('PATCH', `${path}/columns/${endpoint}/${key}`,
          { required, min, max, default: required ? null : column.default ?? null }),
      });
    }

    for (const [key, indexed] of Object.entries(wanted.indexes ?? {})) {
      const covered = table.indexes.some(index => index.columns[0] === indexed[0]);
      if (covered) continue;
      changes.push({
        label: `${table.name}: index on ${indexed.join(', ')}`,
        run: () => client.request('POST', `${path}/indexes`, { key, type: 'key', columns: indexed }),
      });
    }
  }

  console.log(`Project ${client.projectId}: ${changes.length} changes`);
  for (const change of changes) console.log(`  ${change.label}`);

  if (badRows) throw new Error(`Fix the ${badRows} out of range values first. Nothing was changed.`);
  if (!apply) {
    console.log('Nothing was changed. Add --yes to apply.');
    return;
  }
  for (const change of changes) {
    await change.run();
    console.log(`Applied ${change.label}`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
