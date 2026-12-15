/**
 * W45: trên điện thoại mỗi dòng bảng thành một thẻ, mỗi ô có nhãn cột đứng trước (CSS `td::before { content: attr(data-label) }`).
 * Nhiều bảng chưa gắn data-label: tự lấy chữ tiêu đề cột (th) điền vào, cho mọi bảng .table (và giỏ hàng .cart, W49), kể cả bảng vẽ sau.
 */
export function labelTable(table: HTMLTableElement) {
  const head = table.tHead?.rows[0];
  if (!head) return;
  // Tính cột theo colspan để ô ứng đúng tiêu đề.
  const names: string[] = [];
  for (const th of Array.from(head.cells)) for (let k = 0; k < th.colSpan; k++) names.push((th.textContent ?? '').trim());
  for (const body of Array.from(table.tBodies))
    for (const tr of Array.from(body.rows)) {
      let col = 0;
      for (const td of Array.from(tr.cells)) {
        const name = names[col];
        // Ô gộp nhiều cột (dòng "không có gì", dòng tổng) không gắn nhãn.
        if (name && td.colSpan === 1 && !td.hasAttribute('data-label')) td.setAttribute('data-label', name);
        col += td.colSpan;
      }
    }
}

export function startTableLabels(root: HTMLElement = document.body): () => void {
  let queued = false;
  const run = () => {
    queued = false;
    root.querySelectorAll<HTMLTableElement>('table.table, table.cart').forEach(labelTable);
  };
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  });
  obs.observe(root, { childList: true, subtree: true });
  run();
  return () => obs.disconnect();
}
