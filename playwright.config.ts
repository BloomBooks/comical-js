import { defineConfig } from "@playwright/test";

// Tests that drive Comical in a real (headless) Chromium, because Comical draws with
// paper.js on a canvas and positions everything from the layout of real elements.
// They load the built bundle, so `pnpm test` builds first.
export default defineConfig({
    testDir: "./tests",
    use: { browserName: "chromium", headless: true }
});
