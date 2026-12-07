import { test, expect, Page } from "@playwright/test";
import * as path from "path";

// What one "visit" to a page leaves behind: each bubble's saved spec and the generated SVG.
interface VisitResult {
    specs: Record<string, string>;
    svg: string;
}

// A container like a Bloom picture holding three bubbles:
// - "handCurved": a speech bubble whose tail midpoint the user dragged (autoCurve off),
// - "autoCurved": a speech bubble whose tail midpoint Comical places (autoCurve on),
// - "parent" and "child": a family, joined by a joiner tail that initializeChild makes.
const pageHtml = `
<html><body style="margin:0">
<div id="container" style="position:relative;width:600px;height:450px">
    <div id="handCurved" style="position:absolute;left:41px;top:37px;width:151px;height:63px">Hand curved</div>
    <div id="autoCurved" style="position:absolute;left:331px;top:43px;width:147px;height:71px">Auto curved</div>
    <div id="parent" style="position:absolute;left:57px;top:251px;width:133px;height:57px">Parent</div>
    <div id="child" style="position:absolute;left:337px;top:301px;width:121px;height:51px">Child</div>
</div>
</body></html>`;

async function setUpPage(page: Page) {
    await page.setContent(pageHtml);
    await page.addScriptTag({ path: path.join(__dirname, "..", "dist", "index.js") });
    await page.evaluate(() => {
        const { Bubble, Comical } = (window as any).ComicalJS;
        const byId = (id: string) => document.getElementById(id)!;
        new Bubble(byId("handCurved")).setBubbleSpec({
            version: "1.0",
            style: "speech",
            tails: [{ tipX: 150.3, tipY: 190.7, midpointX: 97.13, midpointY: 151.37, autoCurve: false }],
            level: 1
        });
        new Bubble(byId("autoCurved")).setBubbleSpec({
            version: "1.0",
            style: "speech",
            tails: [{ tipX: 520.6, tipY: 210.2, midpointX: 470, midpointY: 160, autoCurve: true }],
            level: 2
        });
        new Bubble(byId("parent")).setBubbleSpec({
            version: "1.0",
            style: "speech",
            tails: [{ tipX: 260.4, tipY: 410.9, midpointX: 230, midpointY: 380, autoCurve: false }],
            level: 3
        });
        // Like Bloom, make the child while Comical is editing the container.
        Comical.startEditing([byId("container")]);
        Comical.initializeChild(byId("child"), byId("parent"));
        Comical.stopEditing();
    });
}

// Do what Bloom does when the user visits a page and leaves it: draw the bubbles
// from their saved specs, then turn the drawing back into an SVG.
async function visit(page: Page): Promise<VisitResult> {
    await page.evaluate(() => {
        const container = document.getElementById("container")!;
        container.querySelectorAll("svg.comical-generated").forEach(svg => svg.remove());
        (window as any).ComicalJS.Comical.startEditing([container]);
    });
    // Tail adjustments may wait (on a timer) until every bubble has its outline.
    // activeContainers is internal, but it is the only signal that drawing is finished.
    await page.waitForFunction(() => {
        const comical = (window as any).ComicalJS.Comical;
        const data = comical.activeContainers.get(document.getElementById("container"));
        return data && data.batchInitializing === false;
    });
    return page.evaluate(() => {
        const container = document.getElementById("container")!;
        (window as any).ComicalJS.Comical.stopEditing();
        const specs: Record<string, string> = {};
        container.querySelectorAll("[data-bubble]").forEach(e => {
            specs[e.id] = e.getAttribute("data-bubble")!;
        });
        const svg = container.querySelector("svg.comical-generated");
        if (!svg) {
            throw new Error("stopEditing did not produce an svg.comical-generated");
        }
        // uniqueIds() gives the ids a fresh random prefix on every export, so a client that
        // wants to know whether the drawing changed (Bloom does) ignores them.
        const copy = svg.cloneNode(true) as Element;
        copy.querySelectorAll("[id]").forEach(e => e.removeAttribute("id"));
        return { specs, svg: copy.outerHTML };
    });
}

function tailOf(result: VisitResult, id: string) {
    return JSON.parse(result.specs[id].replace(/`/g, '"')).tails[0];
}

test("visiting a page again changes neither the bubble specs nor the generated SVG", async ({ page }) => {
    await setUpPage(page);

    // The first visit may settle values that were never drawn (the child's new joiner,
    // the auto-curved midpoint). After that, a visit must leave everything as it was.
    const first = await visit(page);
    expect(Object.keys(first.specs).sort()).toEqual(["autoCurved", "child", "handCurved", "parent"]);
    expect(tailOf(first, "child").joiner).toBe(true);

    const second = await visit(page);
    const third = await visit(page);

    expect(second.specs).toEqual(first.specs);
    expect(third.specs).toEqual(second.specs);
    expect(third.svg).toEqual(second.svg);
});

test("drawing keeps the midpoint the user gave a tail", async ({ page }) => {
    await setUpPage(page);
    const result = await visit(page);
    const tail = tailOf(result, "handCurved");
    expect(tail.midpointX).toBe(97.13);
    expect(tail.midpointY).toBe(151.37);
});
