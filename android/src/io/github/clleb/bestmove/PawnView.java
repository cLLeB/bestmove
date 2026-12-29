package io.github.clleb.bestmove;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.os.SystemClock;
import android.view.View;

/** The floating pawn. Same drawing and moods as widget/bubble.html. */
final class PawnView extends View {
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG), line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path body = new Path(), smile = new Path();
    private String mood = "";
    private long since;

    PawnView(Context c) {
        super(c);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeCap(Paint.Cap.ROUND);
        body.moveTo(24, 60);
        body.cubicTo(24, 54, 28, 52, 30.5f, 47);
        body.cubicTo(31.5f, 45, 31.9f, 43, 32, 41.5f);
        body.lineTo(44, 41.5f);
        body.cubicTo(44.1f, 43, 44.5f, 45, 45.5f, 47);
        body.cubicTo(48, 52, 52, 54, 52, 60);
        body.close();
        smile.moveTo(35, 31.2f);
        smile.quadTo(38, 33.8f, 41, 31.2f);
        setContentDescription("Show my best move");
        blink.run();
    }

    private final Runnable blink = new Runnable() {
        @Override public void run() {
            if (mood.isEmpty()) { since = SystemClock.uptimeMillis(); invalidate(); }
            postDelayed(this, 5000);
        }
    };

    void mood(String m) { mood = m; since = SystemClock.uptimeMillis(); invalidate(); }

    @Override protected void onDraw(Canvas c) {
        float t = (SystemClock.uptimeMillis() - since) / 1000f, k = getWidth() / 76f;
        c.scale(k, k);
        fill.setColor(0xFFFFFFFF);
        c.drawCircle(38, 38, 33, fill);
        line.setColor(0xFF1B1B1B);
        line.setStrokeWidth(2.5f);
        c.drawCircle(38, 38, 33, line);
        boolean busy = mood.equals("busy"), moving = busy;
        if (busy) {
            line.setStrokeWidth(5);
            c.drawArc(new RectF(5, 5, 71, 71), t * 360 % 360, 80, false, line);
        }
        if (mood.equals("live")) { // a steady second ring says: I am watching the screen
            line.setStrokeWidth(3);
            c.drawCircle(38, 38, 28.5f, line);
        }
        c.save();
        if (mood.equals("happy") && t < 1) {
            c.translate(0, -6 * Math.abs((float) Math.sin(t * Math.PI * 2)));
            moving = true;
        }
        if (mood.equals("puzzled") && t < .4f) {
            c.rotate(7 * (float) Math.sin(t * Math.PI * 5), 38, 60);
            moving = true;
        }
        fill.setColor(0xFF1B1B1B);
        c.drawPath(body, fill);
        c.drawRoundRect(28, 37.5f, 48, 42.5f, 2.5f, 2.5f, fill);
        c.drawCircle(38, 26.5f, 12.5f, fill);
        fill.setColor(0xFFFFFFFF);
        float look = busy ? 1.5f * (float) Math.sin(t * 4.5) : 0, open = 2.6f;
        if (mood.isEmpty() && t < .2f) { open = 2.6f * Math.abs(1 - t * 10); moving = true; }
        c.drawOval(31.6f + look, 26 - open, 35.4f + look, 26 + open, fill);
        c.drawOval(40.6f + look, 26 - open, 44.4f + look, 26 + open, fill);
        line.setColor(0xFFFFFFFF);
        line.setStrokeWidth(1.7f);
        if (mood.equals("puzzled")) c.drawOval(36.3f, 30.5f, 39.7f, 34.3f, fill); else c.drawPath(smile, line);
        c.restore();
        if (moving) postInvalidateOnAnimation();
    }
}
