/**
 * W51 vòng 7 (tiêu chí 7.10): mở MỌI màn (bảng ROUTES) với dữ liệu mẫu giả, kiểm màn không văng (React lỗi) và có nội dung.
 * Dữ liệu `mau/man-hinh.json`: câu trả lời API ghi lại từ CSDL thử (seed giả), mỗi danh sách giữ 3 dòng, bỏ mọi trường token / mật khẩu.
 * Đường dẫn chưa có mẫu trả 404 (màn phải hiện khung báo lỗi, không trắng).
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi as v } from "vitest";
import { App, ROUTES } from "../App";
import { store } from "../lib/api";
import { SessionProvider } from "../lib/session";
import mau from "./mau/man-hinh.json";

const API = mau.api as Record<string, unknown>;
const PAGES = mau.routes as Record<string, string>;
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { "content-type": "application/json" },
  });

beforeAll(() => {
  window.print = () => undefined;
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
  window.location.hash = "";
});

async function open(path: string) {
  const me = API["/auth/me"] as { branches: { branchId: string }[] };
  store.token = "token-gia";
  store.branchId = me.branches[0]!.branchId;
  const errors: string[] = [];
  v.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const p = String(url)
      .replace(/^.*\/api\/v1/, "")
      .split("?")[0]!;
    if ((init?.method ?? "GET") !== "GET")
      return json({ code: "THU", message: "Không ghi trong test" }, 400);
    if (p in API) return json(API[p]);
    return json({ code: "NOT_FOUND", message: "Không có mẫu" }, 404);
  });
  const spy = v
    .spyOn(console, "error")
    .mockImplementation(
      (...a: unknown[]) =>
        void errors.push(a.map(String).join(" ").slice(0, 300)),
    );
  window.location.hash = `#${path}`;
  const view = render(
    <SessionProvider>
      <App />
    </SessionProvider>,
  );
  for (let i = 0; i < 6; i++)
    await act(async () => new Promise((r) => setTimeout(r, 15)));
  spy.mockRestore();
  return { view, errors };
}

describe("W51 vòng 7: mở mọi màn với dữ liệu mẫu", () => {
  const pats = ROUTES.map((r) => r.pattern).filter((p) => p !== "/password");
  it("mẫu phủ đủ màn (ghi lại khi thêm màn)", () => {
    const missing = pats.filter((p) => !(p in PAGES));
    expect(missing).toEqual([]);
  });
  for (const pat of pats) {
    it(`màn ${pat}`, async () => {
      const { view, errors } = await open(PAGES[pat] ?? pat);
      const crash = errors.filter((e) =>
        /Màn hình văng lỗi|The above error occurred|Uncaught/i.test(e),
      );
      expect(crash).toEqual([]);
      expect(view.container.textContent).not.toContain("Màn này gặp lỗi");
      expect(view.container.textContent?.length ?? 0).toBeGreaterThan(20);
    });
  }
});
