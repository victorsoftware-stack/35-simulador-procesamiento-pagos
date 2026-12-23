import { expect, test } from "@playwright/test";

test.describe("KoraPay Sandbox E2E Flows", () => {
  test("supports ES/EN language toggle, Light/Dark theme toggle, and responsive mobile layout", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText(/MODO SANDBOX/i)).toBeVisible();

    // Switch ES -> EN
    await page.getByTestId("lang-toggle").click();
    await expect(page.getByText(/SANDBOX \/ SIMULATION MODE/i)).toBeVisible();

    // Toggle Dark Mode
    await page.getByTestId("theme-toggle").click();
    const isDark = await page.evaluate(() =>
      document.documentElement.classList.contains("dark")
    );
    expect(isDark).toBe(true);

    // Responsive mobile viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("KoraPay")).toBeVisible();
  });

  test("processes approved payment, declined payment, and 3DS OTP challenge in Checkout", async ({
    page,
  }) => {
    await page.goto("/checkout");

    // 1. Approved Visa payment
    await page.getByTestId("autofill-visa_ok").click();
    await page.getByTestId("pay-submit").click();
    await expect(page.getByTestId("payment-result")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("payment-result")).toContainText("KP-");

    // 2. Insufficient funds declined payment
    await page.goto("/checkout");
    await page.getByTestId("autofill-visa_nsf").click();
    await page.getByTestId("pay-submit").click();
    await expect(page.getByTestId("payment-result")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("payment-result")).toContainText(
      "insufficient_funds"
    );

    // 3. Full 3DS OTP challenge flow
    await page.goto("/checkout");
    await page.getByTestId("autofill-visa_3ds").click();
    await page.getByTestId("pay-submit").click();
    await expect(page.getByTestId("threeds-modal")).toBeVisible({
      timeout: 15000,
    });
    await page.getByTestId("threeds-otp-input").fill("123456");
    await page.getByTestId("threeds-verify-btn").click();
    await expect(page.getByTestId("payment-result")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("payment-result")).toContainText("KP-");
  });

  test("merchant logs in, inspects transaction, and issues partial refund", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByTestId("login-email").fill("merchant@korapay.dev");
    await page.getByTestId("login-password").fill("Sandbox123!");
    await page.getByTestId("login-submit").click();

    await page.waitForURL("**/dashboard", { timeout: 15000 });
    await page.getByTestId("tab-transactions").click();
    await page.getByTestId("inspect-KP-SEED-0001").click();
    await expect(page.getByTestId("tx-inspector")).toBeVisible();

    await page.getByTestId("partial-refund-input").fill("5.00");
    await page.getByTestId("action-refund-partial").click();
    await expect(page.getByText(/succeeded/i)).toBeVisible({ timeout: 10000 });
  });
});
