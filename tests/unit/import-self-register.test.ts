import { describe, expect, it } from 'vitest';
import { previewPersonnelCsv } from '../../src/utils/csvImportEngine';

const empty = { phones: new Set<string>(), rollcallIds: new Set<string>() };
const HEAD = '手機,姓名,階級,排組,性別,居住地,役別,預計退伍日,初任日,點名簿ID';

describe('名冊匯入：手機留白改由本人開通', () => {
  it('點名簿待新增表格原樣貼上：全部算本人開通，不算錯誤', () => {
    const csv = [HEAD, ',王測一,中尉,連部組,男,,,,,p002', ',李測二,士官長,連部組,男,,,,,p004'].join('\n');
    const pv = previewPersonnelCsv(csv, empty, { defaultOpeningYear: 2027 });
    expect(pv.errorCount).toBe(0);
    expect(pv.okCount).toBe(0);
    expect(pv.selfRegisterCount).toBe(2);
    expect(pv.rows.every((r) => r.status === 'SELF_REGISTER' && r.value === null)).toBe(true);
  });
  it('有填手機但缺必填欄位仍是錯誤；填齊才可匯入', () => {
    const csv = [HEAD, '0912345678,王測一,中尉,連部組,男,,,,,p002', '0912345679,陳測三,中尉,連部組,男,駐地縣市,志願役,2030-01-01,2024-07-01,p003'].join('\n');
    const pv = previewPersonnelCsv(csv, empty, { defaultOpeningYear: 2027 });
    expect(pv.rows.map((r) => r.status)).toEqual(['ERROR', 'OK']);
    expect(pv.selfRegisterCount).toBe(0);
  });
  it('初任日留白（志願役、義務役都一樣）→ 錯誤', () => {
    const csv = [HEAD, '0912345679,陳測三,中尉,連部組,男,駐地縣市,志願役,2030-01-01,,p003', '0912345670,林一,二兵,連部組,男,駐地縣市,義務役,2027-06-01,,p005'].join('\n');
    const pv = previewPersonnelCsv(csv, empty, { defaultOpeningYear: 2027 });
    expect(pv.rows.map((r) => r.status)).toEqual(['ERROR', 'ERROR']);
  });
});
