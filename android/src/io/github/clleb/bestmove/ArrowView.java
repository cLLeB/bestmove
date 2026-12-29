package io.github.clleb.bestmove;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;

/** A faint line over the board. Same shape as hint() in core/arrow.js. Coordinates are screen pixels. */
final class ArrowView extends View {
    private static final int INK = 0xFF1B1B1B;
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float x, y, s;
    private int[] from, to;

    ArrowView(Context c) {
        super(c);
        setAlpha(.38f);
        p.setColor(INK);
        p.setStrokeCap(Paint.Cap.ROUND);
    }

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
        float ax = (from[0] + .5f) * s, ay = (from[1] + .5f) * s, bx = (to[0] + .5f) * s, by = (to[1] + .5f) * s;
        float len = (float) Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
        float ex = bx - ux * s * .08f, ey = by - uy * s * .08f;
        p.setStrokeWidth(s * .035f);
        c.drawLine(ax + ux * s * .3f, ay + uy * s * .3f, ex, ey, p);
        c.drawCircle(ex, ey, s * .075f, p);
    }
}
