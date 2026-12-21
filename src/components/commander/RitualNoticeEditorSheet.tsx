import { Plus } from 'lucide-react';
import { INDIGENOUS_TRIBES, type IndigenousTribe } from '../../constants/indigenousTribes';
import { Button, Field, Input, Notice, Select, Sheet } from '../ui';

interface Props {
  open: boolean;
  onClose: () => void;
  edYear: string;
  onChangeEdYear: (v: string) => void;
  edPubDate: string;
  setEdPubDate: (v: string) => void;
  edTitle: string;
  setEdTitle: (v: string) => void;
  edDocNo: string;
  setEdDocNo: (v: string) => void;
  edIsAmend: boolean;
  setEdIsAmend: (v: boolean) => void;
  edAmendNote: string;
  setEdAmendNote: (v: string) => void;
  rowTribe: IndigenousTribe;
  setRowTribe: (v: IndigenousTribe) => void;
  rowName: string;
  setRowName: (v: string) => void;
  rowStart: string;
  setRowStart: (v: string) => void;
  rowEnd: string;
  setRowEnd: (v: string) => void;
  onAddTribeRow: () => void;
  edTable: string;
  setEdTable: (v: string) => void;
  msg: { tone: 'green' | 'amber' | 'red'; text: string } | null;
  busy: boolean;
  onSave: () => void;
}

export function RitualNoticeEditorSheet(p: Props) {
  return (
    <Sheet open={p.open} title="假參登錄／更正核對原民會歲時祭儀公告" onClose={p.onClose}>
      <div className="space-y-3" data-testid="ritual-editor-sheet">
        <Notice tone="blue">
          請由假參依原民會歲時祭儀專區正式公告或重行更正函，按<b>年度與族別</b>人工填入（亦支援直接貼入多行 <code>族別,祭儀名稱,起日,迄日</code>）。公告登錄或更正不會改動既有已核准之休假紀錄。
        </Notice>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label="適用公告年度">
            <Input aria-label="核對公告年度" inputMode="numeric" value={p.edYear} onChange={(e) => p.onChangeEdYear(e.target.value)} />
          </Field>
          <Field label="發文／公告日期">
            <Input aria-label="核對公告發文日" type="date" value={p.edPubDate} onChange={(e) => p.setEdPubDate(e.target.value)} />
          </Field>
        </div>

        <Field label="公告標題">
          <Input aria-label="核對公告標題" value={p.edTitle} onChange={(e) => p.setEdTitle(e.target.value)} />
        </Field>
        <Field label="發文字號（選填）">
          <Input aria-label="核對發文字號" value={p.edDocNo} onChange={(e) => p.setEdDocNo(e.target.value)} placeholder="例：原民綜字第1160012345號" />
        </Field>

        <label className="flex items-center gap-2 text-sm font-semibold text-stone-800">
          <input type="checkbox" checked={p.edIsAmend} onChange={(e) => p.setEdIsAmend(e.target.checked)} />
          此筆為同年度「修正／重行公告（更正）」
        </label>
        {p.edIsAmend && (
          <Field label="更正摘要說明">
            <Input aria-label="核對更正說明" value={p.edAmendNote} onChange={(e) => p.setEdAmendNote(e.target.value)} placeholder="例：更正賽夏族巴斯達隘放假起訖日期" />
          </Field>
        )}

        <div className="space-y-2.5 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200" data-testid="ritual-tribe-row-builder">
          <div className="text-xs font-black text-stone-800">依族別逐筆填入祭儀日期</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="ritual-tribe-row-grid">
            <Field label="選擇原住民族別（法定 17 族）">
              <Select aria-label="登錄原住民族別" value={p.rowTribe} onChange={(e) => p.setRowTribe(e.target.value as IndigenousTribe)}>
                {INDIGENOUS_TRIBES.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label="祭儀名稱">
              <Input aria-label="登錄祭儀名稱" value={p.rowName} onChange={(e) => p.setRowName(e.target.value)} placeholder="例：malalikid 豐年祭" />
            </Field>
            <Field label="放假起日">
              <Input aria-label="登錄放假起日" type="date" value={p.rowStart} onChange={(e) => p.setRowStart(e.target.value)} />
            </Field>
            <Field label="放假迄日">
              <Input aria-label="登錄放假迄日" type="date" value={p.rowEnd} onChange={(e) => p.setRowEnd(e.target.value)} />
            </Field>
          </div>
          <Button variant="secondary" className="w-full !py-2 !text-xs" onClick={p.onAddTribeRow}>
            <Plus size={14} />加入此族別祭儀至本年度明細
          </Button>
        </div>

        <Field label="本年度各族歲時祭儀放假日期明細（每行一筆：族別,祭儀名稱,起日,迄日）">
          <textarea
            aria-label="祭儀日期明細"
            rows={5}
            value={p.edTable}
            onChange={(e) => p.setEdTable(e.target.value)}
            placeholder={'阿美族,malalikid 豐年祭,2027-07-01,2027-10-06\n卑南族,\'amiyan 年祭,2027-12-15,2028-01-05'}
            className="w-full rounded-xl border border-stone-300 bg-white p-2.5 font-mono text-xs"
          />
        </Field>
        {p.msg && <Notice tone={p.msg.tone}>{p.msg.text}</Notice>}
        <Button className="w-full" disabled={p.busy} onClick={p.onSave}>
          {p.busy ? '寫入中…' : '核對無誤，確認發布公告'}
        </Button>
      </div>
    </Sheet>
  );
}
