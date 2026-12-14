/**
 * W26 — 1. Tổng quan (anh dặn: tổng quan về bán xe, đồ, nhân viên bán, chi nhánh; tham khảo trang Tổng quan app kiot-dvnn).
 * W48 (cẩm nang giao diện): màn trả lời một câu "kỳ này cửa hàng thu được bao nhiêu?". Con số hero = doanh thu kỳ (làm tròn),
 * dưới là so với kỳ trước, rồi "từ đâu ra" (xe, đồ, sửa chữa) dạng danh sách; biểu đồ một màu, tiêu đề nói ngày bán nhiều nhất.
 * Bảng chi nhánh, nhân viên, loại xe, xe trong kho để dưới.
 */
import { useState } from 'react';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';
import { useSession } from '../lib/session';
import { fmtMoney } from '../lib/format';
import { ChevronRight, Bike, Package, Wrench, Wallet, Warehouse } from 'lucide-react';
import { ErrorBox, Loading, Page } from '../components/ui';
import { moneyParts } from '../lib/format';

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
const revenueOf = (d: DashboardData) => n(d.kpis.vehicleRevenue) + n(d.kpis.goodsRevenue) + n(d.kpis.workshopRevenue);

/** Kỳ liền trước cùng độ dài (để so sánh): tháng này → tháng trước, hôm nay → hôm qua, 7 ngày → 7 ngày trước đó. */
export function previousRange(kind: (typeof PERIODS)[number]['k'], now = new Date()): { from: string; to: string } {
  const r = periodRange(kind, now);
  if (kind === 'month' || kind === 'lastMonth') {
    const ref = new Date(`${r.from}T05:00:00Z`);
    ref.setUTCDate(0);
    return periodRange('lastMonth', new Date(ref.getTime() + 86400_000));
  }
  const days = kind === 'today' ? 1 : 7;
  const end = new Date(new Date(`${r.from}T05:00:00Z`).getTime() - 86400_000);
  return { from: vnDay(new Date(end.getTime() - (days - 1) * 86400_000)), to: vnDay(end) };
}

const PREV_LABEL: Record<(typeof PERIODS)[number]['k'], string> = { today: 'hôm qua', '7d': '7 ngày trước đó', month: 'cùng kỳ tháng trước', lastMonth: 'tháng trước nữa' };

export function Dashboard() {
  const { branch, branches } = useSession();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['k']>('month');
  const [all, setAll] = useState(false);
  const range = periodRange(period);
  const scope = all ? { all: '1' } : {};
  const r = useApi<DashboardData>('/reports/dashboard', { ...range, ...scope });
  // Tháng này so với cùng số ngày đầu tháng trước (công bằng hơn cả tháng trước).
  const prev = period === 'month' ? sameDaysLastMonth(range) : previousRange(period);
  const p = useApi<DashboardData>('/reports/dashboard', { ...prev, ...scope });
  const d = r.data;
  return (
    <Page
      title="Tổng quan bán hàng"
      actions={
        <div className="row">
          <div className="seg" role="group" aria-label="Kỳ">
            {PERIODS.map((x) => (
              <button key={x.k} type="button" className={`seg__btn${period === x.k ? ' on' : ''}`} aria-pressed={period === x.k} onClick={() => setPeriod(x.k)}>
                {x.label}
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
      {d && <DashboardBody d={d} prev={p.data ? revenueOf(p.data) : undefined} prevLabel={PREV_LABEL[period]} periodLabel={PERIODS.find((x) => x.k === period)!.label.toLowerCase()} />}
    </Page>
  );
}

function sameDaysLastMonth(r: { from: string; to: string }) {
  const last = previousRange('month', new Date(`${r.from}T05:00:00Z`));
  const day = Math.min(Number(r.to.slice(8)), Number(last.to.slice(8)));
  return { from: last.from, to: `${last.to.slice(0, 8)}${String(day).padStart(2, '0')}` };
}

/** "+12% so với …" / "−8% …": màu xanh khi tăng, đỏ khi giảm (màu chỉ mang nghĩa). */
function Compare({ now, prev, label }: { now: number; prev?: number; label: string }) {
  if (prev === undefined) return <span className="hero-ctx">&nbsp;</span>;
  if (prev <= 0) return <span className="hero-ctx">{now > 0 ? `${label[0]!.toUpperCase()}${label.slice(1)} chưa có doanh thu để so sánh` : 'Chưa có doanh thu'}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  if (pct === 0) return <span className="hero-ctx">Bằng {label}</span>;
  return (
    <span className="hero-ctx">
      <span className={pct > 0 ? 'up' : 'down'}>
        {pct > 0 ? '+' : '−'}
        {Math.abs(pct)}%
      </span>{' '}
      so với {label}
    </span>
  );
}

export function DashboardBody({ d, prev, prevLabel = 'kỳ trước', periodLabel = 'kỳ này' }: { d: DashboardData; prev?: number; prevLabel?: string; periodLabel?: string }) {
  const k = d.kpis;
  const total = revenueOf(d);
  const hero = moneyParts(String(total));
  const sums = d.daily.map((x) => n(x.vehicle) + n(x.goods) + n(x.workshop));
  const max = Math.max(1, ...sums);
  const best = sums.indexOf(Math.max(...sums, 0));
  const bestDay = d.daily[best];
  const maxSeller = Math.max(1, ...d.bySeller.map((s) => s.vehicles));
  const cash = n(k.cashIn) + n(k.bankIn);
  return (
    <>
      <div className="dash-top">
        <section className="card dash-hero" aria-label="Doanh thu">
          <div className="hero">
            <span className="hero-label">Doanh thu {periodLabel}</span>
            <span className="hero-num">
              {hero.num}
              <span className="hero-unit">{hero.unit}</span>
            </span>
            <Compare now={total} prev={prev} label={prevLabel} />
          </div>
          <ul className="glist">
            <li className="glist-row">
              <span className="glist-icon" aria-hidden>
                <Bike size={18} strokeWidth={1.75} />
              </span>
              <span className="glist-main">
                <span>Xe bán (chốt đơn): {k.vehiclesOrdered} xe</span>
                <span className="glist-sub">Đã giao {k.vehiclesDelivered} xe</span>
              </span>
              <span className="glist-value">{fmtMoney(k.vehicleRevenue)}</span>
            </li>
            <li className="glist-row">
              <span className="glist-icon" aria-hidden>
                <Package size={18} strokeWidth={1.75} />
              </span>
              <span className="glist-main">
                <span>Đồ, phụ tùng</span>
                <span className="glist-sub">Đồ bán kèm xe và {k.posCount} hóa đơn bán lẻ</span>
              </span>
              <span className="glist-value">{fmtMoney(k.goodsRevenue)}</span>
            </li>
            <li className="glist-row">
              <span className="glist-icon" aria-hidden>
                <Wrench size={18} strokeWidth={1.75} />
              </span>
              <span className="glist-main">
                <span>Sửa chữa</span>
                <span className="glist-sub">{k.workshopCount} lệnh đã đóng</span>
              </span>
              <span className="glist-value">{fmtMoney(k.workshopRevenue)}</span>
            </li>
            <li className="glist-row">
              <span className="glist-icon" aria-hidden>
                <Wallet size={18} strokeWidth={1.75} />
              </span>
              <span className="glist-main">
                <span>Tiền đã thu về</span>
                <span className="glist-sub">
                  Tiền mặt {fmtMoney(k.cashIn)}, ngân hàng {fmtMoney(k.bankIn)}
                </span>
              </span>
              <span className="glist-value">{fmtMoney(String(cash))}</span>
            </li>
            <li>
              <Link to="/stock" className="glist-row">
                <span className="glist-icon" aria-hidden>
                  <Warehouse size={18} strokeWidth={1.75} />
                </span>
                <span className="glist-main">
                  <span>Xe trong kho: {k.vehiclesInStock} xe</span>
                  <span className={`glist-sub${k.openAlerts ? ' warn-text' : ''}`}>{k.openAlerts ? `${k.openAlerts} cảnh báo lệch chưa xử lý` : 'Không có cảnh báo lệch'}</span>
                </span>
                <ChevronRight className="glist-chev" size={18} aria-hidden />
              </Link>
            </li>
          </ul>
        </section>

        <section className="card">
          <h2 className="chart-title">
            {total > 0 && bestDay ? `Bán nhiều nhất ngày ${bestDay.day.slice(8)}/${bestDay.day.slice(5, 7)}: ${moneyParts(String(sums[best])).num} ${moneyParts(String(sums[best])).unit}` : 'Chưa có doanh thu trong kỳ'}
          </h2>
          <div className="bars" role="img" aria-label="Doanh thu theo ngày">
            {d.daily.map((x, i) => (
              <div key={x.day} className="bar" style={{ height: `${Math.max(2, (sums[i]! / max) * 100)}%` }} title={`${x.day.slice(8)}/${x.day.slice(5, 7)}: ${fmtMoney(String(sums[i]))}`}>
                {sums[i]! > 0 && <span className={i === best ? 'bar-veh' : 'bar-goods'} style={{ height: '100%' }} />}
              </div>
            ))}
          </div>
          <div className="bar-axis">
            {d.daily.map((x, i) => (
              <span key={x.day}>{d.daily.length <= 10 || i % Math.ceil(d.daily.length / 10) === 0 ? `${x.day.slice(8)}/${x.day.slice(5, 7)}` : ''}</span>
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>
            Doanh thu theo ngày (xe, đồ, sửa chữa). Rê chuột lên cột để xem số tiền.
          </p>
        </section>
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Theo chi nhánh</h2>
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
        </div>
        <div className="card">
          <h2>Nhân viên bán</h2>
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
        </div>
        <div className="card">
          <h2>Loại xe bán chạy</h2>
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
        </div>
        <div className="card">
          <h2>Xe còn trong kho</h2>
          {d.stockByModel.length === 0 ? (
            <p className="muted small">Kho xe trống.</p>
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
        </div>
      </div>
    </>
  );
}
