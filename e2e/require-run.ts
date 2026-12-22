import type { Reporter, TestResult } from "@playwright/test/reporter";

export default class RequireRun implements Reporter {
  ran = false;
  onTestEnd(_: unknown, result: TestResult) {
    if (result.status !== "skipped") this.ran = true;
  }
  async onEnd() {
    if (!this.ran) {
      console.error("No Playwright tests ran");
      return { status: "failed" as const };
    }
  }
}
