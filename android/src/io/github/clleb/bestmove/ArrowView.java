package io.github.clleb.bestmove;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;

/** Draws the move over the board. Same shapes as core/arrow.js. Coordinates are screen pixels. */
final class ArrowView extends View {
    private static final int BLUE = 0xFF0A84FF;
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float x, y, s;
    private int[] from, to;

    ArrowView(Context c) { super(c); }

    void set(float x, float y, float size, String from, String to, boolean whiteBottom) {
        this.x = x; this.y = y; this.s = size / 8;
        this.from = cell(from, whiteBottom);
        this.to = cell(to, whiteBottom);
        invalidate();
    }

    private static int[] cell(String n, boolean up) {
        int f = n.charAt(0) - 'a', r = n.charAt(1) - '1';
        return new int[] {up ? f : 7 - f, up ? 7 - r : r};
    }

    @Override protected void onDraw(Canvas c) {
        if (from == null) return;
        int[] at = new int[2];
        getLocationOnScreen(at);
        c.translate(x - at[0], y - at[1]);
        ring(c, from);
        ring(c, to);
        float ax = (from[0] + .5f) * s, ay = (from[1] + .5f) * s, bx = (to[0] + .5f) * s, by = (to[1] + .5f) * s;
        float len = (float) Math.hypot(bx - ax, by - ay);
        c.save();
        c.translate(ax, ay);
        c.rotate((float) Math.toDegrees(Math.atan2(by - ay, bx - ax)));
        float w = s * .085f, wide = s * .23f, tail = s * .3f, tip = len - s * .06f, neck = tip - s * .36f;
        Path a = new Path();
        a.moveTo(tail, -w); a.lineTo(neck, -w); a.lineTo(neck, -wide); a.lineTo(tip, 0);
        a.lineTo(neck, wide); a.lineTo(neck, w); a.lineTo(tail, w); a.close();
        p.setStyle(Paint.Style.FILL); p.setColor(BLUE); c.drawPath(a, p);
        p.setStyle(Paint.Style.STROKE); p.setStrokeJoin(Paint.Join.ROUND); p.setStrokeWidth(s * .04f); p.setColor(0xFFFFFFFF); c.drawPath(a, p);
        c.restore();
    }

    private void ring(Canvas c, int[] q) {
        float l = (q[0] + .03f) * s, t = (q[1] + .03f) * s, e = .94f * s, r = .08f * s;
        p.setStyle(Paint.Style.FILL); p.setColor(0x2E0A84FF); c.drawRoundRect(l, t, l + e, t + e, r, r, p);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(s * .085f); p.setColor(0xFFFFFFFF); c.drawRoundRect(l, t, l + e, t + e, r, r, p);
        p.setStrokeWidth(s * .05f); p.setColor(BLUE); c.drawRoundRect(l, t, l + e, t + e, r, r, p);
    }
}
