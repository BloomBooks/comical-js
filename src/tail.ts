import paper = require("paper");
import { Comical } from "./comical";
import { TailSpec } from "./bubbleSpec";
import { Bubble } from "./bubble";
import { activateLayer } from "./utilities";
import { Handle } from "./handle";

// This is an abstract base class for tails. A concrete class must at least
// override makeShapes; if it has additional control points, it will probably
// override showHandles, adjustForChangedRoot(), and adjustForChangedTip().
// If it involves additional shapes not stored in pathStroke and pathFill,
// it should override fillPaths() and allPaths().
export class Tail {
    // The path representing the line around the tail.
    // This is usually defined but will be undefined in the
    // unusual case of the tail being inside the bubble.
    pathstroke?: paper.Path;
    // The path representing the space within the tail.
    // It will be undefined if the bubble is transparent
    // or the tail is inside the bubble.
    pathFill?: paper.Path;

    public debugMode!: boolean;

    lowerLayer!: paper.Layer;
    upperLayer!: paper.Layer;
    handleLayer!: paper.Layer;

    root!: paper.Point;
    tip!: paper.Point;
    spec!: TailSpec;
    bubble: Bubble | undefined;
    clickAction!: () => void;
    state!: string; // various values used during handle drag

    public constructor(
        root: paper.Point,
        tip: paper.Point,
        lowerLayer: paper.Layer,
        upperLayer: paper.Layer,
        handleLayer: paper.Layer,
        spec: TailSpec,
        bubble: Bubble | undefined
    ) {
        this.lowerLayer = lowerLayer;
        this.upperLayer = upperLayer;
        this.handleLayer = handleLayer;
        this.spec = spec;

        this.root = root;
        this.tip = tip;
        this.bubble = bubble;
    }

    getFillColor(): paper.Color {
        if (this.debugMode) {
            return new paper.Color("yellow");
        }
        if (this.bubble) {
            return this.bubble.getBackgroundColor();
        }
        return Comical.backColor;
    }

    // Make the shapes that implement the tail.
    // If there are existing shapes (typically representing an earlier tail position),
    // remove them after putting the new shapes in the same z-order and layer.
    public makeShapes() {
        throw new Error("Each subclass must implement makeShapes");
    }

    public fillPaths(): paper.Path[] {
        if (this.pathFill) {
            return [this.pathFill];
        } else {
            return [];
        }
    }

    public allPaths(): paper.Path[] {
        const result = this.fillPaths();
        if (this.pathstroke) {
            result.push(this.pathstroke);
        }
        return result;
    }

    public onClick(action: () => void): void {
        this.clickAction = action;
        this.allPaths().forEach(p => {
            Comical.setItemOnClick(p, action);
        });
    }

    adjustForChangedRoot(delta: paper.Point) {
        // a hook for subclasses to adjust anything AFTER the root has moved distance delta.
        // Called from inside adjustRoot, which takes care of calling makeShapes() and
        // persistSpecChanges() AFTER calling this.
    }

    // Move the tail to start at newRoot. If the bubble's outline has changed size, the tail is
    // drawn again even if the root has not moved, since a tail can start at the outline.
    adjustRoot(newRoot: paper.Point, outlineChangedSize: boolean): void {
        const delta = newRoot.subtract(this.root!);
        if (Math.abs(delta.x) + Math.abs(delta.y) < 0.0001) {
            // hasn't moved; very likely adjustSize triggered by an irrelevant change to object;
            // We MUST NOT trigger the mutation observer again, or we get an infinte loop that
            // freezes the whole page.
            // (Drawing the tail is safe, because it changes nothing that the observer watches.)
            if (outlineChangedSize) {
                this.makeShapes();
            }
            return;
        }
        this.root = newRoot;

        // If we're in batch initialization mode, defer the adjustment until all bubbles have outlines
        if (this.bubble) {
            const [, containerData] = Comical.comicalParentOf(this.bubble.content);
            if (containerData?.batchInitializing) {
                if (!containerData.pendingTailAdjustments) {
                    containerData.pendingTailAdjustments = [];
                }
                containerData.pendingTailAdjustments.push({ tail: this, delta });
                return;
            }
        }

        // We can do it now if we're not in a state where the set of outlines might
        // be incomplete.
        this.finishAdjustingRoot(delta);
    }

    // Do the part of adjustRoot that requires a complete set of bubble outlines.
    public finishAdjustingRoot(delta: paper.Point): void {
        this.adjustForChangedRoot(delta);
        this.makeShapes();
        this.persistSpecChanges();
    }

    adjustForChangedTip(delta: paper.Point) {
        // a hook for subclasses to adjust anything AFTER the tip has moved distance delta.
        // Called from inside adjustTip, which takes care of calling makeShapes() and
        // persistSpecChanges() AFTER calling this.
    }

    // Override in subclasses which always can't (like lineTail).
    public canUnite(): boolean {
        return this.pathstroke !== undefined;
    }

    public uniteBubbleShapes() {
        if (this.bubble) {
            this.bubble.uniteShapes();
        }
    }

    adjustTip(newTip: paper.Point): void {
        const delta = newTip.subtract(this.tip);
        if (Math.abs(delta.x) + Math.abs(delta.y) < 0.0001) {
            // hasn't moved; very likely adjustSize triggered by an irrelevant change to object;
            // We MUST NOT trigger the mutation observer again, or we get an infinte loop that
            // freezes the whole page.
            return;
        }
        this.tip = newTip;
        this.adjustForChangedTip(delta);
        this.makeShapes();
        if (this.spec) {
            this.spec.tipX = this.tip.x;
            this.spec.tipY = this.tip.y;
        }
        this.persistSpecChanges();
        this.uniteBubbleShapes();
    }

    // Erases the tail from the canvas
    remove() {
        this.allPaths().forEach(p => p.remove());
    }

    currentStartPoint(): paper.Point {
        if (this.bubble) {
            return this.bubble.calculateTailStartPoint();
        }
        return this.root;
    }

    public showHandles() {
        this.showHandlesInternal();

        if (this.isBubbleOverlappingParent()) {
            this.setTailAndHandleVisibility(false);
        }
    }

    okToMoveHandleTo(p: paper.Point): boolean {
        if (!this.bubble) {
            return true; // pathological, or maybe in testing...can't really test
        }
        return Comical.okToMoveTo(this.bubble.content, p);
    }

    protected showHandlesInternal() {
        // Setup event handlers
        this.state = "idle";
        activateLayer(this.handleLayer);

        this.handleLayer.visible = true;
        let tipHandle: Handle;

        if (!this.spec.joiner) {
            tipHandle = new Handle(this.handleLayer, this.tip, true /* auto mode*/);

            tipHandle.onDrag = (where: paper.Point) => {
                if (!this.okToMoveHandleTo(where)) {
                    return; // refuse to drag tip to a point inside a bubble
                }
                // tipHandle can't be undefined at this point
                const delta = where.subtract(tipHandle!.getPosition()).divide(2);
                tipHandle!.setPosition(where);
                this.tip = where;
                this.adjustForChangedTip(delta);
                this.makeShapes();

                // Update this.spec.tips to reflect the new handle positions
                this.spec.tipX = this.tip.x;
                this.spec.tipY = this.tip.y;
                this.persistSpecChanges();
                this.uniteBubbleShapes();
            };
        }
    }

    persistSpecChanges() {
        if (this.bubble) {
            this.bubble.persistBubbleSpecWithoutMonitoring();
        }
    }

    private isBubbleOverlappingParent(): boolean {
        if (this.bubble) {
            // Assumes that the parent is already drawn, which is probably reasonable because showHandles() doesn't happen until activateElement() is called, which isn't right away.
            const parentBubble = Comical.findParent(this.bubble);
            if (parentBubble) {
                if (this.bubble.isOverlapping(parentBubble)) {
                    return true;
                }
            }
        }

        return false;
    }

    public setTailAndHandleVisibility(newVisibility: boolean): void {
        this.allPaths().forEach(p => (p.visible = newVisibility));

        // ENHANCE: It'd be nice to hide the tipHandle too, but that doesn't make a difference yet.
    }

    // We basically want non-solid bubbles transparent, especially for the tip, so
    // you can see where the tip actually ends up. But if it's perfectly transparent,
    // paper.js doesn't register hit tests on the transparent part. So go for a very
    // small alpha.
    public static transparentColor: paper.Color = new paper.Color("#FFFFFF11");
}
