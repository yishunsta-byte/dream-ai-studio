import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loginMayFail, programUrl } from "@/components/admin/sns-blog-programs";

// FRONT-SNS-ORIGINAL-EMBED-1216: 원본 프로그램을 탭 안에 띄우는 주소 규칙과 격리 설정.
const admin = "https://studio.example.invalid";
const source = readFileSync("components/admin/sns-blog-programs.tsx", "utf8");

describe("SNS/블로그 탭 안 원본 프로그램", () => {
  it("HTTPS와 로컬 실행 주소만 받는다", () => {
    expect(programUrl("https://insta.example.invalid/dashboard", admin)).toBe("https://insta.example.invalid/dashboard");
    expect(programUrl("http://localhost:3000", admin)).toBe("http://localhost:3000/");
    for (const bad of ["", "insta", "http://insta.example.invalid", "javascript:alert(1)", "data:text/html,x", "https://id:pw@insta.example.invalid"]) {
      expect(programUrl(bad, admin), bad).toBe("");
    }
  });
  it("관리자 자신의 주소는 어느 경로든 받지 않는다", () => {
    expect(programUrl(admin, admin)).toBe("");
    expect(programUrl(`${admin}/admin/sns-blog`, admin)).toBe("");
  });
  it("vercel.app 주소가 섞여 있으면 로그인 안내를 보인다", () => {
    expect(loginMayFail("https://my-insta.vercel.app/", "my-studio.vercel.app")).toBe(true);
    expect(loginMayFail("https://my-insta.vercel.app/", "studio.example.invalid")).toBe(true);
    expect(loginMayFail("https://insta.example.invalid/", "studio.example.invalid")).toBe(false);
  });
  it("원본이 관리자 화면의 주소를 바꾸지 못하게 격리한다", () => {
    const sandbox = source.match(/const frameSandbox = "([^"]+)"/)?.[1].split(" ") ?? [];
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox.filter((item) => item.startsWith("allow-top-navigation"))).toEqual([]);
    expect(source).toMatch(/<iframe[^>]*sandbox=\{frameSandbox\}/s);
  });
  it("SNS/블로그에서만 위쪽 메뉴를 고정하지 않아 원본 화면을 가리지 않는다", () => {
    expect(readFileSync("components/admin/admin-navigation.tsx", "utf8")).toContain('const sticky = page !== "sns-blog" && height > 0');
  });
});
