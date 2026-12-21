import { describe, expect, it } from 'vitest';
import { DEPARTMENT_ORDER, correctDepartment } from '../../src/utils/departmentOrder';

describe('班組打錯字自動改正', () => {
  it.each([
    ['弟四班', '第四班'], ['笫四班', '第四班'], ['第4班', '第四班'], ['跑 ４ 班', '第四班'], ['四班', '第四班'], ['第四班', '第四班'],
    ['通訊班', '通信班'], ['后勤班', '後勤班'], ['勤務', '勤務組'], ['一排', '第一排'], ['連部', '連部組'],
  ])('%s → %s', (raw, want) => expect(correctDepartment(raw)).toBe(want));
  it('正確的不動；分不出來或名單外的照原樣', () => {
    for (const d of DEPARTMENT_ORDER) expect(correctDepartment(d)).toBe(d);
    for (const d of ['第九班', '炊事班', '通信一班', '班', '彈藥班', '']) expect(correctDepartment(d)).toBe(d);
  });
});
