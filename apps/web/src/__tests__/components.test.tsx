import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { CopySheet } from '../components/CopySheet';
import { DmsStatusBadge } from '../components/DmsStatusBadge';
import { PasteTable, type PasteResult } from '../components/PasteTable';
import { ScanInput } from '../components/ScanInput';

afterEach(cleanup);

describe('CopySheet', () => {
  it('nhãn lấy từ Từ điển trường, bấm Chép ghi vào bộ nhớ tạm', async () => {
    const write = v.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    render(<CopySheet items={[{ field: 'customerName', value: 'Nguyễn Văn A' }, { field: 'customerPhone', value: '' }]} />);
    expect(screen.getByText('Tên khách hàng')).toBeTruthy();
    const buttons = screen.getAllByRole('button');
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(buttons[0]!);
    await screen.findByText('Đã chép');
    expect(write).toHaveBeenCalledWith('Nguyễn Văn A');
  });
});

describe('DmsStatusBadge', () => {
  it('hiện chữ DMS nguyên văn', () => {
    render(<DmsStatusBadge dmsStatus="Hoàn thành thanh toán" storeStatus="Đã thu" />);
    expect(screen.getByText('DMS: Hoàn thành thanh toán')).toBeTruthy();
    expect(screen.getByText('Đã thu')).toBeTruthy();
  });
});

describe('PasteTable', () => {
  it('đọc bảng dán theo tên cột, báo cột thiếu', () => {
    let got: PasteResult<'no' | 'amt' | 'note'> | null = null;
    render(<PasteTable want={{ no: ['Số chứng từ'], amt: ['Số tiền'], note: ['Ghi chú'] }} required={['no', 'amt']} onParsed={(r) => (got = r)} />);
    fireEvent.change(screen.getByLabelText('Dán bảng'), { target: { value: 'Số chứng từ\tSố tiền\nA1\t1.000\n\nA2\t2.000' } });
    expect(got!.rows).toHaveLength(2);
    expect(got!.missing).toEqual(['note']);
    expect(screen.getByText(/2 dòng đọc được · Thiếu cột: Ghi chú/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Dán bảng'), { target: { value: 'linh tinh' } });
    expect(got).toBeNull();
  });
});

describe('ScanInput', () => {
  it('gõ tay + Enter: nhận mã đã chuẩn hóa; số khung sai thì báo', () => {
    const on = v.fn();
    render(<ScanInput mode="vin" onScan={on} />);
    const input = screen.getByPlaceholderText(/Gõ hoặc dán mã/);
    fireEvent.change(input, { target: { value: 'rpxab12345678901c' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(on).toHaveBeenCalledWith('RPXAB12345678901C');
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(on).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toMatch(/17 ký tự/);
  });
});
