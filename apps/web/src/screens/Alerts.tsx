/** Bảng lệch (T14): mọi cảnh báo của chi nhánh theo nhóm, đỏ trước, lâu trước. Bấm nhóm để lọc. */
import { useState } from 'react';
import { AlertList } from '../components/AlertList';
import { ChipPick, FilterGroup, ListLayout, SearchBar, matchText } from '../components/ListKit';
import { Button, ErrorBox, Loading, Page } from '../components/ui';
import type { Board } from '../lib/types';
import { useApi } from '../lib/use-api';

export function Alerts() {
  const [area, setArea] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [snoozed, setSnoozed] = useState(false);
  // Tổng theo nhóm luôn lấy không lọc nhóm, để chip vẫn đủ.
  const all = useApi<Board>('/alerts', { status, snoozed: snoozed ? '1' : '' });
  const list = useApi<Board>('/alerts', { area, severity, status, snoozed: snoozed ? '1' : '' });
  const sum = all.data?.summary;

  const [text, setText] = useState('');
  const items = (list.data?.items ?? []).filter((a) => matchText(text, [a.title, a.message, a.code, a.dmsRef, a.areaName, a.assignee]));
  return (
    <Page title="Bảng lệch">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <ChipPick
                options={
                  [
                    ['open', 'Đang mở'],
                    ['resolved', 'Đã xử lý'],
                  ] as const
                }
                value={status}
                onChange={setStatus}
              />
              <label className="row small">
                <input type="checkbox" checked={snoozed} onChange={(e) => setSnoozed(e.target.checked)} /> Gồm cả đang tạm ẩn
              </label>
            </FilterGroup>
            <FilterGroup title="Mức">
              <ChipPick
                options={
                  [
                    ['', 'Mọi mức'],
                    ['red', `Đỏ${sum && status === 'open' ? ` (${sum.red})` : ''}`],
                    ['yellow', `Vàng${sum && status === 'open' ? ` (${sum.yellow})` : ''}`],
                  ] as const
                }
                value={severity}
                onChange={setSeverity}
              />
            </FilterGroup>
            <FilterGroup title="Nhóm">
              <div className="radio-list">
                <label>
                  <input type="radio" name="al-area" checked={area === ''} onChange={() => setArea('')} /> Tất cả
                </label>
                {sum?.areas.map((a) => (
                  <label key={a.area}>
                    <input type="radio" name="al-area" checked={area === a.area} onChange={() => setArea(a.area)} /> {a.name}{' '}
                    {a.red > 0 && <span className="sev-red-text">{a.red}</span>}
                    {a.yellow > 0 && <span className="sev-yellow-text"> {a.yellow}</span>}
                  </label>
                ))}
              </div>
            </FilterGroup>
          </>
        }
        search={<SearchBar label="Tìm cảnh báo" placeholder="Theo nội dung, mã cảnh báo, số khung, mã DMS, người được giao…" value={text} onChange={setText} />}
        actions={
          <Button kind="secondary" onClick={() => (all.reload(), list.reload())}>
            Tải lại
          </Button>
        }
      >
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.data && <p className="small muted">{items.length} cảnh báo</p>}
        {list.loading && !list.data ? <Loading /> : list.data && <AlertList alerts={items} />}
      </ListLayout>
    </Page>
  );
}
