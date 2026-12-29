package test.board;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.os.Bundle;
import android.view.View;
import java.io.InputStream;
import java.nio.ByteBuffer;

/** A pretend chess app: shows the position it is told, sliding the piece that moved. */
public class BoardActivity extends Activity {
    private final Bitmap[] men = new Bitmap[12];
    private String fen = "8/8/8/8/8/8/8/8", from = "", to = "";
    private boolean up = true;
    private float k = 1;
    private View board;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        try (InputStream in = getAssets().open("pieces-60px.rgba")) {
            for (int i = 0; i < 12; i++) {
                byte[] px = new byte[60 * 60 * 4];
                for (int n = 0; n < px.length; ) n += in.read(px, n, px.length - n);
                for (int p = 0; p < px.length; p += 4) for (int c = 0; c < 3; c++) px[p + c] = (byte) ((px[p + c] & 255) * (px[p + 3] & 255) / 255);
                men[i] = Bitmap.createBitmap(60, 60, Bitmap.Config.ARGB_8888);
                men[i].copyPixelsFromBuffer(ByteBuffer.wrap(px));
            }
        } catch (java.io.IOException e) { throw new RuntimeException(e); }
        board = new View(this) {
            private final Paint p = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas c) {
                c.drawColor(0xFF312E2B);
                float s = Math.min(getWidth(), getHeight() * 0.8f) / 8f, top = getHeight() * 0.28f;
                if (fen.isEmpty()) return;
                for (int i = 0; i < 64; i++) { p.setColor((i + i / 8) % 2 == 0 ? 0xFFEEEED2 : 0xFF769656); c.drawRect(i % 8 * s, top + i / 8 * s, i % 8 * s + s, top + i / 8 * s + s, p); }
                int f = 0, r = 0;
                for (char ch : fen.split(" ")[0].toCharArray()) {
                    if (ch == '/') { r++; f = 0; continue; }
                    if (Character.isDigit(ch)) { f += ch - '0'; continue; }
                    float x = up ? f : 7 - f, y = up ? r : 7 - r;
                    if (k < 1 && to.equals("" + (char) ('a' + f) + (8 - r))) {
                        int of = from.charAt(0) - 'a', or = 8 - (from.charAt(1) - '0');
                        x = x * k + (up ? of : 7 - of) * (1 - k); y = y * k + (up ? or : 7 - or) * (1 - k);
                    }
                    c.drawBitmap(men["PNBRQKpnbrqk".indexOf(ch)], null, new RectF(x * s, top + y * s, x * s + s, top + y * s + s), p);
                    f++;
                }
            }
        };
        setContentView(board);
        onNewIntent(getIntent());
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i.hasExtra("fen")) fen = i.getStringExtra("fen").replace('_', ' ');
        up = !"b".equals(i.getStringExtra("up"));
        from = i.getStringExtra("from"); to = i.getStringExtra("to");
        if (from == null || to == null) { k = 1; board.invalidate(); return; }
        ValueAnimator a = ValueAnimator.ofFloat(0, 1).setDuration(230);
        a.addUpdateListener(v -> { k = (float) v.getAnimatedValue(); board.invalidate(); });
        a.start();
    }
}
