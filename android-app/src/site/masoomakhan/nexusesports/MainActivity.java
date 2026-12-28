package site.masoomakhan.nexusesports;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.Gravity;
import android.widget.*;
import android.support.customtabs.ICustomTabsCallback;
import android.support.customtabs.ICustomTabsService;
import java.util.List;

/** Opens the same live Nexus website in a browser-backed Trusted Web Activity. */
public final class MainActivity extends Activity {
    private static final Uri HOME = Uri.parse("https://www.masoomakhan.site/");
    private static final String SERVICE = "android.support.customtabs.action.CustomTabsService";
    private static final String SESSION = "android.support.customtabs.extra.SESSION";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String browser;
    private boolean bound, launched, away;
    private TextView status;
    private Button retry;
    private final ICustomTabsCallback.Stub callback = new ICustomTabsCallback.Stub() {
        public void onNavigationEvent(int event, Bundle extras) {}
        public void extraCallback(String name, Bundle args) {}
        public Bundle extraCallbackWithResult(String name, Bundle args) { return null; }
        public void onMessageChannelReady(Bundle extras) {}
        public void onPostMessage(String message, Bundle extras) {}
        public void onRelationshipValidationResult(int relation, Uri origin, boolean result, Bundle extras) {}
        public void onActivityResized(int height, int width, Bundle extras) {}
        public void onWarmupCompleted(Bundle extras) {}
        public void onActivityLayout(int left, int top, int right, int bottom, int state, Bundle extras) {}
        public void onMinimized(Bundle extras) {}
        public void onUnminimized(Bundle extras) {}
    };
    private final ServiceConnection connection = new ServiceConnection() {
        public void onServiceConnected(ComponentName name, IBinder binder) {
            if (launched || isFinishing()) return;
            try {
                ICustomTabsService service = ICustomTabsService.Stub.asInterface(binder);
                service.warmup(0L);
                if (service.newSession(callback)) { open(true); return; }
            } catch (RemoteException | RuntimeException ignored) {}
            open(false);
        }
        public void onServiceDisconnected(ComponentName name) { if (!launched) open(false); }
    };
    private final Runnable timeout = new Runnable() { public void run() { if (!launched && !isFinishing()) open(false); } };
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL); screen.setGravity(Gravity.CENTER);
        screen.setPadding(dp(24),dp(24),dp(24),dp(24)); screen.setBackgroundColor(Color.rgb(10,15,29));
        ImageView icon = new ImageView(this); icon.setImageResource(R.mipmap.ic_launcher);
        screen.addView(icon,new LinearLayout.LayoutParams(dp(110),dp(110)));
        TextView title = new TextView(this); title.setText("NEXUS ESPORTS"); title.setTextSize(24);
        title.setTextColor(Color.WHITE); title.setGravity(Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        screen.addView(title);
        status = new TextView(this); status.setText("Connecting to Nexus…"); status.setTextColor(0xffa1adc3);
        status.setTextSize(14); status.setGravity(Gravity.CENTER); status.setPadding(0,dp(12),0,dp(12)); screen.addView(status);
        retry = new Button(this); retry.setText("Try again"); retry.setVisibility(android.view.View.GONE);
        retry.setOnClickListener(new android.view.View.OnClickListener() { public void onClick(android.view.View v) { begin(); } }); screen.addView(retry); setContentView(screen);
        if (state != null && state.getBoolean("launched")) { finish(); return; }
        begin();
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private void begin() {
        launched=false; away=false; retry.setVisibility(android.view.View.GONE); status.setText("Connecting to Nexus…");
        browser = chooseBrowser();
        if (browser == null) { open(false); return; }
        Intent service = new Intent(SERVICE).setPackage(browser);
        try { bound = bindService(service, connection, Context.BIND_AUTO_CREATE); } catch (RuntimeException ignored) { bound=false; }
        if (bound) handler.postDelayed(timeout,3500); else open(false);
    }
    private boolean supportsTabs(String pkg) {
        return pkg != null && getPackageManager().resolveService(new Intent(SERVICE).setPackage(pkg),0) != null;
    }
    private String chooseBrowser() {
        PackageManager pm = getPackageManager(); Intent view = new Intent(Intent.ACTION_VIEW,HOME);
        ResolveInfo preferred = pm.resolveActivity(view,PackageManager.MATCH_DEFAULT_ONLY);
        if (preferred != null && preferred.activityInfo != null && supportsTabs(preferred.activityInfo.packageName)) return preferred.activityInfo.packageName;
        if (supportsTabs("com.android.chrome")) return "com.android.chrome";
        List<ResolveInfo> services = pm.queryIntentServices(new Intent(SERVICE),0);
        for (ResolveInfo s:services) if (s.serviceInfo != null && supportsTabs(s.serviceInfo.packageName)) return s.serviceInfo.packageName;
        return null;
    }
    private void open(boolean trusted) {
        if (launched || isFinishing()) return; handler.removeCallbacks(timeout);
        Intent intent = new Intent(Intent.ACTION_VIEW,HOME);
        if (browser != null) {
            intent.setPackage(browser); Bundle extras = new Bundle();
            extras.putBinder(SESSION,trusted ? callback.asBinder() : null); intent.putExtras(extras);
            intent.putExtra("android.support.customtabs.extra.LAUNCH_AS_TRUSTED_WEB_ACTIVITY",trusted);
            intent.putExtra("android.support.customtabs.extra.TOOLBAR_COLOR",0xff0a0f1d);
            intent.putExtra("androidx.browser.customtabs.extra.NAVIGATION_BAR_COLOR",0xff0a0f1d);
            intent.putExtra("androidx.browser.customtabs.extra.COLOR_SCHEME",2);
        }
        try { launched=true; startActivity(intent); }
        catch (RuntimeException e) {
            try { launched=true; startActivity(new Intent(Intent.ACTION_VIEW,HOME)); }
            catch (RuntimeException noBrowser) { launched=false; status.setText("No supported browser found. Install or enable a browser, then try again."); retry.setVisibility(android.view.View.VISIBLE); }
        }
    }
    @Override protected void onPause() { super.onPause(); if (launched) away=true; }
    @Override protected void onResume() { super.onResume(); if (launched && away) finish(); }
    @Override protected void onSaveInstanceState(Bundle out) { out.putBoolean("launched",launched); super.onSaveInstanceState(out); }
    @Override protected void onDestroy() { handler.removeCallbacks(timeout); if (bound) { try { unbindService(connection); } catch (IllegalArgumentException ignored) {} } super.onDestroy(); }
}
