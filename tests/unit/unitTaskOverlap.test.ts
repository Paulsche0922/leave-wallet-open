import { expect, it } from 'vitest';
import type { UnitTask } from '../../src/types/models';
import { overlappingTasks, taskLabel } from '../../src/utils/unitTaskOverlap';

const t: UnitTask = { id: 'a', title: '連主檢', category: 'MAINTENANCE', startDate: '2027-01-25', endDate: '2027-01-27', note: '' };

it('框到任務任何一天就警告，沒碰到不警告', () => {
  expect(overlappingTasks([t], '2027-01-27', '2027-01-30')).toHaveLength(1);
  expect(overlappingTasks([t], '2027-01-20', '2027-01-25')).toHaveLength(1);
  expect(overlappingTasks([t], '2027-01-26', null)).toHaveLength(1);
  expect(overlappingTasks([t], '2027-01-30', '2027-01-26')).toHaveLength(1);
  expect(overlappingTasks([t], '2027-01-28', '2027-01-31')).toHaveLength(0);
  expect(overlappingTasks([t], null, null)).toHaveLength(0);
  expect(taskLabel(t)).toBe('[裝備保養] 連主檢（1/25～1/27）');
});

it('同一任務存了兩次，警告只列一次', () => {
  expect(overlappingTasks([t, { ...t, id: 'b' }], '2027-01-26', null)).toHaveLength(1);
  expect(overlappingTasks([t, { ...t, id: 'b', title: '別的任務' }], '2027-01-26', null)).toHaveLength(2);
});
