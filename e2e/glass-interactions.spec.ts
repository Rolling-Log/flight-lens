import { expect, test, type Locator } from "@playwright/test";

async function expectPanelFields(region: Locator, count: number, height = 48) {
  await expect(region.locator('select, input:is([type="date"], [type="time"], [type="datetime-local"])')).toHaveCount(0);
  const fields = region.locator(".field-control");
  await expect(fields).toHaveCount(count);
  await expect(fields.locator("canvas, [data-glass-host]")).toHaveCount(0);
  const styles = await fields.evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.height, style.borderRadius, style.boxShadow, node.hasAttribute("data-glass-host")];
  }));
  for (const style of styles) expect(style).toEqual(["rgb(255, 255, 255)", height + "px", "13px", "none", false]);
}

test("glass controls retain keyboard navigation and recover after failed sign in", async ({ page }) => {
  let releaseRequest!: () => void;
  const responseGate = new Promise<void>(resolve => { releaseRequest = resolve; });
  let requests = 0;
  await page.route("**/api/auth/sign-in/email", async route => {
    requests++;
    await responseGate;
    await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid credentials" }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "登录航探" });
  const loginTab = dialog.getByRole("radio", { name: "登录", exact: true });
  await expectPanelFields(dialog, 2, 40);
  await loginTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "注册", exact: true })).toBeFocused();
  await expect(page.getByLabel("显示名称", {exact:true})).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(loginTab).toBeFocused();
  await dialog.getByLabel("邮箱", { exact: true }).fill("glass@example.test");
  await dialog.getByLabel("密码", { exact: true }).fill("test-password-123");
  await dialog.getByRole("button", { name: "登录", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "正在处理…" })).toBeDisabled();
  await expect(loginTab).toBeDisabled();
  await expect.poll(() => requests).toBe(1);
  releaseRequest();
  await expect(dialog.getByRole("status")).toContainText("未完成");
  await expect(dialog.getByRole("button", { name: "登录", exact: true })).toBeEnabled();
  await expect(dialog.getByLabel("邮箱", { exact: true })).toHaveValue("glass@example.test");
  await expect(dialog.getByLabel("密码", { exact: true })).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeFocused();
});

test("glass alert actions keep input and recover after a network error", async ({ page }) => {
  await page.route("**/v2/alerts", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { alerts: [], delivery: { serverSchedulingConfigured: true } } });
    } else await route.abort("failed");
  });
  await page.goto("/");
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await page.getByRole("radio", { name: "精确筛选" }).click();
  await page.getByRole("button", { name: "开始检索" }).click();
  await page.getByRole("button", { name: /价格判断：.*查看详情/ }).click();
  await expectPanelFields(page.locator(".result-filters"), 5);
  const historyTab = page.getByRole("radio", { name: "历史与判断" });
  await historyTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "价格提醒" })).toBeFocused();
  await expectPanelFields(page.locator(".alert-form"), 3);
  const create = page.getByRole("button", { name: "创建提醒", exact: true });
  await expect(create).toBeDisabled();
  await page.getByLabel("ntfy Topic").fill("glass-state-test");
  await create.click();
  await expect(page.getByRole("dialog", { name: "价格历史与提醒" }).getByRole("status")).toContainText("连接失败");
  await expect(create).toBeEnabled();
  await expect(page.getByLabel("ntfy Topic")).toHaveValue("glass-state-test");
});


test("destination lookup opens an editable itinerary on a short display",async ({page}) => {
  await page.setViewportSize({width:1280,height:640});
  await page.goto("/");
  const input = page.getByPlaceholder("目的地、机场或三字码");
  await input.fill("PEK");
  await page.getByText(/首都国际机场/).first().click();
  await expect(page.getByLabel("目的地", {exact:true})).toHaveValue(/PEK/);
  await expect(page.getByRole("radio",{name:"精确筛选"})).toBeChecked();
  const panel = page.locator(".panel-scroll");
  expect(await panel.evaluate(el=> el.scrollHeight>el.clientHeight)).toBe(true);
  await page.getByRole("button",{name:"开始检索"}).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button",{name:"开始检索"})).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});


test("the sample menu fills the planner without sending a search", async ({ page }) => {
  await page.goto("/");
  await page.locator(".hero-search").click();
  await page.getByRole("button", {name:"行程示例"}).click();
  await page.getByRole("menuitem", {name:"国际单程"}).click();
  await expect(page.getByLabel("描述你的行程")).toHaveValue(/广州飞新加坡/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "规划行程" })).toBeVisible();
  await page.getByRole("button", {name:"关闭搜索面板"}).click();
  await expect(page.locator(".hero-search")).toBeFocused();
});

test("planner keeps the circular close control and a single quiet field surface", async ({ page }) => {
  await page.setViewportSize({ width: 1460, height: 666 });
  await page.goto("/");
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  const examples = page.getByRole("button", { name: "行程示例" });
  await expect(examples).toHaveAttribute("data-glass-tempo", "quick");
  await expect(examples).toHaveAttribute("data-glass-fill", "");
  await page.getByRole("radio", { name: "精确筛选" }).click();

  const close = page.getByRole("button", { name: "关闭搜索面板" });
  await expect(close).toHaveCSS("height", "40px");
  await expect(close).toHaveCSS("width", "40px");
  await expect(close).toHaveAttribute("data-glass-host", "");
  const cabin = page.getByRole("combobox", { name: "舱位" });
  await expectPanelFields(page.locator(".form-panel"), 13);
  await cabin.click();
  await page.getByRole("option", { name: "商务舱", exact: true }).click();
  await expect(cabin).toHaveText("商务舱");
  await close.click();
  await expect(page.locator(".hero-search")).toBeFocused();
});

test("calendar enforces the return boundary across months and keeps focus in the planner", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await page.getByRole("radio", { name: "精确筛选" }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const departure = button("出发日期");
  const inbound = button("返程日期");
  const calendar = page.locator(".date-popup");
  await departure.click();
  await expect(calendar).toBeInViewport({ ratio: 1 });
  await button("下个月").click();
  await button("下个月").click();
  await calendar.locator('[data-value$="-01"]').click();
  await expect(inbound).toHaveText("选择日期");
  await page.getByRole("button", { name: "开始检索" }).click();
  await expect(page.locator(".search-footer").getByRole("alert")).toContainText("返程日期");
  await inbound.click();
  await expect(calendar.locator('[data-value$="-01"]')).toHaveAttribute("aria-disabled", "true");
  await calendar.locator('[data-value$="-02"]').click();
  await expect(inbound).toHaveText((await departure.innerText()).slice(0, -2) + "02");
  await expect(page.locator(".search-footer").getByRole("alert")).toHaveCount(0);
  await inbound.click();
  await page.keyboard.press("Escape");
  await expect(inbound).toBeFocused();
  await page.getByRole("radio", { name: "单程", exact: true }).click();
  await expect(inbound).toBeDisabled();
  await page.getByRole("radio", { name: "往返", exact: true }).click();
  await expect(inbound).toBeEnabled();
});

test("time wheels commit minutes, discard canceled changes and clear optional bounds", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await page.getByRole("radio", { name: "精确筛选" }).click();
  const early = page.getByRole("button", { name: "最早起飞" });
  await page.locator(".search-dialog .panel-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await early.click();
  await expect(page.locator(".time-popup")).toBeInViewport({ ratio: 1 });
  await page.locator('[data-reel="minute"] input').pressSequentially("17");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await expect(early).toHaveText("06:17");
  await early.click();
  await page.locator('[data-reel="hour"] input').pressSequentially("08");
  await page.keyboard.press("Escape");
  await expect(early).toBeFocused();
  await expect(early).toHaveText("06:17");
  await early.click();
  await page.getByRole("button", { name: "不限", exact: true }).click();
  await expect(early).toHaveText("不限");
  await expect(page.getByRole("button", { name: "最晚起飞" })).toHaveText("22:00");
});

test("only the tool glass is softened, leaving controls and primary actions legible", async ({ page }) => {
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
