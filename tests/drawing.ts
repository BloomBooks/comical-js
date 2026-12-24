import { Page } from "@playwright/test";
import * as path from "path";

// Puts the html in the page, with the built Comical library.
export async function loadPageWithComical(page: Page, html: string) {
    await page.setContent(html);
    await page.addScriptTag({ path: path.join(__dirname, "..", "dist", "index.js") });
}

// Waits until Comical has drawn every bubble in the element with id "container". Shapes may be made
// asynchronously, and tail adjustments may wait (on a timer) until every bubble has its outline.
// activeContainers is internal, but it is the only signal that drawing is finished.
export async function waitUntilDrawn(page: Page) {
    await page.waitForFunction(() => {
        const comical = (window as any).ComicalJS.Comical;
        const data = comical.activeContainers.get(document.getElementById("container"));
        return data && data.batchInitializing === false;
    });
}
