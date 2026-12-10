/**
 * Trang web bán hàng cho khách (W6, API T16 /shop/*): không đăng nhập. Chọn cửa hàng → xe đang bán (giá bán lẻ, còn xe / đặt trước)
 * → để lại thông tin (tư vấn / lái thử / giữ xe) kèm đồng ý cho liên hệ. Chưa nhận tiền online.
 * Không lộ số khung, giá vốn, tồn chính xác (API chỉ trả "còn xe" / "đặt trước").
 */
import { useEffect, useState, type FormEvent } from 'react';

export interface ShopBranch {
  id: string;
  name: string;
}
export interface ShopVehicle {
  productCode: string;
  kind: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  price: string | null;
  availability: 'in_stock' | 'pre_order';
}
/** Giá dạng chuỗi đồng → 30.000.000 ₫ (không kéo thư viện tiền vào trang công khai cho nhẹ). */
export const shopPrice = (v: string) => v.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' ₫';
type LeadKind = 'consult' | 'test_ride' | 'hold';
const LEAD_KIND: Record<LeadKind, string> = { consult: 'Tư vấn', test_ride: 'Lái thử', hold: 'Giữ xe' };
const BRANCH_KEY = 'shop.branch';

class ShopError extends Error {}
async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/api/v1${path}`, { headers: { Accept: 'application/json' } });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new ShopError((b as { message?: string } | null)?.message ?? 'Không tải được, thử lại sau.');
  return b as T;
}

function LeadForm({ branchId, vehicle, consent, onClose }: { branchId: string; vehicle: ShopVehicle | null; consent: string; onClose: () => void }) {
  const [kind, setKind] = useState<LeadKind>(vehicle?.availability === 'in_stock' ? 'test_ride' : 'consult');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [agree, setAgree] = useState(false);
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch('/api/v1/shop/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          branchId,
          kind,
          name,
          phone,
          productCode: vehicle?.productCode,
          preferredAt: when ? new Date(when).toISOString() : undefined,
          note: note || undefined,
          consent: agree,
          website: website || undefined,
        }),
      });
      if (!r.ok) throw new ShopError(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? 'Chưa gửi được, thử lại sau.');
      setDone(true);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <div className="card stack shop-form" role="status">
        <h2>Cảm ơn anh/chị!</h2>
        <p>Cửa hàng đã nhận thông tin và sẽ gọi lại sớm{kind === 'hold' ? ' để xác nhận giữ xe' : ''}.</p>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Xem xe khác
        </button>
      </div>
    );
  return (
    <form className="card stack shop-form" onSubmit={submit}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{vehicle ? vehicle.title : 'Để lại thông tin'}</h2>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Đóng">
          ✕
        </button>
      </div>
      <div className="row" role="radiogroup" aria-label="Anh/chị cần">
        {(Object.keys(LEAD_KIND) as LeadKind[]).map((k) => (
          <label key={k} className={`chip${kind === k ? ' on' : ''}`}>
            <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} /> {LEAD_KIND[k]}
          </label>
        ))}
      </div>
      <label className="field">
        <span className="field-label">Họ tên</span>
        <input className="input" required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Số điện thoại</span>
        <input className="input" required inputMode="tel" autoComplete="tel" pattern="[0-9 +.\-]{9,20}" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      {kind !== 'consult' && (
        <label className="field">
          <span className="field-label">{kind === 'test_ride' ? 'Muốn đến lái thử lúc' : 'Muốn đến nhận xe lúc'}</span>
          <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span className="field-label">Ghi chú (không bắt buộc)</span>
        <textarea className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {/* Ô bẫy máy gửi tự động: người thật không thấy. */}
      <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
      <label className="row consent">
        <input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} /> <span>{consent}</span>
      </label>
      {err && (
        <div className="box box-error" role="alert">
          {err}
        </div>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy || !agree}>
        {busy ? 'Đang gửi…' : 'Gửi thông tin'}
      </button>
    </form>
  );
}

export function ShopApp() {
  const [branches, setBranches] = useState<ShopBranch[] | null>(null);
  const [branchId, setBranchId] = useState<string>(() => localStorage.getItem(BRANCH_KEY) ?? '');
  const [vehicles, setVehicles] = useState<ShopVehicle[] | null>(null);
  const [consent, setConsent] = useState('');
  const [picked, setPicked] = useState<ShopVehicle | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    get<ShopBranch[]>('/shop/branches')
      .then((b) => {
        setBranches(b);
        setBranchId((cur) => (b.some((x) => x.id === cur) ? cur : b.length === 1 ? b[0]!.id : ''));
      })
      .catch((e: Error) => setErr(e.message));
    get<{ text: string }>('/shop/consent')
      .then((c) => setConsent(c.text))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!branchId) return;
    localStorage.setItem(BRANCH_KEY, branchId);
    setErr(null); // W44 vòng 4 (Gemini): đổi cửa hàng thì bỏ báo lỗi của cửa hàng trước.
    setVehicles(null);
    get<ShopVehicle[]>(`/shop/vehicles?branchId=${encodeURIComponent(branchId)}`)
      .then(setVehicles)
      .catch((e: Error) => setErr(e.message));
  }, [branchId]);

  const branch = branches?.find((b) => b.id === branchId);
  return (
    <div className="shop">
      <header className="shop-head">
        <strong>Xe máy điện</strong>
        {branches && branches.length > 1 && (
          <select className="input" aria-label="Chọn cửa hàng" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">Chọn cửa hàng gần anh/chị</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </header>
      <main>
        {err && (
          <div className="box box-error" role="alert">
            {err}
          </div>
        )}
        {!branchId && branches && <p className="center">Chọn cửa hàng để xem xe đang bán.</p>}
        {branchId && !vehicles && !err && <p className="center muted">Đang tải…</p>}
        {branch && vehicles && (
          <>
            <h1>Xe đang bán tại {branch.name}</h1>
            {vehicles.length === 0 && <p className="muted">Cửa hàng chưa đăng xe nào. Anh/chị để lại số điện thoại, cửa hàng gọi tư vấn.</p>}
            <div className="shop-grid">
              {vehicles.map((v) => (
                <article key={v.productCode} className="card shop-card">
                  {v.imageUrl ? <img src={v.imageUrl} alt={v.title} loading="lazy" referrerPolicy="no-referrer" /> : <div className="shop-noimg">Ảnh đang cập nhật</div>}
                  <h2>{v.title}</h2>
                  {v.description && <p className="small">{v.description}</p>}
                  <p className="shop-price">{v.price ? shopPrice(v.price) : 'Liên hệ'}</p>
                  <span className={`badge ${v.availability === 'in_stock' ? 'badge-ok' : ''}`}>{v.availability === 'in_stock' ? 'Còn xe' : 'Đặt trước'}</span>
                  <button type="button" className="btn btn-primary" onClick={() => setPicked(v)}>
                    {v.availability === 'in_stock' ? 'Đăng ký lái thử / giữ xe' : 'Đăng ký tư vấn'}
                  </button>
                </article>
              ))}
            </div>
            <p className="center">
              <button type="button" className="btn btn-secondary" onClick={() => setPicked(null)}>
                Cần tư vấn chung? Để lại số điện thoại
              </button>
            </p>
          </>
        )}
        {picked !== undefined && branchId && (
          <div className="shop-modal" role="dialog" aria-modal="true">
            <LeadForm key={picked?.productCode ?? 'chung'} branchId={branchId} vehicle={picked} consent={consent} onClose={() => setPicked(undefined)} />
          </div>
        )}
      </main>
      <footer className="shop-foot small muted">Giá bán lẻ tham khảo. Cửa hàng xác nhận giá, ưu đãi và chi phí lăn bánh khi gọi lại.</footer>
    </div>
  );
}
