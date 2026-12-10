/**
 * W43: khung bắt lỗi. Một màn văng lỗi thì chỉ màn đó báo lỗi (kèm nút Tải lại), menu vẫn dùng được,
 * thay vì trắng xóa cả trang. `resetKey` đổi (đổi màn) thì tự thử lại.
 */
import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  resetKey?: string;
}
interface State {
  error: Error | null;
  key?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(p: Props, s: State): Partial<State> | null {
    return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null;
  }

  componentDidCatch(error: Error) {
    console.error('Màn hình văng lỗi:', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card stack" role="alert" style={{ margin: 16 }}>
        <h2>Màn này gặp lỗi</h2>
        <p className="muted">Anh/chị thử tải lại trang. Nếu vẫn lỗi, chụp màn hình dòng dưới gửi người làm phần mềm.</p>
        <code className="small">{String(this.state.error.message).slice(0, 300)}</code>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Tải lại trang
          </button>
        </div>
      </div>
    );
  }
}
