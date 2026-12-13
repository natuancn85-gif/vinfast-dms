/**
 * T15C (nối AI) — Trợ lý hỏi đáp bằng Claude, theo lựa chọn của anh 06/12/2026: "Cho, che tên và SĐT khách".
 *
 * - Vòng gọi công cụ chạy trên máy chủ cửa hàng (Messages API, vòng tự viết): AI chỉ "gọi" các loại lệnh của sổ lệnh
 *   (AGENT_KINDS). Mỗi lần gọi đi qua `submitCommand` với nguồn `ai` → có nhật ký, kiểm tham số, kiểm quyền như người gõ.
 * - Lệnh đọc chạy ngay; kết quả được CHE (tên, SĐT, CCCD, địa chỉ, email khách) trước khi gửi cho AI.
 * - Lệnh ghi KHÔNG chạy: chỉ tạo lệnh chờ duyệt; người duyệt phải khác người hỏi (luật bốn mắt có sẵn).
 * - Không có công cụ nào chạm DMS VinFast.
 * - Câu người dùng gõ cũng được che SĐT / CCCD / email trước khi gửi.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import type { Db } from '@vin/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../../common/domain-error.js';
import type { PostingEngine } from '../../ledger/index.js';
import { audit, authSecret, type AuthService } from '../../platform/index.js';
import { AGENT_KINDS, submitCommand } from './agent.service.js';
import { maskNames, maskPii, maskText, VI_FOLD_FROM, VI_FOLD_TO } from './pii-mask.js';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
/** Chỉ phần SDK dùng tới — test thay bằng bản giả. */
export interface ClaudeClient {
  create: (p: CreateParams) => Promise<BetaMessage>;
}

export const AI_MODEL_DEFAULT = 'claude-opus-5-5';
const MAX_ROUNDS = 8;

const SYSTEM = `Bạn là trợ lý nội bộ của một đại lý xe máy điện VinFast, trả lời nhân viên cửa hàng.
- Trả lời bằng tiếng Việt, ngắn, rõ, ít thuật ngữ. Tiền ghi dạng 1.234.567 ₫. Ngày dd/mm/yyyy.
- Chỉ nói điều có trong kết quả công cụ. Không đoán số liệu. Thiếu dữ liệu thì nói thiếu gì.
- Dữ liệu khách (tên, số điện thoại, CCCD, địa chỉ) đã được che bằng nhãn như [tên khách đã che]. Giữ nguyên nhãn, không đoán lại.
- Công cụ có ghi "CẦN DUYỆT" không chạy ngay: gọi nó chỉ tạo một lệnh chờ người khác duyệt. Khi gọi, nói rõ "đã tạo lệnh chờ duyệt", không nói là đã làm xong.
- Chỉ tạo lệnh ghi khi người hỏi yêu cầu rõ việc đó.
- Bạn không thao tác được trên DMS VinFast. Việc trên DMS thì hướng dẫn người làm.`;

const toolName = (kind: string) => kind.replace(/\./g, '_');

export function buildTools(): Anthropic.Beta.Messages.BetaTool[] {
  return Object.entries(AGENT_KINDS).map(([kind, d]) => {
    const schema = z.toJSONSchema(d.params as z.ZodType) as Record<string, unknown>;
    delete schema.$schema;
    return {
      name: toolName(kind),
      description: `${d.title}.${d.writes ? ' CẦN DUYỆT: chỉ tạo lệnh chờ người khác duyệt, không chạy ngay.' : ' Chỉ đọc.'}`,
      input_schema: { type: 'object', ...schema } as Anthropic.Beta.Messages.BetaTool.InputSchema,
    };
  });
}

const kindOf = (name: string) => Object.keys(AGENT_KINDS).find((k) => toolName(k) === name);

export interface AskTurn {
  role: 'user' | 'assistant';
  text: string;
  /** Chữ ký máy chủ trên câu trả lời của trợ lý (W13): lượt "trợ lý" không có chữ ký đúng thì bỏ, chống tự viết lời trợ lý để dẫn dắt AI. */
  sig?: string;
}

/**
 * Ký câu trả lời của trợ lý (khóa máy chủ AUTH_SECRET), gắn với người hỏi và CÂU HỎI ngay trước nó (W14):
 * không lấy câu trả lời cũ đã ký đem ghép sau một câu hỏi khác.
 */
export const signTurn = (userId: string, question: string, answer: string) =>
  createHmac('sha256', authSecret()).update(`agent-turn\n${userId}\n${question.trim()}\n${answer}`).digest('base64url');
const sigOk = (want: string, got: string | undefined) => {
  if (!got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Lượt nào giữ: lượt người hỏi luôn giữ; lượt trợ lý phải có chữ ký đúng với câu hỏi ngay trước. */
export function checkTurns(userId: string, history: readonly AskTurn[] | undefined) {
  const list = history ?? [];
  return list.map((t, i) => {
    if (t.role === 'user') return true;
    const prev = list[i - 1];
    return prev?.role === 'user' && sigOk(signTurn(userId, prev.text, t.text), t.sig);
  });
}

/** Lịch sử hỏi đáp gửi AI: bỏ lượt trợ lý giả, gộp các lượt liền nhau cùng vai. */
export function historyFor(userId: string, history: readonly AskTurn[] | undefined, mask: (s: string) => string = maskText) {
  const ok = checkTurns(userId, history);
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const t of (history ?? []).filter((_, i) => ok[i]).slice(-10)) {
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n${mask(t.text)}`;
    else out.push({ role: t.role, content: mask(t.text) });
  }
  while (out[0]?.role === 'assistant') out.shift();
  if (out[out.length - 1]?.role === 'user') out.pop();
  return out;
}

/** Tên khách (danh bạ của công ty) xuất hiện trong đoạn chữ — để che trước khi gửi AI. */
export async function namesIn(db: Db, branchId: string, text: string) {
  const rows = (
    await db.execute(sql`
      select name from (select distinct name from (
        select name from customers where company_id = (select company_id from branches where id = ${branchId})
        -- W17: cả khách đăng ký trên web (chưa thành khách hàng).
        union all
        select l.name from online_leads l join branches b on b.id = l.branch_id where b.company_id = (select company_id from branches where id = ${branchId})
      ) n
      -- W43 (Gemini G2): so không dấu (khách gõ "NGUYEN VAN A" vẫn nhận ra "Nguyễn Văn A").
      where length(trim(name)) >= 2 and strpos(translate(lower(${text.slice(0, 50_000)}), ${VI_FOLD_FROM}, ${VI_FOLD_TO}), translate(lower(trim(name)), ${VI_FOLD_FROM}, ${VI_FOLD_TO})) > 0) d
      order by length(trim(name)) desc limit 500`)
  ).rows as { name: string }[];
  return rows.map((r) => r.name);
}

/**
 * Kiểm tra 13/12 (vòng 5, lỗi 9): mỗi câu hỏi gọi mô hình tới MAX_ROUNDS lần → phải có trần, không thì một tài khoản (hoặc token bị lộ)
 * chạy vòng lặp là hóa đơn dịch vụ AI tăng không kiểm soát. Trần mỗi người mỗi giờ và mỗi chi nhánh mỗi ngày (đếm trong bộ nhớ máy chủ;
 * đổi bằng AGENT_ASK_PER_HOUR, AGENT_ASK_PER_DAY).
 */
const asked = new Map<string, number[]>();
export function askQuota(userId: string, branchId: string, nowMs: number) {
  const lim = (name: string, def: number) => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? n : def;
  };
  const rules = [
    { key: `u:${userId}`, windowMs: 3_600_000, max: lim('AGENT_ASK_PER_HOUR', 30), msg: 'Bạn đã hỏi trợ lý quá nhiều trong một giờ. Chờ một lúc rồi hỏi tiếp.' },
    { key: `b:${branchId}`, windowMs: 86_400_000, max: lim('AGENT_ASK_PER_DAY', 300), msg: 'Chi nhánh đã hết lượt hỏi trợ lý hôm nay. Mai hỏi tiếp, hoặc nhờ chủ đại lý nâng trần.' },
  ];
  const live = rules.map((r) => ({ r, times: (asked.get(r.key) ?? []).filter((t) => nowMs - t < r.windowMs) }));
  for (const { r, times } of live) if (times.length >= r.max) throw new DomainError('AGENT_ASK_LIMIT', r.msg, 429);
  for (const { r, times } of live) asked.set(r.key, [...times, nowMs]);
}
/** Cho test: xóa bộ đếm lượt hỏi. */
export const resetAskQuota = () => asked.clear();

export async function askAssistant(
  deps: { db: Db; engine: PostingEngine; auth: AuthService; claude: ClaudeClient | null; model?: string },
  p: { branchId: string; userId: string; actor: string; question: string; history?: AskTurn[]; now: Date },
) {
  if (!deps.claude) throw new DomainError('AI_NOT_CONFIGURED', 'Trợ lý AI chưa được bật trên máy chủ (thiếu khóa dịch vụ Claude).', 503);
  askQuota(p.userId, p.branchId, p.now.getTime());
  // W15: tên khách người dùng tự gõ (không có «…»): che mọi tên khách của công ty có trong câu hỏi / lịch sử.
  const raw = [p.question, ...(p.history ?? []).map((t) => t.text)].join('\n').slice(0, 50_000);
  const known = await namesIn(deps.db, p.branchId, raw);
  const scrub = (s: string) => maskText(maskNames(s, known));
  const question = scrub(p.question);
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    ...historyFor(p.userId, p.history, scrub),
    { role: 'user', content: question },
  ];
  const tools = buildTools();
  const commands: { id: string; kind: string; status: string }[] = [];
  let answer = '';
  let stop: string | null = null;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let res: Awaited<ReturnType<ClaudeClient['create']>>;
    try {
      res = await deps.claude.create({
      model: deps.model ?? AI_MODEL_DEFAULT,
      max_tokens: 16000,
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools,
      messages,
      output_config: { effort: 'medium' },
      // AI từ chối giữa chừng (bộ lọc an toàn) thì máy chủ Claude tự chuyển sang mẫu dự phòng.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      });
    } catch {
      // W15: mất mạng / dịch vụ AI lỗi giữa chừng: vẫn ghi nhật ký; lệnh đã tạo vẫn ở hàng chờ duyệt.
      stop = 'error';
      if (!commands.length) {
        await deps.db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_ask', entity: 'agent_commands', entityId: null, after: { question, commands: [], stop } }));
        throw new DomainError('AI_UNAVAILABLE', 'Trợ lý AI tạm thời không trả lời được (mạng / dịch vụ AI). Thử lại sau ít phút.', 503);
      }
      answer = `Mất kết nối với trợ lý AI giữa chừng. Đã tạo ${commands.length} lệnh, đang ở hàng chờ duyệt.`;
      break;
    }
    stop = res.stop_reason;
    messages.push({ role: 'assistant', content: res.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
    if (res.stop_reason === 'pause_turn') continue;
    if (res.stop_reason === 'refusal') {
      answer = 'Trợ lý không trả lời câu này. Anh/chị hỏi cách khác hoặc xem trực tiếp trên màn hình.';
      break;
    }
    const uses = res.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !uses.length) {
      answer = res.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (res.stop_reason === 'max_tokens') answer += '\n(Câu trả lời bị cắt vì quá dài.)';
      break;
    }
    const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
    for (const u of uses) {
      const kind = kindOf(u.name);
      if (!kind) {
        results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Không có công cụ này.' });
        continue;
      }
      try {
        const r = await submitCommand(deps.db, deps.engine, deps.auth, {
          key: randomUUID(),
          branchId: p.branchId,
          userId: p.userId,
          actor: p.actor,
          kind,
          params: u.input ?? {},
          source: 'ai',
          prompt: question.slice(0, 1000),
          now: p.now,
        });
        const c = r.command;
        commands.push({ id: c.id, kind, status: c.status });
        const body =
          c.status === 'pending'
            ? { status: 'cho_duyet', commandId: c.id, note: 'Đã tạo lệnh chờ người khác duyệt. Chưa chạy.' }
            : c.status === 'failed'
              ? { status: 'loi', error: c.error }
              : { status: 'xong', result: c.result };
        // W16: kết quả công cụ (thông báo cảnh báo, nội dung phiếu duyệt…) cũng che tên khách có trong danh bạ.
        const text = JSON.stringify(maskPii(body));
        results.push({ type: 'tool_result', tool_use_id: u.id, is_error: c.status === 'failed', content: maskNames(text, await namesIn(deps.db, p.branchId, text)) });
      } catch (e) {
        const msg = e instanceof DomainError ? e.message : 'Lỗi khi chạy lệnh.';
        results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: maskText(msg) });
      }
    }
    messages.push({ role: 'user', content: results });
    if (round === MAX_ROUNDS - 1) answer = 'Trợ lý cần quá nhiều bước cho câu này. Anh/chị hỏi gọn hơn.';
  }

  await deps.db.transaction((tx) =>
    audit(tx, { actor: p.actor, action: 'agent_ask', entity: 'agent_commands', entityId: commands[0]?.id ?? null, after: { question, commands: commands.map((c) => c.id), stop } }),
  );
  return { answer, sig: signTurn(p.userId, p.question, answer), commands, model: deps.model ?? AI_MODEL_DEFAULT };
}
