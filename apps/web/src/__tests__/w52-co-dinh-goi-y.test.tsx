/**
 * W52 (anh dặn 16/12/2026): 1) phiếu nhiều dòng kéo xuống không mất ô thêm hàng, tiêu đề cột;
 * 2) mọi ô tìm khi nhập liệu có gợi ý khi gõ (↑ ↓ chọn, Enter lấy).
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { ItemSearch } from '../components/ItemSearch';
import { DocBar } from '../components/StickyKit';
import { SuggestPick } from '../components/Suggest';

afterEach(() => (cleanup(), v.unstubAllGlobals()));

const OPTS = [
  { value: 's1', label: 'Công ty Phụ tùng An Phát', sub: 'NCC001 · 0912000111' },
  { value: 's2', label: 'Cửa hàng Minh Long', sub: 'NCC002' },
  { value: 's3', label: 'VinFast Trading', sub: 'NCC003', keywords: 'MST 0101' },
];

describe('W52: ô chọn có gợi ý khi gõ (SuggestPick)', () => {
  it('gõ không dấu là lọc; Enter lấy dòng đầu; ↓ rồi Enter lấy dòng sau', () => {
    const onChange = v.fn();
    render(<SuggestPick label="Chọn nhà cung cấp" placeholder="Gõ tên" value="" options={OPTS} onChange={onChange} />);
    const box = screen.getByLabelText('Chọn nhà cung cấp');
    fireEvent.focus(box);
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.change(box, { target: { value: 'cua hang' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('s2');

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'n' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(OPTS.filter((o) => /n/i.test(o.label + o.sub))[1]!.value);
  });

  it('tìm cả theo chữ ẩn (MST); dòng "+ Thêm mới" luôn ở cuối', () => {
    const add = v.fn();
    render(<SuggestPick label="Chọn nhà cung cấp" placeholder="Gõ tên" value="s1" options={OPTS} onChange={() => undefined} extra={{ label: '+ Thêm nhà cung cấp mới…', onPick: add }} />);
    const box = screen.getByLabelText('Chọn nhà cung cấp') as HTMLInputElement;
    expect(box.value).toBe('Công ty Phụ tùng An Phát');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '0101' } });
    expect(screen.getAllByRole('option').map((x) => x.textContent)).toEqual([expect.stringContaining('VinFast Trading')]);
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm nhà cung cấp mới…' }));
    expect(add).toHaveBeenCalled();
  });
});

describe('W52: ô tìm hàng của phiếu', () => {
  it('gõ là ra gợi ý; ↓ Enter thêm đúng hàng vào phiếu', async () => {
    v.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({
          rows: [
            { id: 'a', productCode: 'PT0003', name: 'Gương chiếu hậu trái', onHand: '2' },
            { id: 'b', productCode: 'PT0004', name: 'Gương chiếu hậu phải', onHand: '0' },
          ],
        }),
        { status: 200 },
      ),
    );
    const pick = v.fn();
    render(<ItemSearch label="Tìm hàng nhập" placeholder="Tìm" onPick={pick} />);
    const box = screen.getByLabelText('Tìm hàng nhập');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'guong' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ productCode: 'PT0004' }));
  });
});

describe('W52: khung ô thêm hàng dính trên cùng', () => {
  it('DocBar có lớp doc-bar (CSS dính) và ghi chiều cao lên khung cha', async () => {
    const { container } = render(
      <div className="card stack">
        <DocBar>
          <input aria-label="Tìm" />
        </DocBar>
        <div className="inv-table doc-lines" />
      </div>,
    );
    await act(async () => undefined);
    expect(container.querySelector('.card > .doc-bar')).toBeTruthy();
    expect((container.querySelector('.card') as HTMLElement).style.getPropertyValue('--doc-bar-h')).toMatch(/px$/);
  });
});
