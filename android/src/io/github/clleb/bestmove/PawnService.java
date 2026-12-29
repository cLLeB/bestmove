package io.github.clleb.bestmove;

import android.accessibilityservice.AccessibilityService;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.hardware.HardwareBuffer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Display;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps the pawn on the screen. An accessibility service, because that is the
 * one permission Android remembers: granted once, it survives restarts. It is
 * declared without access to window contents, so it can take screenshots and
 * draw over the screen but cannot read text or see what is typed.
 */
public class PawnService extends AccessibilityService {
    static volatile PawnService live;
    private static final String HOST = "bestmove.local";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final Map<String, Process> engines = new ConcurrentHashMap<>();
    private final Map<String, StringBuilder> said = new HashMap<>();
    private final Map<Integer, byte[]> shots = new ConcurrentHashMap<>();
    private WindowManager wm;
    private WebView brain;
    private PawnView pawn;
    private ArrowView arrow;
    private LinearLayout card;
    private WindowManager.LayoutParams pawnAt, cardAt;
    private boolean cardWanted, arrowWanted;
    private int cardHeight;
    private boolean tiny; // one line with the move, until the details are asked for
    private Rect board; // where the board was last seen, so the card can stay off it
    private long lastShot;

    /* ---------- life ---------- */

    /** Screen off: stop watching, so live mode cannot empty the battery in a pocket. */
    private final BroadcastReceiver asleep = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { act("{\"do\":\"stop\"}"); }
    };

    @Override protected void onServiceConnected() {
        live = this;
        wm = getSystemService(WindowManager.class);
        registerReceiver(asleep, new IntentFilter(Intent.ACTION_SCREEN_OFF));
        if (prefs().getBoolean("on", true)) show();
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) { }
    @Override public void onInterrupt() { }

    @Override public boolean onUnbind(Intent i) { hide(); live = null; return super.onUnbind(i); }
    @Override public void onDestroy() { unregisterReceiver(asleep); hide(); work.shutdownNow(); live = null; super.onDestroy(); }

    private SharedPreferences prefs() { return getSharedPreferences("pawn", MODE_PRIVATE); }
    boolean shown() { return pawn != null; }

    void set(boolean on) {
        prefs().edit().putBoolean("on", on).apply();
        if (on) show(); else hide();
    }

    private WindowManager.LayoutParams layer(int w, int h, int extra) {
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(w, h, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | extra, PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.LEFT;
        p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        return p;
    }

    private Point screen() {
        Rect r = wm.getMaximumWindowMetrics().getBounds();
        return new Point(r.width(), r.height());
    }

    private void show() {
        if (pawn != null) return;
        arrow = new ArrowView(this);
        arrow.setVisibility(View.GONE);
        wm.addView(arrow, layer(-1, -1, WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE));

        card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.round(this, 0xFFFFFFFF, 0xFF1B1B1B, 16));
        card.setPadding(Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 10));
        card.setVisibility(View.GONE);
        cardAt = layer(Ui.dp(this, 300), -2, 0);
        wm.addView(card, cardAt);

        pawn = new PawnView(this);
        int d = Ui.dp(this, 64);
        pawnAt = layer(d, d, 0);
        Point s = screen();
        pawnAt.x = Math.max(0, Math.min(s.x - d, prefs().getInt("x", s.x - d - Ui.dp(this, 6))));
        pawnAt.y = Math.max(0, Math.min(s.y - d, prefs().getInt("y", s.y / 6)));
        pawn.setOnTouchListener(new Drag());
        wm.addView(pawn, pawnAt);
        think();
    }

    private void hide() {
        if (brain != null) { brain.destroy(); brain = null; }
        for (String n : engines.keySet()) stop(n);
        if (pawn == null) return;
        for (View v : new View[] {pawn, card, arrow}) wm.removeView(v);
        pawn = null; card = null; arrow = null;
        cardWanted = arrowWanted = false;
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (pawn == null) return;
        Point s = screen();
        pawnAt.x = Math.max(0, Math.min(s.x - pawnAt.width, pawnAt.x));
        pawnAt.y = Math.max(0, Math.min(s.y - pawnAt.height, pawnAt.y));
        wm.updateViewLayout(pawn, pawnAt);
        arrow.setVisibility(View.GONE);
        arrowWanted = false;
        board = null;
        if (cardWanted) placeCard();
    }

    /** Tap: live mode on or off. Hold: one answer. Drag: move the pawn. */
    private final class Drag implements View.OnTouchListener {
        private float dx, dy;
        private int x0, y0;
        private boolean moved, held;
        private final Runnable hold = () -> {
            held = true;
            pawn.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            js("brain.tap()");
        };

        @Override public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    dx = e.getRawX(); dy = e.getRawY(); x0 = pawnAt.x; y0 = pawnAt.y; moved = held = false;
                    ui.postDelayed(hold, ViewConfiguration.getLongPressTimeout() + 100);
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float mx = e.getRawX() - dx, my = e.getRawY() - dy;
                    if (!moved && Math.hypot(mx, my) > ViewConfiguration.get(PawnService.this).getScaledTouchSlop()) {
                        moved = true;
                        ui.removeCallbacks(hold);
                    }
                    if (moved && !held) {
                        Point s = screen();
                        pawnAt.x = Math.max(0, Math.min(s.x - v.getWidth(), x0 + (int) mx));
                        pawnAt.y = Math.max(0, Math.min(s.y - v.getHeight(), y0 + (int) my));
                        wm.updateViewLayout(v, pawnAt);
                        if (cardWanted) placeCard();
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    ui.removeCallbacks(hold);
                    if (moved) prefs().edit().putInt("x", pawnAt.x).putInt("y", pawnAt.y).apply();
                    else if (!held) { v.performClick(); act("{\"do\":\"live\"}"); }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    ui.removeCallbacks(hold);
                    return true;
                default:
                    return false;
            }
        }
    }

    /* ---------- the shared code, in a page nobody sees ---------- */

    private void js(String code) { if (brain != null) brain.evaluateJavascript(code, null); }
    private void act(String json) { js("brain.act(" + json + ")"); }

    @SuppressWarnings("SetJavaScriptEnabled")
    private void think() {
        brain = new WebView(this);
        brain.getSettings().setJavaScriptEnabled(true);
        brain.getSettings().setAllowFileAccess(false);
        brain.addJavascriptInterface(new Bridge(), "phone");
        brain.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        brain.loadUrl("https://" + HOST + "/android.html");
    }

    /** Hands the page its own files and the latest screenshot. Nothing else is reachable. */
    private WebResourceResponse serve(Uri u) {
        String path = u.getPath() == null ? "" : u.getPath().substring(1);
        try {
            InputStream in = null;
            if (HOST.equals(u.getHost())) {
                if (path.startsWith("shot/")) {
                    byte[] b = shots.remove(Integer.parseInt(path.substring(5)));
                    if (b != null) in = new ByteArrayInputStream(b);
                } else in = getAssets().open("web/" + path);
            }
            if (in != null) {
                String t = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript" : "application/octet-stream";
                return new WebResourceResponse(t, t.startsWith("text") ? "utf-8" : null, 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), in);
            }
        } catch (IOException | NumberFormatException e) { /* not one of ours */ }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private final class Bridge {
        @JavascriptInterface public int cores() { return Runtime.getRuntime().availableProcessors(); }

        /** kind "full": whole screen without the widget. "peek": 64 x 64 thumbnail of a part, as it is. */
        @JavascriptInterface public void shoot(int id, String kind, int x, int y, int size) {
            boolean full = kind.equals("full");
            ui.post(() -> {
                if (pawn == null) return;
                Rect board = size > 0 ? new Rect(x, y, x + size, y + size) : null;
                if (full) cover(board, false);
                long wait = Math.max(full ? 90 : 0, lastShot + 345 - SystemClock.uptimeMillis());
                ui.postDelayed(() -> snap(id, full, board, 3), wait);
            });
        }

        @JavascriptInterface public boolean open(String name) { return start(name); }
        @JavascriptInterface public void send(String name, String line) {
            Process p = engines.get(name);
            if (p == null) return;
            try {
                OutputStream o = p.getOutputStream();
                o.write((line + "\n").getBytes(StandardCharsets.US_ASCII));
                o.flush();
            } catch (IOException e) { stop(name); }
        }
        @JavascriptInterface public void close(String name) { stop(name); }

        @JavascriptInterface public void overlay(String d) { ui.post(() -> drawArrow(d)); }
        @JavascriptInterface public void restore() { ui.post(() -> cover(null, true)); }
        @JavascriptInterface public void card(String d) { ui.post(() -> { if (card != null) try { fill(new JSONObject(d)); } catch (JSONException e) { /* our own data */ } }); }
        @JavascriptInterface public void mood(String m) { ui.post(() -> { if (pawn != null) pawn.mood(m); }); }
        @JavascriptInterface public void hide(String what) {
            ui.post(() -> {
                if (pawn == null) return;
                if (what.equals("card")) { cardWanted = false; card.setVisibility(View.GONE); }
                if (what.equals("overlay")) { arrowWanted = false; arrow.setVisibility(View.GONE); }
            });
        }
        @JavascriptInterface public void site(String fen) {
            String f = fen.matches("[0-9a-hA-Zknpqrw/ -]{1,99}") ? "#fen=" + fen.replace(' ', '_') : "";
            ui.post(() -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://clleb.github.io/bestmove/" + f)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        }
    }

    /* ---------- screenshots ---------- */

    /** Takes our own windows off the screen for a photograph, and puts them back. */
    private void cover(Rect board, boolean back) {
        if (pawn == null) return;
        if (back) {
            pawn.setVisibility(View.VISIBLE);
            card.setVisibility(cardWanted ? View.VISIBLE : View.GONE);
            arrow.setVisibility(arrowWanted ? View.VISIBLE : View.GONE);
            return;
        }
        arrow.setVisibility(View.GONE);
        if (over(pawnAt, pawnAt.height, board)) pawn.setVisibility(View.INVISIBLE);
        if (over(cardAt, cardHeight, board)) card.setVisibility(View.INVISIBLE);
    }

    private boolean over(WindowManager.LayoutParams p, int h, Rect board) {
        return board == null || Rect.intersects(board, new Rect(p.x, p.y, p.x + p.width, p.y + h));
    }

    private void snap(int id, boolean full, Rect part, int tries) {
        if (pawn == null) return;
        lastShot = SystemClock.uptimeMillis();
        takeScreenshot(Display.DEFAULT_DISPLAY, work, new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult r) {
                HardwareBuffer hb = r.getHardwareBuffer();
                byte[] out = null;
                try {
                    Bitmap hw = Bitmap.wrapHardwareBuffer(hb, r.getColorSpace());
                    if (hw != null) {
                        Bitmap soft = hw.copy(Bitmap.Config.ARGB_8888, false);
                        hw.recycle();
                        out = full ? pack(soft) : thumb(soft, part);
                        soft.recycle();
                    }
                } finally { hb.close(); }
                byte[] done = out;
                ui.post(() -> {
                    if (full && pawn != null) { pawn.setVisibility(View.VISIBLE); card.setVisibility(cardWanted ? View.VISIBLE : View.GONE); }
                    answer(id, done);
                });
            }
            @Override public void onFailure(int code) {
                ui.postDelayed(() -> {
                    if (code == ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT && tries > 0) snap(id, full, part, tries - 1);
                    else { cover(null, true); answer(id, null); }
                }, 350);
            }
        });
    }

    private void answer(int id, byte[] b) {
        if (b != null) shots.put(id, b);
        js("shot(" + id + "," + (b != null) + ")");
    }

    private static byte[] pack(Bitmap b) {
        ByteBuffer o = ByteBuffer.allocate(8 + b.getWidth() * b.getHeight() * 4).order(ByteOrder.LITTLE_ENDIAN);
        o.putInt(b.getWidth()).putInt(b.getHeight());
        b.copyPixelsToBuffer(o);
        return o.array();
    }

    /** Same thumbnail as the Windows side: the mean colour of each of 64 x 64 cells. */
    private static byte[] thumb(Bitmap b, Rect part) {
        Rect r = part == null ? new Rect(0, 0, b.getWidth(), b.getHeight()) : new Rect(part);
        if (!r.intersect(0, 0, b.getWidth(), b.getHeight()) || r.width() < 64 || r.height() < 64) return new byte[64 * 64 * 3];
        int w = r.width(), h = r.height();
        int[] px = new int[w * h];
        b.getPixels(px, 0, w, r.left, r.top, w, h);
        byte[] out = new byte[64 * 64 * 3];
        for (int j = 0, k = 0; j < 64; j++) {
            int ya = j * h / 64, yb = Math.max(ya + 1, (j + 1) * h / 64);
            for (int i = 0; i < 64; i++) {
                int xa = i * w / 64, xb = Math.max(xa + 1, (i + 1) * w / 64), R = 0, G = 0, B = 0, n = 0;
                for (int y = ya; y < yb; y += 2) for (int x = xa; x < xb; x += 2) {
                    int c = px[y * w + x];
                    R += c >> 16 & 255; G += c >> 8 & 255; B += c & 255; n++;
                }
                out[k++] = (byte) (R / n); out[k++] = (byte) (G / n); out[k++] = (byte) (B / n);
            }
        }
        return out;
    }

    /* ---------- engines: separate programs inside the app ---------- */

    private boolean start(String name) {
        stop(name);
        File f = new File(getApplicationInfo().nativeLibraryDir, "lib" + name + ".so");
        if (!name.matches("[a-z]+") || !f.exists()) return false;
        try {
            Process p = new ProcessBuilder(f.getPath()).directory(getCacheDir()).redirectErrorStream(true).start();
            engines.put(name, p);
            Thread t = new Thread(() -> listen(name, p), name);
            t.setDaemon(true);
            t.start();
            return true;
        } catch (IOException e) { return false; }
    }

    private void listen(String name, Process p) {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.US_ASCII))) {
            for (String l; (l = r.readLine()) != null; ) {
                // Many lines arrive at once while thinking: send them over in batches.
                boolean first;
                synchronized (said) {
                    StringBuilder b = said.computeIfAbsent(name, k -> new StringBuilder());
                    first = b.length() == 0;
                    b.append(l).append('\n');
                }
                if (first) ui.postDelayed(() -> flush(name), 15);
            }
        } catch (IOException e) { /* closed */ }
        // Ended without being asked to: say so, unless a newer copy took its place.
        int code = -1;
        try { code = p.waitFor(); } catch (InterruptedException e) { /* leaving */ }
        android.util.Log.i("Bestmove", name + " ended with " + code);
        if (engines.remove(name, p)) ui.postDelayed(() -> js("heard(" + JSONObject.quote(name) + ",\"gone\")"), 40);
    }

    private void flush(String name) {
        String s;
        synchronized (said) { StringBuilder b = said.remove(name); s = b == null ? "" : b.toString(); }
        if (!s.isEmpty()) js("heard(" + JSONObject.quote(name) + "," + JSONObject.quote(s) + ")");
    }

    private void stop(String name) { Process p = engines.remove(name); if (p != null) p.destroy(); }

    /* ---------- the answer ---------- */

    private final Runnable fade = () -> { if (arrow != null) { arrowWanted = false; arrow.setVisibility(View.GONE); } };

    private void drawArrow(String json) {
        if (arrow == null) return;
        try {
            JSONObject d = new JSONObject(json), b = d.getJSONObject("box");
            arrow.set((float) b.getDouble("x"), (float) b.getDouble("y"), (float) b.getDouble("size"), d.getString("from"), d.getString("to"), d.getBoolean("whiteBottom"));
            int bx = (int) b.getDouble("x"), by = (int) b.getDouble("y"), bs = (int) b.getDouble("size");
            board = new Rect(bx, by, bx + bs, by + bs);
            arrowWanted = true;
            arrow.setVisibility(View.VISIBLE);
            ui.removeCallbacks(fade);
            if (!d.optBoolean("stay")) ui.postDelayed(fade, 14000);
        } catch (JSONException e) { /* our own data */ }
    }

    private TextView line(String s, float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, Ui.dp(this, 2), 0, Ui.dp(this, 2));
        return t;
    }

    private TextView cross() {
        TextView x = line("\u00d7", 22, 0xFF555555, false);
        x.setContentDescription("Close");
        x.setGravity(Gravity.CENTER);
        x.setOnClickListener(v -> act("{\"do\":\"close\"}"));
        return x;
    }

    private void button(LinearLayout row, String label, JSONObject action, boolean dark) {
        TextView b = line(label, 13, dark ? 0xFFFFFFFF : 0xFF222222, false);
        b.setGravity(Gravity.CENTER);
        b.setSingleLine(true);
        b.setMinHeight(Ui.dp(this, 36));
        b.setBackground(Ui.round(this, dark ? 0xFF1B1B1B : 0xFFFFFFFF, dark ? 0xFF1B1B1B : 0xFFCFCFCF, 10));
        b.setOnClickListener(v -> act(action.toString()));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
        if (row.getChildCount() > 0) p.leftMargin = Ui.dp(this, 6);
        row.addView(b, p);
    }

    private static JSONObject todo(String what) throws JSONException { return new JSONObject().put("do", what); }
    private static String side(String t) { return t.equals("w") ? "White" : "Black"; }

    private void fill(JSONObject d) throws JSONException {
        card.removeAllViews();
        String kind = d.getString("kind");
        if (kind.equals("none") || kind.equals("lost")) board = null;
        tiny = !d.optString("tiny").isEmpty();
        card.setPadding(Ui.dp(this, tiny ? 12 : 14), Ui.dp(this, tiny ? 0 : 8), Ui.dp(this, tiny ? 0 : 14), Ui.dp(this, tiny ? 0 : 10));
        if (tiny) {
            LinearLayout one = new LinearLayout(this);
            one.setGravity(Gravity.CENTER_VERTICAL);
            TextView t = line(d.getString("tiny"), 16, 0xFF111111, true);
            t.setSingleLine(true);
            t.setGravity(Gravity.CENTER_VERTICAL);
            t.setMinHeight(Ui.dp(this, 40));
            t.setOnClickListener(v -> act("{\"do\":\"more\"}"));
            one.addView(t);
            one.addView(cross(), new LinearLayout.LayoutParams(Ui.dp(this, 38), Ui.dp(this, 40)));
            card.addView(one);
            cardWanted = true;
            card.setVisibility(View.VISIBLE);
            placeCard();
            return;
        }
        boolean watching = d.optBoolean("live");
        String title = "", big = null, body = null, why = null, soft = null;
        LinearLayout row = new LinearLayout(this), more = new LinearLayout(this);
        String turn = d.optString("turn", "w"), other = turn.equals("w") ? "b" : "w";
        switch (kind) {
            case "move":
                title = d.optBoolean("mine", true) || d.optBoolean("both") ? "Best move for " + side(turn) : side(turn) + " to move, their best";
                big = d.getString("text");
                body = d.getString("san") + ", " + d.getString("score") + ". " + d.getString("verdict") + ".";
                why = d.optString("why");
                if (d.optInt("doubtful") > 0) soft = "Some squares were hard to read. Check the position if this looks wrong.";
                else if (!d.optString("note").isEmpty()) soft = d.optString("note");
                JSONArray o = d.getJSONArray("others");
                for (int i = 0; i < Math.min(2, o.length()); i++) button(more, o.getJSONObject(i).getString("san") + "  " + o.getJSONObject(i).optString("rank"), todo("other").put("move", o.getJSONObject(i)), false);
                button(row, watching ? "Stop live" : "Go live", todo("live"), true);
                if (watching) button(row, d.optBoolean("both") ? "Only my side" : "Both sides", todo("both"), false);
                else button(row, "I play " + side(other), todo("side"), false);
                button(row, "Turn", todo("turn-board"), false);
                break;
            case "wait":
                title = "Live";
                big = "Waiting for the other side";
                if (!d.isNull("played")) body = "Seen: " + d.getString("played");
                button(row, "Stop live", todo("live"), true);
                button(row, "Both sides", todo("both"), false);
                break;
            case "lost":
                title = "Live";
                big = "Looking for a board";
                body = "I will carry on when a chess board is on the screen.";
                button(row, "Stop live", todo("live"), true);
                break;
            case "none":
                title = "No board found";
                body = "I could not see a flat chess board on this screen. Make sure all 64 squares are visible, then tap me again.";
                if (watching) button(row, "Stop live", todo("live"), true);
                break;
            case "odd":
                title = "That position looks wrong";
                body = "I read a board, but it is not a possible position (" + d.optString("text") + ").";
                button(row, "Turn board", todo("turn-board"), false);
                button(row, "Fix on the site", todo("site"), false);
                break;
            case "over":
                title = "Game over";
                big = d.getString("over").equals("checkmate") ? "Checkmate: " + side(other) + " won" : "Stalemate: a draw";
                if (watching) button(row, "Stop live", todo("live"), true);
                break;
            default:
                title = "Something went wrong";
                body = d.optString("text");
        }
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(line(title, 12, 0xFF555555, false), new LinearLayout.LayoutParams(0, -2, 1));
        top.addView(cross(), new LinearLayout.LayoutParams(Ui.dp(this, 40), Ui.dp(this, 36)));
        card.addView(top);
        if (big != null) card.addView(line(big, 20, 0xFF111111, true));
        if (body != null && !body.isEmpty()) card.addView(line(body, 14, 0xFF333333, false));
        if (why != null && !why.isEmpty()) card.addView(line(why, 14, 0xFF333333, false));
        if (soft != null) card.addView(line(soft, 12, 0xFF666666, false));
        for (LinearLayout l : new LinearLayout[] {more, row}) if (l.getChildCount() > 0) {
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
            p.topMargin = Ui.dp(this, 6);
            card.addView(l, p);
        }
        cardWanted = true;
        card.setVisibility(View.VISIBLE);
        placeCard();
    }

    /** Beside the pawn if there is room, otherwise below or above it. */
    private void placeCard() {
        Point s = screen();
        int gap = Ui.dp(this, 6), w = Math.min(Ui.dp(this, 300), s.x - 2 * gap), d = pawnAt.width;
        if (tiny) {
            card.measure(View.MeasureSpec.makeMeasureSpec(s.x - 2 * gap, View.MeasureSpec.AT_MOST), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
            w = card.getMeasuredWidth();
        }
        card.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int h = cardHeight = card.getMeasuredHeight();
        cardAt.width = w;
        if (pawnAt.x >= w + 2 * gap) { cardAt.x = pawnAt.x - w - gap; cardAt.y = pawnAt.y + d / 2 - h / 2; }
        else if (s.x - pawnAt.x - d >= w + 2 * gap) { cardAt.x = pawnAt.x + d + gap; cardAt.y = pawnAt.y + d / 2 - h / 2; }
        else {
            cardAt.x = Math.max(gap, Math.min(s.x - w - gap, pawnAt.x + d / 2 - w / 2));
            cardAt.y = pawnAt.y + d + gap + h < s.y - gap * 6 ? pawnAt.y + d + gap : pawnAt.y - h - gap;
        }
        int top = gap * 4, bottom = Math.max(top, s.y - h - gap * 4), right = Math.max(gap, s.x - w - gap);
        cardAt.y = Math.max(top, Math.min(bottom, cardAt.y));
        if (board != null && over(cardAt, h, board)) {
            // Beside the pawn it would hide the board: take the place that hides the least of it.
            Rect me = new Rect(pawnAt.x, pawnAt.y, pawnAt.x + d, pawnAt.y + d);
            int x = cardAt.x, y = cardAt.y;
            int[][] places = {{x, y}, {x, board.top - h - gap}, {x, board.bottom + gap}, {me.left - w - gap, board.top - h - gap}, {me.right + gap, board.top - h - gap},
                {me.left - w - gap, board.bottom + gap}, {me.right + gap, board.bottom + gap}, {board.left - w - gap, y}, {board.right + gap, y}};
            double best = Double.MAX_VALUE;
            for (int[] q : places) {
                int cx = Math.max(gap, Math.min(right, q[0])), cy = Math.max(top, Math.min(bottom, q[1]));
                Rect c = new Rect(cx, cy, cx + w, cy + h);
                double cost = shared(c, board) + 3.0 * shared(c, me) + 0.5 * Math.hypot(c.centerX() - me.centerX(), c.centerY() - me.centerY());
                if (cost < best) { best = cost; cardAt.x = cx; cardAt.y = cy; }
            }
        }
        wm.updateViewLayout(card, cardAt);
    }

    private static int shared(Rect a, Rect b) {
        return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    }
}
