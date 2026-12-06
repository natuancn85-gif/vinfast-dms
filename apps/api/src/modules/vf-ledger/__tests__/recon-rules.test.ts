import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { draftAnswer, parseReconPaste, reconcile, type PmItem } from '../services/recon-rules.js';

const it_ = (key: string, net: number, group: PmItem['group'] = 'vehicle', inPeriod = true): PmItem => ({ key, refs: key.split(','), net: new Decimal(net), inPeriod, group, docNos: [`PM-${key}`] });

describe('T13: đối soát', () => {
  it('đọc bảng dán Nợ/Có, bỏ dòng tổng, báo dòng số sai', () => {
    const p = parseReconPaste('Số chứng từ\tNgày chứng từ\tDiễn giải\tPhát sinh nợ\tPhát sinh có\nDO1\t01/11/2026\tXe\t50.000.000\t\nTT1\t05/11/2026\tTrả\t\t20.000.000\nDO9\t\t\tabc\t\nTổng cộng\t\t\t50.000.000\t20.000.000');
    expect(p.lines.map((l) => [l.ref, l.net.toFixed(0)])).toEqual([
      ['DO1', '50000000'],
      ['TT1', '-20000000'],
    ]);
    expect(p.errors.map((e) => e.rowNo)).toEqual([4]);
    expect(() => parseReconPaste('a\tb\n1\t2')).toThrow(/Số chứng từ/);
  });

  it('khớp, lệch, chỉ VinFast có, chỉ đại lý có; DO gộp so tổng', () => {
    const vf = parseReconPaste('Số chứng từ\tSố tiền\nDO1\t50.000.000\nDO2\t1.000.000\nDO3\t2.000.000\nDOX\t700\nTT1\t-20.000.000').lines;
    const pm = [it_('DO1', 50_000_000), it_('DO2,DO3', 3_000_000), it_('TT1', -19_000_000), it_('DO7', 4_000_000), it_('DO8', 1, 'parts'), it_('DO9', 5, 'vehicle', false)];
    const r = reconcile(vf, pm, 'vehicle');
    expect(r.lines.map((l) => [l.ref, l.result])).toEqual([
      ['DO1', 'match'],
      ['DO2', 'match'],
      ['DO3', 'match'],
      ['DOX', 'vf_only'],
      ['TT1', 'diff'],
      ['DO7', 'pm_only'],
    ]);
    expect(r.agreeAll).toBe(false);
    const a = draftAnswer(r);
    expect(a.split('\n')[0]).toBe('Không đồng ý. Số theo sổ đại lý: 38.000.000; VinFast: 33.000.700.');
    expect(a).toContain('TT1: Theo sổ đại lý -19.000.000, VinFast -20.000.000, lệch -1.000.000');
    const ok = reconcile(vf.slice(0, 1), [it_('DO1', 50_000_000)], 'vehicle');
    expect(draftAnswer(ok)).toBe('Đồng ý. Số theo sổ đại lý: 50.000.000.');
  });
});
