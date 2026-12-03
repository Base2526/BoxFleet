package th.boxphone.input;

import android.app.Instrumentation;
import android.os.Bundle;
import android.util.Base64;
import android.view.accessibility.AccessibilityNodeInfo;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Return only the active editable field to the authorized STF controller. */
public final class FocusProbe extends Instrumentation {
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            android.app.UiAutomation automation = getUiAutomation();
            AccessibilityNodeInfo field = null;
            long limit = android.os.SystemClock.uptimeMillis() + 2200;
            do {
                AccessibilityNodeInfo root = automation.getRootInActiveWindow();
                field = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                if (field != null && field.isEditable()) break;
                android.os.SystemClock.sleep(100);
            } while (android.os.SystemClock.uptimeMillis() < limit);
            if (field == null || !field.isEditable() || field.isPassword()) throw new IllegalStateException();
            String text = field.getText() == null || (android.os.Build.VERSION.SDK_INT >= 26 && field.isShowingHintText())
                ? "" : field.getText().toString();
            if (text.length() > 4000) throw new IllegalArgumentException();
            JSONObject data = new JSONObject();
            data.put("value", text);
            data.put("start", field.getTextSelectionStart());
            data.put("end", field.getTextSelectionEnd());
            data.put("app", String.valueOf(field.getPackageName()));
            data.put("view", String.valueOf(field.getViewIdResourceName()));
            result.putString("field", Base64.encodeToString(data.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
        } catch (Exception e) { result.putString("field", "unavailable"); }
        finish(0, result);
    }
}
