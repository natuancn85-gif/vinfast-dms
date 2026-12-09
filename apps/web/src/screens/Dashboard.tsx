/**
 * W26 — 1. Tổng quan (anh dặn: tổng quan về bán xe, đồ, nhân viên bán, chi nhánh; tham khảo trang Tổng quan app kiot-dvnn).
 * Cẩm nang UI: một câu hỏi "bán được bao nhiêu?" → số doanh thu to nhất trên cùng; vài dòng phụ (từ đâu ra, theo ngày);
 * phần còn lại (chi nhánh, nhân viên, loại xe, kho) thu gọn sau ›.
 */
import { useState } from 'react';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';
import { useSession } from '../lib/session';
import { fmtMoney } from '../lib/format';
import { ErrorBox, Hero, ListRow, Loading, More, Page } from '../components/ui';

export interface DashboardData {
  range: { from: string; to: string };
  kpis: {
    vehiclesOrdered: number;
    vehiclesDelivered: number;
    vehicleRevenue: string;
    goodsRevenue: string;
    posCount: number;
    workshopRevenue: string;
    workshopCount: number;
    cashIn: string;
    bankIn: string;
    openAlerts: number;
    vehiclesInStock: number;
  };
  daily: { day: string; vehicle: string; goods: string; workshop: string }[];
  byBranch: { id: string; name: string; vehicles: number; vehicle: string; goods: string; workshop: string }[];
  bySeller: { id: string; name: string; vehicles: number; vehicle: string; goods: string }[];
  byModel: { model: string; color: string | null; count: number; vehicle: string }[];
  stockByModel: { model: string; count: number }[];
}

const vnDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export function periodRange(kind: 'today' | '7d' | 'month' | 'lastMonth', now = new Date()): { from: string; to: string } {
  const today = vnDay(now);
  if (kind === 'today') return { from: today, to: today };
  if (kind === '7d') return { from: vnDay(new Date(now.getTime() - 6 * 86400_000)), to: today };
  const [y, m] = today.split('-').map(Number) as [number, number];
  if (kind === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const mm = String(pm).padStart(2, '0');
  return { from: `${py}-${mm}-01`, to: `${py}-${mm}-${last}` };
}

const PERIODS = [
  { k: 'today', label: 'Hôm nay' },
  { k: '7d', label: '7 ngày' },
  { k: 'month', label: 'Tháng này' },
  { k: 'lastMonth', label: 'Tháng trước' },
] as const;

const n = (s: string) => Number(s) || 0;
/** 12.500.000 → "12,5 tr" cho ô nhỏ trên biểu đồ. */
const short = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(1).replace('.', ',')} tỷ` : v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} tr` : v ? `${Math.round(v / 1000)}k` : '0');

export function Dashboard() {
  const { branch, branches } = useSession();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['k']>('month');
  const [all, setAll] = useState(false);
  const range = periodRange(period);
  const r = useApi<DashboardData>('/reports/dashboard', { ...range, ...(all ? { all: '1' } : {}) });
  const d = r.data;
  return (
    <Page
      title="Tổng quan bán hàng"
      actions={
        <div className="row">
          <div className="chips" style={{ margin: 0 }}>
            {PERIODS.map((p) => (
              <button key={p.k} type="button" className={`chip${period === p.k ? ' on' : ''}`} onClick={() => setPeriod(p.k)}>
                {p.label}
              </button>
            ))}
          </div>
          {branches.length > 1 && (
            <select className="input" style={{ width: 'auto' }} aria-label="Chi nhánh" value={all ? 'all' : 'one'} onChange={(e) => setAll(e.target.value === 'all')}>
              <option value="one">{branch?.name}</option>
              <option value="all">Tất cả chi nhánh</option>
            </select>
          )}
        </div>
      }
    >
      <ErrorBox error={r.error} onRetry={r.reload} />
      {!d && r.loading && <Loading />}
      {d && <DashboardBody d={d} periodLabel={PERIODS.find((p) => p.k === period)!.label.toLowerCase()} />}
    </Page>
  );
}

export function DashboardBody({ d, periodLabel = 'trong kỳ' }: { d: DashboardData; periodLabel?: string }) {
  const k = d.kpis;
  const total = n(k.vehicleRevenue) + n(k.goodsRevenue) + n(k.workshopRevenue);
  const max = Math.max(1, ...d.daily.map((x) => n(x.vehicle) + n(x.goods) + n(x.workshop)));
  const maxSeller = Math.max(1, ...d.bySeller.map((s) => s.vehicles));
  const cashTotal = String(n(k.cashIn) + n(k.bankIn));
  return (
    <>
      {/* Câu hỏi của màn: cửa hàng bán được bao nhiêu? Câu trả lời to nhất, nằm trên cùng. */}
      <div className="card">
        <Hero label={`Doanh thu ${periodLabel}`} money={String(total)} sub={`${k.vehiclesOrdered} xe bán · đã thu về ${fmtMoney(cashTotal)}`} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Từ đâu ra</h2>
          <div className="list">
            <ListRow icon="scooter" title="Xe bán (chốt đơn)" sub={`Đã giao ${k.vehiclesDelivered} xe`} value={`${k.vehiclesOrdered} xe`} />
            <ListRow icon="money" title="Doanh thu xe" sub="Giá bán sau giảm" value={fmtMoney(k.vehicleRevenue)} />
            <ListRow icon="cart" title="Đồ, phụ tùng" sub={`Đồ bán kèm xe và ${k.posCount} hóa đơn bán lẻ`} value={fmtMoney(k.goodsRevenue)} />
            <ListRow icon="wrench" title="Sửa chữa" sub={`${k.workshopCount} lệnh đã đóng`} value={fmtMoney(k.workshopRevenue)} />
            <ListRow icon="money" title="Tiền đã thu về" sub={`Tiền mặt ${fmtMoney(k.cashIn)} · ngân hàng ${fmtMoney(k.bankIn)}`} value={fmtMoney(cashTotal)} />
            <ListRow icon="box" title="Xe còn trong kho" sub={k.openAlerts ? `${k.openAlerts} chỗ lệch cần xem` : 'Không có chỗ lệch nào'} value={`${k.vehiclesInStock} xe`} to="/stock" />
          </div>
        </div>

        <div className="card">
          <div className="row">
            <h2 style={{ flex: 1, margin: 0 }}>Theo ngày</h2>
            <div className="legend">
              <span>
                <i className="bar-veh" />
                Xe
              </span>
              <span>
                <i className="bar-goods" />
                Đồ, phụ tùng
              </span>
              <span>
                <i className="bar-ws" />
                Sửa chữa
              </span>
            </div>
          </div>
          <div className="bars" role="img" aria-label="Biểu đồ doanh thu theo ngày">
            {d.daily.map((x) => {
              const sum = n(x.vehicle) + n(x.goods) + n(x.workshop);
              return (
                <div key={x.day} className="bar" style={{ height: `${Math.max(2, (sum / max) * 100)}%` }} title={`${x.day.slice(8)}/${x.day.slice(5, 7)}: ${fmtMoney(String(sum))}`}>
                  {sum > 0 && (
                    <>
                      <span className="bar-veh" style={{ height: `${(n(x.vehicle) / sum) * 100}%` }} />
                      <span className="bar-goods" style={{ height: `${(n(x.goods) / sum) * 100}%` }} />
                      <span className="bar-ws" style={{ height: `${(n(x.workshop) / sum) * 100}%` }} />
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="bar-axis">
            {d.daily.map((x, i) => (
              <span key={x.day}>{d.daily.length <= 10 || i % Math.ceil(d.daily.length / 10) === 0 ? `${x.day.slice(8)}/${x.day.slice(5, 7)}` : ''}</span>
            ))}
          </div>
          {d.daily.length <= 1 && <p className="small muted">Hôm nay: {short(total)}</p>}
        </div>
      </div>

      {/* Phần còn lại thu gọn, bấm › để xem. */}
      <div className="card">
        <More title="Theo chi nhánh">
          <table className="mini">
            <thead>
              <tr>
                <th>Chi nhánh</th>
                <th className="num">Số xe</th>
                <th className="num">Doanh thu xe</th>
                <th className="num">Đồ, phụ tùng</th>
                <th className="num">Sửa chữa</th>
              </tr>
            </thead>
            <tbody>
              {d.byBranch.map((b) => (
                <tr key={b.id}>
                  <td>{b.name}</td>
                  <td className="num">{b.vehicles}</td>
                  <td className="num">{fmtMoney(b.vehicle)}</td>
                  <td className="num">{fmtMoney(b.goods)}</td>
                  <td className="num">{fmtMoney(b.workshop)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </More>
        <More title="Nhân viên bán">
          {d.bySeller.length === 0 ? (
            <p className="muted small">Chưa có đơn trong kỳ.</p>
          ) : (
            <table className="mini">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th className="num">Số xe</th>
                  <th className="num">Doanh thu xe</th>
                  <th className="num">Đồ bán kèm</th>
                </tr>
              </thead>
              <tbody>
                {d.bySeller.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.name}
                      <div className="hbar">
                        <span style={{ width: `${(s.vehicles / maxSeller) * 100}%` }} />
                      </div>
                    </td>
                    <td className="num">{s.vehicles}</td>
                    <td className="num">{fmtMoney(s.vehicle)}</td>
                    <td className="num">{fmtMoney(s.goods)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </More>
        <More title="Loại xe bán chạy">
          {d.byModel.length === 0 ? (
            <p className="muted small">Chưa có xe bán trong kỳ.</p>
          ) : (
            <table className="mini">
              <thead>
                <tr>
                  <th>Loại xe</th>
                  <th>Màu</th>
                  <th className="num">Số xe</th>
                  <th className="num">Doanh thu</th>
                </tr>
              </thead>
              <tbody>
                {d.byModel.map((m) => (
                  <tr key={`${m.model}|${m.color}`}>
                    <td>{m.model}</td>
                    <td>{m.color}</td>
                    <td className="num">{m.count}</td>
                    <td className="num">{fmtMoney(m.vehicle)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </More>
        <More title="Xe còn trong kho theo loại">
          {d.stockByModel.length === 0 ? (
            <p className="muted small">Kho xe đang trống.</p>
          ) : (
            <table className="mini">
              <thead>
                <tr>
                  <th>Loại xe</th>
                  <th className="num">Số xe</th>
                </tr>
              </thead>
              <tbody>
                {d.stockByModel.map((m) => (
                  <tr key={m.model}>
                    <td>{m.model}</td>
                    <td className="num">{m.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </More>
      </div>
    </>
  );
}
