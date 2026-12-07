import { describe, expect, it } from "vitest";
import { parseVersionName } from "../src/dms/version-name.js";

describe("W25 tên phiên bản DMS → dòng xe + màu", () => {
  it("đọc đúng các tên trên màn Kho Xe máy điện", () => {
    expect(parseVersionName("FELIZ_2025_HT_Marble_Green_GNW")).toEqual({
      line: "Feliz 2025",
      trim: "HT",
      colorEn: "Marble Green",
      colorVi: "Xanh lá",
      colorCode: "GNW",
      colorLabel: "Xanh lá (Marble Green)",
    });
    expect(parseVersionName("EVO_GRAND_II_HP_Dark_Green_GNQ_VN")).toMatchObject(
      {
        line: "Evo Grand II",
        trim: "HP",
        colorVi: "Xanh lá đậm",
        colorCode: "GNQ",
      },
    );
    expect(
      parseVersionName("EVO_GRAND_PREMIA_HT_Green_DrbLght_GNV_VN"),
    ).toMatchObject({
      line: "Evo Grand Premia",
      trim: "HT",
      colorEn: "Green DrbLght",
      colorVi: "Xanh lá",
      colorCode: "GNV",
    });
    expect(parseVersionName("EVO_GRAND_LITE_Black_Matt_BAR")).toMatchObject({
      line: "Evo Grand Lite",
      trim: "",
      colorLabel: "Đen nhám (Black Matt)",
      colorCode: "BAR",
    });
    expect(
      parseVersionName("FELIZ_2025_VFHT_Black_Solid_(new)_BAU"),
    ).toMatchObject({
      line: "Feliz 2025",
      trim: "VFHT",
      colorEn: "Black Solid",
      colorVi: "Đen",
      colorCode: "BAU",
    });
  });
  it("tên lạ: giữ nguyên làm dòng xe", () => {
    expect(parseVersionName("ESMF1LHHHPGNQVN")).toMatchObject({
      line: "ESMF1LHHHPGNQVN",
      colorEn: "",
    });
    expect(parseVersionName("")).toBeNull();
    expect(parseVersionName("Purple_Thing")).toMatchObject({
      line: "Purple_Thing",
    });
  });
});
