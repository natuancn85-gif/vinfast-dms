/** Phiên đăng nhập: người dùng, chi nhánh được làm, chi nhánh đang chọn, quyền ở chi nhánh đó. */
import { hasPermission } from '@vin/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, onUnauthorized, store } from './api';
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
  login: (username: string, password: string) => Promise<void>;
  logout: (remote?: boolean) => void;
  selectBranch: (id: string) => void;
  /** W21: máy chủ trả token mới khi đổi mật khẩu (token cũ hết hiệu lực). */
  passwordChanged: (token?: string) => void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [branches, setBranches] = useState<BranchAccess[]>([]);
  const [branchId, setBranchId] = useState<string | null>(store.branchId);
  const [mustChange, setMustChange] = useState(false);

  /** W41: người dùng bấm Đăng xuất thì báo máy chủ (phiên hết hiệu lực, ghi Lịch sử thao tác); bị đẩy ra (401) thì chỉ xóa token. */
  const logout = useCallback((remote = true) => {
    const t = store.token;
    store.token = null;
    // W44 vòng 3 (Gemini): bấm Đăng xuất trên máy dùng chung → quên chi nhánh đang chọn, người sau tự chọn lại.
    if (remote) {
      store.branchId = null;
      setBranchId(null);
    }
    setUser(null);
    setBranches([]);
    if (remote && t) void fetch('/api/v1/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${t}` } }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const on = () => logout(false);
    onUnauthorized.addEventListener('401', on);
    return () => onUnauthorized.removeEventListener('401', on);
  }, [logout]);

  useEffect(() => {
    if (!store.token) {
      setLoading(false);
      return;
    }
    api<{ user: SessionUser; branches: BranchAccess[]; mustChangePassword?: boolean }>('/auth/me')
      .then((r) => {
        setUser(r.user);
        setBranches(r.branches);
        // W20: tải lại trang vẫn phải đổi mật khẩu tạm (máy chủ cũng chặn mọi việc khác).
        setMustChange(!!r.mustChangePassword);
      })
      // W44 vòng 6 (Gemini): mất mạng lúc mở app thì giữ phiên (chỉ máy chủ báo hết phiên 401 mới xóa đăng nhập).
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) store.token = null;
      })
      .finally(() => setLoading(false));
  }, []);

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
      login: async (username, password) => {
        const r = await api<{ token: string; mustChangePassword: boolean; branches: BranchAccess[] }>('/auth/login', { body: { username, password } });
        store.token = r.token;
        // W44 vòng 1 (Gemini): đăng nhập được mà đọc /auth/me lỗi (rớt mạng) → bỏ mã vừa lưu, không để máy giữ phiên nửa vời.
        const me = await api<{ user: SessionUser; branches: BranchAccess[] }>('/auth/me').catch((e: unknown) => {
          store.token = null;
          throw e;
        });
        setUser(me.user);
        setBranches(me.branches);
        setMustChange(r.mustChangePassword);
      },
      logout,
      selectBranch: (id) => {
        store.branchId = id;
        setBranchId(id);
      },
      passwordChanged: (token?: string) => {
        if (token) store.token = token;
        setMustChange(false);
      },
    };
  }, [loading, user, branches, branchId, mustChange, logout]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession ngoài SessionProvider');
  return s;
}
