/** Phiên đăng nhập: người dùng, chi nhánh được làm, chi nhánh đang chọn, quyền ở chi nhánh đó. */
import { hasPermission } from '@vin/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, onUnauthorized, refreshToken, store } from './api';
import { dropDevice, type RememberedDevice } from './devices';
import { setQueueUser } from './offline-queue';

export interface BranchAccess {
  branchId: string;
  dealerCode: string;
  name: string;
  permissions: string[];
}
export interface SessionUser {
  id: string;
  username: string;
}

interface Session {
  loading: boolean;
  user: SessionUser | null;
  branches: BranchAccess[];
  branch: BranchAccess | null;
  mustChangePassword: boolean;
  /** W42: nhiều quyền = có một trong các quyền. */
  can: (perm: string | readonly string[]) => boolean;
  /** Trả `ticket` khi tài khoản có xác thực 2 bước (màn đăng nhập hỏi mã 6 số). */
  login: (username: string, password: string, remember?: boolean) => Promise<{ ticket: string } | void>;
  /** W51: bước 2 (mã 6 số). */
  loginTotp: (ticket: string, code: string) => Promise<void>;
  /** W51: đăng nhập nhanh bằng PIN trên máy đã ghi nhớ. */
  pinLogin: (d: RememberedDevice, pin: string) => Promise<void>;
  /** W51: quản lý chưa bật 2 bước (máy chủ chặn mọi việc khác). */
  mustSetupTotp: boolean;
  totpDone: () => void;
  /** W51: vừa đăng nhập bằng mật khẩu và chọn "ghi nhớ máy này": mời đặt PIN. */
  offerPin: boolean;
  pinOffered: () => void;
  logout: (remote?: boolean) => void;
  selectBranch: (id: string) => void;
  /** W21: máy chủ trả token mới khi đổi mật khẩu (token cũ hết hiệu lực). */
  passwordChanged: (token?: string) => void;
  /** W51: tải lại danh sách chi nhánh (sau khi thêm, ngừng, mở lại chi nhánh ở Cài đặt → Chi nhánh). */
  reloadBranches: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [branches, setBranches] = useState<BranchAccess[]>([]);
  const [branchId, setBranchId] = useState<string | null>(store.branchId);
  const [mustChange, setMustChange] = useState(false);
  const [mustTotp, setMustTotp] = useState(false);
  const [offerPin, setOfferPin] = useState(false);

  /** W41: người dùng bấm Đăng xuất thì báo máy chủ (phiên hết hiệu lực, ghi Lịch sử thao tác); bị đẩy ra (401) thì chỉ xóa token. */
  const logout = useCallback((remote = true) => {
    const t = store.token;
    store.token = null;
    setUser(null);
    setBranches([]);
    if (remote && t) void fetch('/api/v1/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${t}` } }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const on = () => logout(false);
    onUnauthorized.addEventListener('401', on);
    return () => onUnauthorized.removeEventListener('401', on);
  }, [logout]);

  const loadMe = useCallback(async () => {
    const me = await api<{ user: SessionUser; branches: BranchAccess[]; mustChangePassword?: boolean; mustSetupTotp?: boolean }>('/auth/me');
    setUser(me.user);
    setBranches(me.branches);
    // W20: tải lại trang vẫn phải đổi mật khẩu tạm (máy chủ cũng chặn mọi việc khác).
    setMustChange(!!me.mustChangePassword);
    setMustTotp(!!me.mustSetupTotp);
  }, []);

  useEffect(() => {
    // W51: không còn token (đóng trình duyệt lâu) nhưng phiên còn: lấy token mới bằng cookie làm mới.
    void (async () => {
      if (!store.token && !(await refreshToken())) return;
      await loadMe().catch(() => (store.token = null));
    })().finally(() => setLoading(false));
  }, [loadMe]);

  // Hàng đợi mất mạng chỉ gửi lệnh của người đang đăng nhập.
  useEffect(() => setQueueUser(user ? { id: user.id, username: user.username } : null), [user]);

  // Chỉ một chi nhánh: chọn luôn. Chi nhánh đã lưu không còn quyền: bỏ.
  useEffect(() => {
    if (!user) return;
    if (branchId && !branches.some((b) => b.branchId === branchId)) {
      store.branchId = null;
      setBranchId(null);
    } else if (!branchId && branches.length === 1) {
      store.branchId = branches[0]!.branchId;
      setBranchId(branches[0]!.branchId);
    }
  }, [user, branches, branchId]);

  const value = useMemo<Session>(() => {
    const branch = branches.find((b) => b.branchId === branchId) ?? null;
    return {
      loading,
      user,
      branches,
      branch,
      mustChangePassword: mustChange,
      can: (perm) => !!branch && (typeof perm === 'string' ? [perm] : perm).some((p) => hasPermission(branch.permissions, p)),
      login: async (username, password, remember) => {
        const r = await api<{ token?: string; mfaRequired?: boolean; ticket?: string; mustChangePassword?: boolean; mustSetupTotp?: boolean }>('/auth/login', { body: { username, password } });
        setOfferPin(!!remember);
        if (r.mfaRequired && r.ticket) return { ticket: r.ticket };
        store.token = r.token!;
        await loadMe();
        if (r.mustChangePassword) setMustChange(true);
        if (r.mustSetupTotp) setMustTotp(true);
      },
      loginTotp: async (ticket, code) => {
        const r = await api<{ token: string }>('/auth/login/totp', { body: { ticket, code } });
        store.token = r.token;
        await loadMe();
      },
      pinLogin: async (d, pin) => {
        try {
          const r = await api<{ token: string }>('/auth/pin-login', { body: { deviceId: d.deviceId, deviceSecret: d.deviceSecret, pin } });
          store.token = r.token;
          setOfferPin(false);
          await loadMe();
        } catch (e) {
          // Sai PIN 5 lần / máy bị bỏ ghi nhớ: xóa khỏi máy, quay về mật khẩu.
          if (e instanceof ApiError && (e.code === 'PIN_LOCKED' || e.code === 'DEVICE_NOT_TRUSTED')) dropDevice(d.deviceId);
          throw e;
        }
      },
      mustSetupTotp: mustTotp,
      totpDone: () => setMustTotp(false),
      offerPin,
      pinOffered: () => setOfferPin(false),
      logout,
      selectBranch: (id) => {
        store.branchId = id;
        setBranchId(id);
      },
      passwordChanged: (token?: string) => {
        if (token) store.token = token;
        setMustChange(false);
      },
      reloadBranches: async () => {
        const me = await api<{ branches: BranchAccess[] }>('/auth/me');
        setBranches(me.branches);
      },
    };
  }, [loading, user, branches, branchId, mustChange, mustTotp, offerPin, logout, loadMe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession ngoài SessionProvider');
  return s;
}
