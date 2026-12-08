import { test, expect, Page } from "@playwright/test";
import * as path from "path";

// Which bubble a point lands on, where bubbles overlap. Comical draws a higher level in front,
// and among bubbles at one level (a parent and its children), the browser paints the one
// later in the document in front.
//
// "parent" and "child" are a family at one level, with the child wholly inside the parent.
// "caption" is a transparent caption at a higher level, over the left of the parent; it draws
// nothing. "untouchable" is a speech bubble at the highest level, over the right of the parent,
// that takes no pointer events.
const pageHtml = `
<html><body style="margin:0">
<div id="container" style="position:relative;width:600px;height:450px">
    <div id="parent" style="position:absolute;left:60px;top:60px;width:400px;height:240px">Parent</div>
    <div id="child" style="position:absolute;left:210px;top:150px;width:100px;height:60px">Child</div>
    <div id="caption" style="position:absolute;left:70px;top:150px;width:60px;height:60px">Caption</div>
    <div id="untouchable" style="position:absolute;left:380px;top:150px;width:60px;height:60px;pointer-events:none">No</div>
</div>
</body></html>`;

const middleOfChild = { x: 260, y: 180 };
const middleOfCaption = { x: 100, y: 180 };
const middleOfUntouchable = { x: 410, y: 180 };

async function setUpPage(page: Page) {
    await page.setContent(pageHtml);
    await page.addScriptTag({ path: path.join(__dirname, "..", "dist", "index.js") });
    await page.evaluate(() => {
        const { Bubble, Comical } = (window as any).ComicalJS;
        const byId = (id: string) => document.getElementById(id)!;
        new Bubble(byId("parent")).setBubbleSpec({ version: "1.0", style: "speech", tails: [], level: 1 });
        new Bubble(byId("caption")).setBubbleSpec({
            version: "1.0",
            style: "caption",
            tails: [],
            level: 2,
            backgroundColors: ["transparent"]
        });
        new Bubble(byId("untouchable")).setBubbleSpec({ version: "1.0", style: "speech", tails: [], level: 3 });
        // Like Bloom, make the child while Comical is editing the container. Editing it again
        // afterwards puts the child in the list of bubbles that the hit functions search.
        Comical.startEditing([byId("container")]);
        Comical.initializeChild(byId("child"), byId("parent"));
        Comical.stopEditing();
        Comical.startEditing([byId("container")]);
    });
    // Shapes may be made asynchronously; wait until every bubble has one.
    await page.waitForFunction(() => {
        const comical = (window as any).ComicalJS.Comical;
        const data = comical.activeContainers.get(document.getElementById("container"));
        return data && data.batchInitializing === false;
    });
}

// The id of the content of the bubble that the named Comical function finds at the point.
async function bubbleFoundAt(
    page: Page,
    functionName: "getBubbleHit" | "getDrawnBubbleHit",
    point: { x: number; y: number }
): Promise<string | undefined> {
    return page.evaluate(
        ([name, x, y]) => {
            const comical = (window as any).ComicalJS.Comical;
            return comical[name](document.getElementById("container"), x, y)?.content.id;
        },
        [functionName, point.x, point.y] as const
    );
}

async function levelOf(page: Page, id: string): Promise<number> {
    return page.evaluate(i => {
        const { Bubble } = (window as any).ComicalJS;
        return Bubble.getBubbleSpec(document.getElementById(i)).level;
    }, id);
}

test("a point where a child lies over its parent is on the child", async ({ page }) => {
    await setUpPage(page);
    // Sanity check: initializeChild made the two one family at one level.
    expect(await levelOf(page, "child")).toBe(await levelOf(page, "parent"));

    expect(await bubbleFoundAt(page, "getBubbleHit", middleOfChild)).toBe("child");
    expect(await bubbleFoundAt(page, "getDrawnBubbleHit", middleOfChild)).toBe("child");
});

test("a point on the parent that the child does not cover is on the parent", async ({ page }) => {
    await setUpPage(page);

    expect(await bubbleFoundAt(page, "getDrawnBubbleHit", { x: 160, y: 100 })).toBe("parent");
});

test("getDrawnBubbleHit passes over a transparent bubble, which getBubbleHit finds", async ({ page }) => {
    await setUpPage(page);
    expect(await bubbleFoundAt(page, "getBubbleHit", middleOfCaption)).toBe("caption");

    expect(await bubbleFoundAt(page, "getDrawnBubbleHit", middleOfCaption)).toBe("parent");
});

test("getDrawnBubbleHit passes over a bubble that takes no pointer events", async ({ page }) => {
    await setUpPage(page);
    expect(await bubbleFoundAt(page, "getBubbleHit", middleOfUntouchable)).toBe("untouchable");

    expect(await bubbleFoundAt(page, "getDrawnBubbleHit", middleOfUntouchable)).toBe("parent");
});

test("getDrawnBubbleHit finds nothing where no bubble is drawn", async ({ page }) => {
    await setUpPage(page);

    expect(await bubbleFoundAt(page, "getDrawnBubbleHit", { x: 550, y: 420 })).toBeUndefined();
});

// Comical moves a tail's midpoint out of the bubbles it lands in. A parent and its children
// are drawn as one shape, so a midpoint in a child that lies wholly inside its parent must end
// up outside the parent too.
test("movePointOutsideBubble moves a point in a child out of its parent as well", async ({ page }) => {
    await setUpPage(page);

    const result = await page.evaluate(
        ([x, y]) => {
            const comical = (window as any).ComicalJS.Comical;
            const container = document.getElementById("container")!;
            const child = document.getElementById("child")!;
            // The bundle does not export paper.js, so borrow its Point from a bubble's outline.
            const Point = comical.activeContainers.get(container).bubbleList[0].outline.position.constructor;
            const start = new Point(x, y);
            const moved = comical.movePointOutsideBubble(child, start, new Point(x, 440), start);
            return { x: moved.x, y: moved.y, hit: comical.getBubbleHit(container, moved.x, moved.y)?.content.id };
        },
        [middleOfChild.x, middleOfChild.y] as const
    );

    // Sanity check: the point did move, down towards the bottom of the container.
    expect(result.y).toBeGreaterThan(middleOfChild.y);
    expect(result.hit).toBeUndefined();
});
