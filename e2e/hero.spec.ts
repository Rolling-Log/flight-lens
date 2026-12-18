import { expect, test } from "@playwright/test";

// Frame-by-frame tracing stalls software WebGL on the CI runner.
if (process.env.CI) test.use({ trace: "off", screenshot: "only-on-failure" });

test.beforeEach(({}, testInfo) => {
  if (process.env.CI) test.setTimeout(120000);
  test.skip(testInfo.project.name !== "desktop-chromium", "Aircraft presentation is desktop only");
});

test("unavailable aircraft model keeps the local cover and search usable", async ({ page }) => {
  await page.route("**/hero/boeing-707.glb", route => route.abort());
  await page.goto("/");
  await expect(page.locator(".hero-fallback")).toBeVisible();
  await expect(page.getByRole("button", { name: "播放飞机动画" })).toBeDisabled();
  await expect(page.locator(".hero-loading")).toBeHidden({ timeout: 30000 });
  await expect(page.locator(".hero-fallback")).toHaveCSS("background-image", /boeing-707-poster/);
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "规划行程" })).toBeVisible();
});

test("slow aircraft loading gives feedback without blocking search and ends after rendering", async ({ page }, testInfo) => {
  test.setTimeout(process.env.CI ? 120000 : 60000);
  let releaseModel!: () => void;
  const gate = new Promise<void>(resolve => { releaseModel = resolve; });
  await page.route("**/hero/boeing-707.glb", async route => { await gate; await route.continue(); });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const loading = page.locator(".hero-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toContainText("正在准备飞行画面");
  expect(await loading.evaluate(element => getComputedStyle(element.querySelector(".hero-loading-orbit")!, "::before").animationName)).toBe("hero-loading-turn");
  await page.screenshot({ path: testInfo.outputPath("hero-loading.png") });
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "规划行程" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await loading.evaluate(element => getComputedStyle(element.querySelector(".hero-loading-orbit")!, "::before").animationName)).toBe("none");
  releaseModel();
  await expect(page.locator(".hero-aircraft-3d")).toHaveAttribute("data-ready", "true", { timeout: 30000 });
  await expect(loading).toBeHidden();
  await expect(page.locator(".hero-fallback")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("hero-glass-ready.png") });
});

test("WebGL drag returns to flight and preserves user pause", async ({ page }, testInfo) => {
  test.setTimeout(process.env.CI ? 120000 : 60000);
  await page.setViewportSize({ width: 1463, height: 661 });
  await page.goto("/");
  const aircraft = page.locator(".hero-aircraft-3d");
  await expect(aircraft).toHaveAttribute("data-ready", "true", { timeout: 30000 });
  await page.getByRole("button", { name: "暂停飞机动画" }).click();
  const time = await aircraft.getAttribute("data-flight-time");
  const bounds = await aircraft.boundingBox();
  await page.mouse.move(bounds!.width * .52, bounds!.height * .66);
  await page.mouse.down();
  await page.mouse.move(bounds!.width * .60, bounds!.height * .59, { steps: 4 });
  await expect(aircraft).toHaveAttribute("data-motion", "drag");
  expect(await aircraft.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
  await expect.poll(async () => Number(await aircraft.getAttribute("data-rotation-offset"))).toBeGreaterThan(.1);
  await page.screenshot({ path: testInfo.outputPath("aircraft-drag-surface.png") });
  expect(await aircraft.getAttribute("data-flight-time")).toBe(time);
  await page.mouse.up();
  await expect(aircraft).toHaveAttribute("data-motion", "flight", { timeout: 12000 });
  await expect.poll(async () => Number(await aircraft.getAttribute("data-rotation-offset"))).toBeLessThan(.001);
  expect(await aircraft.getAttribute("data-flight-time")).toBe(time);
  await expect(page.locator(".hero-media")).toHaveAttribute("data-playing", "false");
  await page.getByRole("button", { name: "播放飞机动画" }).click();
  await expect(page.locator(".hero-media")).toHaveAttribute("data-playing","true");
  await expect.poll(async () => Number(await aircraft.getAttribute("data-flight-time")), {timeout:12000}).toBeGreaterThan(Number(time));
  const phase = await aircraft.getAttribute("data-fan-phase");
  await expect.poll(() => aircraft.getAttribute("data-fan-phase")).not.toBe(phase);
  await page.mouse.move(bounds!.width * .52, bounds!.height * .62);
  await page.mouse.down();
  await expect(aircraft).toHaveAttribute("data-motion", "drag");
  const visibleMotion = await page.evaluate(async () => {
    const host = document.querySelector<HTMLElement>(".hero-aircraft-3d")!;
    const canvas = host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2")!;
    const dpr = canvas.width / canvas.clientWidth;
    const centers: { x: number; y: number }[] = JSON.parse(host.dataset.fanCenters!);
    // Compare the rotating hub and inner blades at the same CSS scale across DPRs.
    const radius = Math.round(12 * dpr);
    const side = 2 * radius;
    const readFans = () => new Promise<Uint8Array[]>(resolve => requestAnimationFrame(() => {
      resolve(centers.map(point => {
        const pixels = new Uint8Array(side * side * 4);
        gl.readPixels(Math.round(point.x * dpr) - radius, Math.round((canvas.clientHeight - point.y) * dpr) - radius, side, side, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      }));
    }));
    const frames = [await readFans()];
    const cloud = document.querySelector(".hero-clouds-foreground i")!;
    const positions = [cloud.getBoundingClientRect().x];
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setTimeout(resolve, 95));
      frames.push(await readFans());
      positions.push(cloud.getBoundingClientRect().x);
    }
    return {
      // Compare each blade pixel across the whole sequence. The stationary inlet
      // and the choice of initial rotor angle should not dilute visible motion.
      fans: centers.map((_, index) => {
        let moving = 0, total = 0;
        for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
          if ((x - radius) ** 2 + (y - radius) ** 2 > radius ** 2) continue;
          total++;
          const start = 4 * (y * side + x);
          for (let i = start; i < start + 3; i++) {
            const samples = frames.map(frame => frame[index][i]);
            if (Math.max(...samples) - Math.min(...samples) >= 6) {
              moving++;
              break;
            }
          }
        }
        return moving / total;
      }),
      cloudTravel: Math.max(...positions) - Math.min(...positions),
    };
  });
  expect(visibleMotion.fans).toHaveLength(4);
  for (const fraction of visibleMotion.fans) {
    expect(fraction, "Moving area per fan: " + visibleMotion.fans.join(", ")).toBeGreaterThan(.02);
  }
  expect(visibleMotion.cloudTravel).toBeGreaterThan(30);
  await page.mouse.up();
  await expect(aircraft).toHaveAttribute("data-motion", "flight", { timeout: 12000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".hero-media")).toHaveAttribute("data-playing", "false");
  await expect(page.getByRole("button", { name: "播放飞机动画" })).toBeDisabled();
  await aircraft.focus();
  await page.keyboard.down("ArrowLeft");
  await expect(aircraft).toHaveAttribute("data-motion", "drag");
  expect(await aircraft.evaluate(el => getComputedStyle(el, "::after").content)).toContain("方向键旋转");
  await page.keyboard.up("ArrowLeft");
  await expect(aircraft).toHaveAttribute("data-motion", "flight");
  await expect(aircraft).toHaveAttribute("data-rotation-offset", "0.00000");
});

test("daylight keeps the aircraft in its designated right column through the close and distant views", async ({ page }, testInfo) => {
  test.setTimeout(process.env.CI ? 120000 : 60000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/THREE.*(Error|INVALID)|VALIDATE_STATUS|shader error/i.test(message.text())) errors.push(message.text()); });
  await page.setViewportSize({ width: 1463, height: 661 });
  await page.goto("/");
  const aircraft = page.locator(".hero-aircraft-3d");
  await expect(aircraft).toHaveAttribute("data-ready", "true", { timeout: 30000 });
  const initialBounds = JSON.parse((await aircraft.getAttribute("data-aircraft-bounds"))!);
  expect(initialBounds.y + initialBounds.height).toBeLessThan(650);
  expect(initialBounds.width).toBeGreaterThan(900);
  for (const phase of [0, 6, 12, 18]) {
    if (phase) await page.waitForFunction(t => Number(document.querySelector<HTMLElement>(".hero-aircraft-3d")!.dataset.flightTime) >= t, phase, { timeout: process.env.CI ? 60000 : 20000 });
    const center = await page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(".hero-aircraft-3d canvas")!;
      const gl = canvas.getContext("webgl2")!;
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let area = 0, weightedX = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3];
        area += alpha;
        weightedX += ((i / 4) % canvas.width) * alpha;
      }
      resolve(weightedX / area / canvas.width);
    })));
    expect(center, `visual center at phase ${phase}`).toBeGreaterThan(.60);
    expect(center, `visual center at phase ${phase}`).toBeLessThan(.75);
    if (phase === 0) await page.screenshot({ path: testInfo.outputPath("aircraft-daylight.png") });
    if (phase === 12) {
      const farBounds = JSON.parse((await aircraft.getAttribute("data-aircraft-bounds"))!);
      expect(initialBounds.width / farBounds.width).toBeGreaterThan(1.2);
    }
  }
  expect(errors).toEqual([]);
  await page.getByRole("button", { name: "开始探索", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "规划行程" })).toBeVisible();
});
