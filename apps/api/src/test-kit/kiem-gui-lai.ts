/**
 * W51 vòng 8 (2.19): sau `GUI_LAI_LOG=<file> pnpm test`, kiểm MỌI đường dẫn ghi sổ có khóa chống trùng đã được gửi lại hai lần
 * (bộ `gui-lai.setup.ts`). Thiếu đường dẫn nào thì viết thêm test e2e gọi nó qua HTTP.
 *   node_modules/.bin/tsx src/test-kit/kiem-gui-lai.ts <file>
 */
import { readFileSync } from 'node:fs';
import { engineRoutes, STATE_GUARDED } from './chong-trung.js';

const file = process.argv[2] ?? process.env.GUI_LAI_LOG;
if (!file) throw new Error('Cần đường dẫn file nhật ký gửi lại (GUI_LAI_LOG).');
const done = new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean));
const need = engineRoutes().filter((r) => r.keyed && !STATE_GUARDED[r.route]);
const missing = need.filter((r) => !done.has(r.route)).map((r) => r.route);
console.log(`Đường dẫn ghi sổ có khóa chống trùng: ${need.length}; đã gửi lại hai lần: ${need.length - missing.length}.`);
if (missing.length) {
  console.error(`Chưa thử gửi trùng:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log('Mọi đường dẫn ghi sổ: gửi hai lần cùng khóa → đúng một chứng từ.');
