/**
 * W51 (tiêu chí 2.2, 5.6): in hóa đơn khổ 58 mm, 80 mm (máy in nhiệt), A5, A4.
 * Số liệu lấy từ máy chủ (`/reports/invoices/:kind/:id/print`), cùng nguồn với màn Hóa đơn và sổ: bản in khớp từng đồng.
 * Khổ giấy chọn một lần, nhớ trên máy (localStorage). Mở bằng đường dẫn `/print/<goods|vehicle|workshop>/<id>`.
 */
import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, ErrorBox, Loading, Page } from '../components/ui';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { useApi } from '../lib/use-api';
import { Link } from '../lib/router';
import { useSession } from '../lib/session';

export const PAPER_SIZES = [
  ['58', '58 mm (máy in nhiệt nhỏ)'],
  ['80', '80 mm (máy in nhiệt)'],
  ['A5', 'A5'],
  ['A4', 'A4'],
] as const;
export type Paper = (typeof PAPER_SIZES)[number][0];
const PAPER_KEY = 'vin.print.paper';
/** Khổ trang cho @page: giấy cuộn cao tự động theo nội dung. */
export const PAGE_CSS: Record<Paper, string> = { '58': '58mm auto', '80': '80mm auto', A5: 'A5', A4: 'A4' };

interface PrintLine {
  code: string;
  name: string;
  qty: string;
  unitPrice: string;
  discount: string;
  amount: string;
  vatRate: number;
}
export interface PrintData {
  kind: 'goods' | 'vehicle' | 'workshop';
  title: string;
  no: string;
  at: string;
  status: string;
  company: { name: string; taxCode: string; address: string | null };
  branch: { name: string; code: string };
  customer: { name: string; phone: string | null; address: string | null } | null;
  seller: string | null;
  extra: { label: string; value: string }[];
  lines: PrintLine[];
  gross: string;
  discount: string;
  vat: { rate: number; net: string; vat: string }[];
  total: string;
  paid: { method: 'cash' | 'bank'; amount: string; ref: string | null }[];
  paidTotal: string;
  financed: string;
  due: string;
  invoiceNo: string | null;
  note: string | null;
}

const readPaper = (): Paper => {
  const v = localStorage.getItem(PAPER_KEY);
  return PAPER_SIZES.some(([p]) => p === v) ? (v as Paper) : '80';
};

/** Phần giấy in: dùng được riêng (test, xem trước). */
export function Receipt({ d, paper }: { d: PrintData; paper: Paper }) {
  const roll = paper === '58' || paper === '80';
  const cancelled = d.status === 'cancelled';
  return (
    <div className={`receipt receipt--${paper}`} data-paper={paper}>
      <header className="receipt__head">
        <strong>{d.company.name}</strong>
        <div>{d.branch.name}</div>
        {d.company.address && <div>{d.company.address}</div>}
        <div>MST: {d.company.taxCode}</div>
      </header>
      <h1 className="receipt__title">{d.title}</h1>
      {cancelled && <p className="receipt__void">ĐÃ HỦY</p>}
      <div className="receipt__meta">
        <div>
          Số: <strong>{d.no}</strong>
        </div>
        <div>Ngày: {fmtDateTime(d.at)}</div>
        {d.seller && <div>Người bán: {d.seller}</div>}
        {d.customer && (
          <div>
            Khách: {d.customer.name}
            {d.customer.phone ? ` · ${d.customer.phone}` : ''}
          </div>
        )}
        {!roll && d.customer?.address && <div>Địa chỉ: {d.customer.address}</div>}
        {d.extra.map((x) => (
          <div key={x.label}>
            {x.label}: {/^\d+$/.test(x.value) ? fmtMoney(x.value) : x.value}
          </div>
        ))}
        {d.invoiceNo && <div>Số HĐĐT: {d.invoiceNo}</div>}
      </div>
      <table className="receipt__lines">
        <thead>
          <tr>
            <th>Hàng</th>
            <th className="num">SL</th>
            {!roll && <th className="num">Đơn giá</th>}
            {!roll && <th className="num">Giảm</th>}
            <th className="num">Thành tiền</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <td>
                {l.name}
                {roll && (
                  <div className="receipt__sub">
                    {fmtMoney(l.unitPrice)}
                    {l.discount !== '0' ? ` − ${fmtMoney(l.discount)}` : ''}
                  </div>
                )}
                {!roll && <div className="receipt__sub">{l.code}</div>}
              </td>
              <td className="num">{fmtQty(l.qty)}</td>
              {!roll && <td className="num">{fmtMoney(l.unitPrice)}</td>}
              {!roll && <td className="num">{l.discount !== '0' ? fmtMoney(l.discount) : ''}</td>}
              <td className="num">{fmtMoney(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="receipt__sum">
        <dt>Tiền hàng</dt>
        <dd>{fmtMoney(d.gross)}</dd>
        {d.discount !== '0' && (
          <>
            <dt>Giảm giá</dt>
            <dd>−{fmtMoney(d.discount)}</dd>
          </>
        )}
        <dt className="receipt__total">Tổng cộng</dt>
        <dd className="receipt__total" data-testid="print-total">
          {fmtMoney(d.total)}
        </dd>
        {d.vat.map((v) => (
          <span key={v.rate} className="receipt__vat">
            <dt>
              Gồm thuế GTGT {v.rate}% (trên {fmtMoney(v.net)})
            </dt>
            <dd>{fmtMoney(v.vat)}</dd>
          </span>
        ))}
        {d.paid.map((p, i) => (
          <span key={i}>
            <dt>{p.method === 'cash' ? 'Tiền mặt' : `Chuyển khoản${p.ref ? ` (${p.ref})` : ''}`}</dt>
            <dd>{fmtMoney(p.amount)}</dd>
          </span>
        ))}
        {d.financed !== '0' && (
          <>
            <dt>Trả góp</dt>
            <dd>{fmtMoney(d.financed)}</dd>
          </>
        )}
        {d.due !== '0' && (
          <>
            <dt>Còn nợ</dt>
            <dd>{fmtMoney(d.due)}</dd>
          </>
        )}
      </dl>
      {d.note && <p className="receipt__note">{d.note}</p>}
      <p className="receipt__thanks">Cảm ơn quý khách!</p>
    </div>
  );
}

export function PrintInvoice({ kind, id }: { kind: string; id: string }) {
  const r = useApi<PrintData>(`/reports/invoices/${kind}/${id}/print`);
  const [paper, setPaper] = useState<Paper>(readPaper);
  useEffect(() => {
    localStorage.setItem(PAPER_KEY, paper);
    // W51 vòng 7 (1.31): CSP cấm thẻ <style> chèn thêm; khổ giấy đặt bằng bảng kiểu dựng trong mã (CSSOM), CSP cho phép.
    if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`@page { size: ${PAGE_CSS[paper]}; margin: ${paper === '58' || paper === '80' ? '2mm' : '10mm'}; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet);
    };
  }, [paper]);
  return (
    <Page title="In hóa đơn">
      <div className="print-bar no-print">
        <div className="seg" role="radiogroup" aria-label="Khổ giấy">
          {PAPER_SIZES.map(([p, label]) => (
            <button key={p} type="button" role="radio" aria-checked={paper === p} className={`seg__btn${paper === p ? ' on' : ''}`} onClick={() => setPaper(p)}>
              {label}
            </button>
          ))}
        </div>
        <Button onClick={() => window.print()} disabled={!r.data}>
          <Printer size={16} aria-hidden /> In
        </Button>
      </div>
      {r.error && <ErrorBox error={r.error} />}
      {!r.data && !r.error && <Loading />}
      {r.data && <Receipt d={r.data} paper={paper} />}
    </Page>
  );
}

/** Nút "In hóa đơn" ở màn chi tiết (chỉ hiện khi có quyền xem hóa đơn). */
export function PrintLink({ kind, id }: { kind: PrintData['kind']; id: string }) {
  const { can } = useSession();
  if (!can('invoice.view')) return null;
  return (
    <Link to={`/print/${kind}/${id}`} className="print-link">
      <Printer size={16} aria-hidden /> In hóa đơn
    </Link>
  );
}
