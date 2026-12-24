import { test, expect, Page } from "@playwright/test";
import { loadPageWithComical, waitUntilDrawn } from "./drawing";

// How wide a tail is where it comes out of its bubble. A tail narrows all the way to its tip, so
// one that starts at the center of the bubble has lost much of its width by the time it shows.
const pageHtml = `
<html><body style="margin:0">
<div id="container" style="position:relative;width:700px;height:500px">
    <div id="parent" style="position:absolute;left:60px;top:100px;width:252px;height:119px">Parent</div>
    <div id="child" style="position:absolute;left:400px;top:330px;width:120px;height:50px">Child</div>
</div>
</body></html>`;

// Draws a bubble of the given style that has a tail, and a child bubble. The midpoint that
// the tail has by default is well outside every shape of bubble, because a tail is already narrow there.
async function setUpPage(page: Page, style: string, tail = {}) {
    await loadPageWithComical(page, pageHtml);
    await page.evaluate(
        ([s, t]) => {
            const { Bubble, Comical } = (window as any).ComicalJS;
            const byId = (id: string) => document.getElementById(id)!;
            new Bubble(byId("parent")).setBubbleSpec({
                version: "1.0",
                style: s,
                tails: [{ tipX: 460, tipY: 260, midpointX: 400, midpointY: 205, autoCurve: false, ...t }],
                level: 1
            });
            // Like Bloom, make the child while Comical is editing the container. Editing it again
            // afterwards draws the tail that joins the two.
            Comical.startEditing([byId("container")]);
            Comical.initializeChild(byId("child"), byId("parent"));
            Comical.stopEditing();
            Comical.startEditing([byId("container")]);
        },
        [style, tail] as const
    );
    await waitUntilDrawn(page);
}

// The distance between the two points where the sides of the parent's tail cross its outline.
async function widthOfTailAtOutline(page: Page): Promise<number> {
    return page.evaluate(() => {
        const data = (window as any).ComicalJS.Comical.activeContainers.get(document.getElementById("container"));
        const parent = data.bubbleList.find((b: any) => b.content.id === "parent");
        const crossings = parent.tails[0].pathstroke.getIntersections(parent.outline);
        if (crossings.length !== 2) {
            throw new Error(`expected the tail to cross the outline twice, not ${crossings.length} times`);
        }
        return crossings[0].point.getDistance(crossings[1].point);
    });
}

// How far the middle of the base of a tail is from the center of the content of its bubble.
async function distanceOfBaseFromCenter(page: Page, id: string): Promise<number> {
    return page.evaluate(i => {
        const data = (window as any).ComicalJS.Comical.activeContainers.get(document.getElementById("container"));
        const bubble = data.bubbleList.find((b: any) => b.content.id === i);
        const tail = bubble.tails[0].pathstroke;
        const middle = tail.firstSegment.point.add(tail.lastSegment.point).divide(2);
        const e = bubble.content;
        return Math.hypot(middle.x - (e.offsetLeft + e.offsetWidth / 2), middle.y - (e.offsetTop + e.offsetHeight / 2));
    }, id);
}

for (const style of ["speech", "ellipse", "circle", "caption-withTail"]) {
    test(`the tail of a bubble of style ${style} is wide where it leaves the bubble`, async ({ page }) => {
        await setUpPage(page, style);

        // The base is 20 long, and a tail that started at the center would be less than 8 wide here.
        expect(await widthOfTailAtOutline(page)).toBeGreaterThan(14);
    });
}

test("the tail of a bubble with a spiky outline starts at the center of the bubble", async ({ page }) => {
    await setUpPage(page, "pointedArcs");

    expect(await distanceOfBaseFromCenter(page, "parent")).toBeLessThan(2);
});

test("the tail that joins an ellipse to its child starts at the center of the bubble", async ({ page }) => {
    await setUpPage(page, "ellipse");
    // Sanity check: the parent's own tail does start away from the center.
    expect(await distanceOfBaseFromCenter(page, "parent")).toBeGreaterThan(50);

    expect(await distanceOfBaseFromCenter(page, "child")).toBeLessThan(2);
});

// The circle is much taller than its content, so this point under the content is still inside it.
test("the tail of a circle starts at the center when its midpoint is inside the circle", async ({ page }) => {
    await setUpPage(page, "circle", { midpointX: 230, midpointY: 235 });

    expect(await distanceOfBaseFromCenter(page, "parent")).toBeLessThan(2);
});

for (const style of ["speech", "ellipse", "circle", "caption-withTail"]) {
    test(`the tail of a bubble of style ${style} follows its outline when the bubble shrinks around its center`, async ({
        page
    }) => {
        await setUpPage(page, style);
        const before = await distanceOfBaseFromCenter(page, "parent");

        await page.evaluate(() => {
            document.getElementById("parent")!.style.cssText =
                "position:absolute;left:126px;top:129px;width:120px;height:61px";
        });
        // Comical sees the new size through a mutation observer.
        await expect.poll(() => distanceOfBaseFromCenter(page, "parent")).toBeLessThan(before - 30);

        expect(await widthOfTailAtOutline(page)).toBeGreaterThan(14);
    });
}

// This tail leaves the right side of the bubble, turns back at its midpoint, crosses the bubble's
// bottom right corner, and ends below the bubble.
test("a tail that crosses its bubble again starts where it first leaves the bubble", async ({ page }) => {
    await setUpPage(page, "caption-withTail", { tipX: 250, tipY: 300, midpointX: 330, midpointY: 165 });

    const middleOfBase = await page.evaluate(() => {
        const data = (window as any).ComicalJS.Comical.activeContainers.get(document.getElementById("container"));
        const tail = data.bubbleList.find((b: any) => b.content.id === "parent").tails[0].pathstroke;
        return (tail.firstSegment.point.y + tail.lastSegment.point.y) / 2;
    });

    // It first leaves at about 164, and comes back in at about 217.
    expect(middleOfBase).toBeLessThan(172);
});

test("clicking the line of a caption selects the caption after it shrinks around its center", async ({ page }) => {
    await setUpPage(page, "caption");
    const activeId = () => page.evaluate(() => (window as any).ComicalJS.Comical.activeBubble?.content.id);
    await page.evaluate(() => {
        document.getElementById("parent")!.style.cssText =
            "position:absolute;left:126px;top:129px;width:120px;height:61px";
    });
    // Comical sees the new size through a mutation observer.
    await page.waitForFunction(() => {
        const data = (window as any).ComicalJS.Comical.activeContainers.get(document.getElementById("container"));
        return data.bubbleList.find((b: any) => b.content.id === "parent").outline.bounds.width < 200;
    });
    await page.evaluate(() => (window as any).ComicalJS.Comical.activateElement(document.getElementById("child")));
    expect(await activeId()).toBe("child");

    // A point on the line from the center (186, 159.5) to the tip (460, 260).
    await page.mouse.click(400, 238);

    expect(await activeId()).toBe("parent");
});
