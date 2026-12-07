/** W21: đọc số tiền trên sao kê ngân hàng (không nhân 100 lần khi có phần lẻ ,00 / .00). */
import { describe, expect, it } from "vitest";
import { stmtMoney } from "../screens/Cash";

describe("W21: số tiền sao kê", () => {
  it("có phần lẻ ,00 / .00, có / không dấu nhóm nghìn", () => {
    expect(
      [
        "1,500,000.00",
        "1.500.000,00",
        "1500000.00",
        "1.500.000",
        "1,500,000",
        "1500000",
        "-200,000.00",
      ].map(stmtMoney),
    ).toEqual([
      "1500000",
      "1500000",
      "1500000",
      "1500000",
      "1500000",
      "1500000",
      "-200000",
    ]);
    expect(stmtMoney("")).toBe("0");
    expect(stmtMoney("1.500.000,50")).toBeNull();
    expect(stmtMoney("abc")).toBeNull();
  });
});
