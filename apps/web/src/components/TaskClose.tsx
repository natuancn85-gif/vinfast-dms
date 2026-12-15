/** W49: nút X góc trên của màn làm việc (điện thoại), như KiotViet. Đơn dở thì hỏi Lưu tạm. */
import { useState } from 'react';
import { X } from 'lucide-react';
import { navigate } from '../lib/router';
import { homePath, leaveGuard } from '../lib/task-mode';
import { Modal } from './Modal';

export function TaskClose() {
  const [ask, setAsk] = useState(false);
  const leave = () => (setAsk(false), navigate(homePath()));
  const g = leaveGuard();
  return (
    <>
      <button type="button" className="page-close" aria-label="Đóng, về màn chính" onClick={() => (leaveGuard()?.dirty() ? setAsk(true) : leave())}>
        <X size={24} aria-hidden />
      </button>
      {ask && (
        <Modal
          title="Chú ý"
          size="sm"
          onClose={() => setAsk(false)}
          footer={
            g?.save ? (
              <>
                <button type="button" className="btn btn-ghost" onClick={leave}>
                  Không
                </button>
                <button type="button" className="btn btn-primary" onClick={() => (g.save?.(), leave())}>
                  Lưu tạm
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setAsk(false)}>
                  Ở lại
                </button>
                <button type="button" className="btn btn-danger" onClick={leave}>
                  Bỏ, thoát
                </button>
              </>
            )
          }
        >
          <p>{g?.save ? 'Bạn có muốn lưu tạm đơn này không?' : 'Phiếu đang làm chưa lưu. Bỏ phiếu và thoát?'}</p>
        </Modal>
      )}
    </>
  );
}
