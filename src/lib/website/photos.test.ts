import { describe, expect, it } from "vitest";
import { isTenantPhotoPath, judgeArrived, uploadRequestError } from "./photos";

const T = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";
const P = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("uploadRequestError", () => {
  it("takes a JPEG or PNG up to 5 MB", () => {
    expect(uploadRequestError({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(uploadRequestError({ type: "image/png", size: 5 * 1024 * 1024 })).toBeNull();
  });

  it("refuses other kinds, empty files and big ones", () => {
    expect(uploadRequestError({ type: "image/webp", size: 1000 })).toMatch(/JPEG or PNG/);
    expect(uploadRequestError({ type: "image/svg+xml", size: 1000 })).toMatch(/JPEG or PNG/);
    expect(uploadRequestError({ type: "toString", size: 1000 })).toMatch(/JPEG or PNG/);
    expect(uploadRequestError({ type: "image/jpeg", size: 0 })).toMatch(/empty/);
    expect(uploadRequestError({ type: "image/jpeg", size: "x" })).toMatch(/empty/);
    expect(uploadRequestError({ type: "image/jpeg", size: 5 * 1024 * 1024 + 1 })).toMatch(/5 MB/);
  });
});

describe("isTenantPhotoPath", () => {
  it("takes only this workspace's photo paths", () => {
    expect(isTenantPhotoPath(T, `${T}/${P}.jpg`)).toBe(true);
    expect(isTenantPhotoPath(T, `${OTHER}/${P}.jpg`)).toBe(false);
    expect(isTenantPhotoPath(T, `${T}/${P}.webp`)).toBe(false);
    expect(isTenantPhotoPath(T, `${T}/x/${P}.jpg`)).toBe(false);
    expect(isTenantPhotoPath(T, 42)).toBe(false);
  });
});

describe("judgeArrived", () => {
  const jpeg = { width: 2400, height: 1800, type: "image/jpeg" as const };
  const path = `${T}/${P}.jpg`;

  it("keeps a JPEG that says it is one", () => {
    expect(
      judgeArrived({ path, storedType: "image/jpeg", bytes: 900_000, measured: jpeg }),
    ).toEqual({ ok: true, type: "image/jpeg", width: 2400, height: 1800, bytes: 900_000 });
  });

  it("refuses a type that doesn't match the path or the bytes", () => {
    expect(
      judgeArrived({ path: `${T}/${P}.png`, storedType: "image/jpeg", bytes: 10, measured: jpeg }),
    ).toHaveProperty("error");
    expect(
      judgeArrived({
        path,
        storedType: "image/jpeg",
        bytes: 10,
        measured: { ...jpeg, type: "image/png" },
      }),
    ).toHaveProperty("error");
    expect(
      judgeArrived({ path, storedType: "image/jpeg", bytes: 10, measured: null }),
    ).toHaveProperty("error");
    expect(
      judgeArrived({ path, storedType: "text/html", bytes: 10, measured: jpeg }),
    ).toHaveProperty("error");
  });

  it("refuses a photo over 5 MB or 2400 pixels", () => {
    expect(
      judgeArrived({ path, storedType: "image/jpeg", bytes: 6 * 1024 * 1024, measured: jpeg }),
    ).toEqual({ error: "Photos can be up to 5 MB each." });
    const big = judgeArrived({
      path,
      storedType: "image/jpeg",
      bytes: 10,
      measured: { ...jpeg, height: 2401 },
    });
    expect(big).toEqual({ error: expect.stringMatching(/2400 pixels/) });
  });
});
