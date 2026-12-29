package io.github.clleb.bestmove;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** The only full screen of the app: explains the pawn and switches it on or off. */
public class MainActivity extends Activity {
    private Button main;
    private TextView hint, blocked;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        int p = Ui.dp(this, 24);
        col.setPadding(p, p * 2, p, p);

        ImageView pawn = new ImageView(this);
        pawn.setImageResource(R.drawable.pawn);
        pawn.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        col.addView(pawn, new LinearLayout.LayoutParams(Ui.dp(this, 150), Ui.dp(this, 150)));
        col.addView(text("Bestmove", 28, true));
        col.addView(text("A little pawn that stays on your screen. Open any page or app with a chess board, tap the pawn, and it follows the game and shows your best move on that board.", 16, false));
        hint = text("", 15, false);
        col.addView(hint);
        main = new Button(this);
        main.setAllCaps(false);
        main.setTextSize(18);
        main.setTextColor(0xFFFFFFFF);
        main.setBackground(Ui.round(this, 0xFF1B1B1B, 0, 14));
        main.setOnClickListener(v -> next());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, Ui.dp(this, 56));
        lp.topMargin = Ui.dp(this, 20);
        lp.bottomMargin = Ui.dp(this, 20);
        col.addView(main, lp);
        blocked = text("Is the switch greyed out or \u201crestricted\u201d? Android does that for apps from outside the Play Store. Tap here, then the \u22ee menu in the corner, then \u201cAllow restricted settings\u201d.", 14, false);
        blocked.setBackground(Ui.round(this, 0xFFF1F1F1, 0, 12));
        int q = Ui.dp(this, 12);
        blocked.setPadding(q, q, q, q);
        blocked.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, -2);
        bp.bottomMargin = q;
        col.addView(blocked, bp);
        col.addView(text("Everything happens on this device. The app has no internet permission and cannot read text or typing. Pictures of the screen are never saved.", 14, false));
        col.addView(text("For learning, puzzles, bots and finished games. Using help in a live game against a person is cheating and gets accounts closed.", 14, false));

        ScrollView s = new ScrollView(this);
        s.setFillViewport(true);
        s.setFitsSystemWindows(true);
        s.addView(col, new ScrollView.LayoutParams(Math.min(getResources().getDisplayMetrics().widthPixels, Ui.dp(this, 560)), -2, Gravity.CENTER_HORIZONTAL));
        setContentView(s);
    }

    private TextView text(String s, int size, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(bold ? 0xFF111111 : 0xFF444444);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));
        return t;
    }

    private final Runnable watch = new Runnable() {
        @Override public void run() { refresh(); main.postDelayed(this, 700); }
    };

    @Override protected void onResume() { super.onResume(); watch.run(); }
    @Override protected void onPause() { super.onPause(); main.removeCallbacks(watch); }

    private void refresh() {
        PawnService s = PawnService.live;
        if (s == null) {
            hint.setText("Switch it on once and it stays on: find \u201cBestmove pawn\u201d in Accessibility settings (on Samsung under \u201cInstalled apps\u201d) and turn it on.");
            main.setText("Open Accessibility settings");
            blocked.setVisibility(Build.VERSION.SDK_INT >= 33 ? View.VISIBLE : View.GONE);
        } else {
            hint.setText(s.shown() ? "The pawn is on your screen. Tap it to follow a game: your move appears on the pawn, like g5\u2192f7. Tap again to stop. Hold it for details." : "The pawn is put away.");
            main.setText(s.shown() ? "Put the pawn away" : "Bring the pawn back");
            blocked.setVisibility(View.GONE);
        }
    }

    private void next() {
        PawnService s = PawnService.live;
        if (s == null) startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
        else s.set(!s.shown());
        refresh();
    }
}
