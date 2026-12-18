import { expect, test, type Locator } from "@playwright/test";

// Frame-by-frame tracing stalls software WebGL on the CI runner.
if (process.env.CI) test.use({ deviceScaleFactor: 1, trace: "off", screenshot: "only-on-failure" });

test("only the tool glass is softened, leaving controls and primary actions legible", async ({ page }) => {
  test.setTimeout(120000);
  await page.route("**/hero/boeing-707.glb", route => route.abort());
  await page.goto("/");
  const expectSoftGlass = async (control: Locator) => {
    await expect(control).toHaveCSS("opacity", "1");
    const lens = control.locator(":scope > canvas[aria-hidden=true]");
    await expect(lens).toHaveCount(1);
    const strength = await lens.evaluate(canvas => Number(getComputedStyle(canvas).opacity));
    expect(strength).toBeGreaterThan(0.3);
    expect(strength).toBeLessThan(0.75);
  };
  await expectSoftGlass(page.getByLabel("航班工具"));
  await expectSoftGlass(page.getByRole("button", { name: "登录", exact: true }));
  await expectSoftGlass(page.getByRole("button", { name: "上传头像" }));
  await expectSoftGlass(page.getByRole("button", { name: /Boeing 707/ }));
  const start = page.getByRole("button", { name: "开始探索", exact: true });
  const about = page.getByRole("link", { name: "了解航探" });
  for (const action of [start, about]) await expect(action.locator(":scope > canvas")).toHaveCSS("opacity", "1");
  await start.click();
  await expectSoftGlass(page.getByRole("button", { name: "关闭搜索面板" }));
  await expectSoftGlass(page.getByRole("button", { name: "行程示例" }));
  await page.getByRole("radio", { name: "精确筛选" }).click();
  await page.getByRole("button", { name: "开始检索" }).click();
  await expectSoftGlass(page.getByRole("button", { name: /价格判断：/ }));
  await expectSoftGlass(page.getByRole("button", { name: /本次搜索覆盖：/ }));
  await expectSoftGlass(page.getByRole("button", { name: "价格排序" }));
  await expectSoftGlass(page.getByRole("button", { name: /打开心选/ }));
});
